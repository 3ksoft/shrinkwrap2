// Adaptacyjne Surface Nets: komórki dualne scalają się w kostki do 2^ADAPT_LEVELS tam, gdzie cel jest
// mało widoczny albo powierzchnia płaska, o ile topologia się nie zmienia.
// Część 1, sama widoczność (tolerancja płaskości 0). Widoczność narzuca test (`targetVisibility` z CPU),
// więc wynik jest znany z góry:
// - widoczne wszędzie: siatka identyczna z jednolitą (te same V, E, F),
// - zakryte wszędzie: χ jak w siatce jednolitej (sfera 2, dwie rozdzielone sfery 4, rura z otworem 0),
//   zamknięta rozmaitość (2E = 3F), a wierzchołków rząd 4^-ADAPT_LEVELS jednolitej,
// - sfera z zakrytą dolną połową: górna połowa zostaje, więc V ≈ V_jednolite · (1 + 4^-L) / 2.
// Część 2, sama płaskość (widoczność 1 wszędzie, tolerancja 0.5 h): χ jak w siatce jednolitej,
// wierzchołków mniej, a odległość od celu do folii (`measureGap`, od strony celu) rośnie najwyżej o
// tolerancję: wierzchołki drobne w liściu odchylają się od jego płaszczyzny najwyżej o nią, a wierzchołek
// liścia leży na d = s. Pole i objętość względem siatki jednolitej to pomiar zgrubienia.
// Część 3, tolerancja zależna od widoczności: przy v ≥ ADAPT_FULL_VISIBILITY najwyżej ADAPT_TOLERANCE_VISIBLE,
// więc widoczny sześcian i sfera przy tolerancji 16 h dają dokładnie tę samą siatkę co przy 0.5 h; przy
// v = 0.25 tolerancja to średnia (8.25 h), więc siatka rzadsza niż przy 0.5 h.
// Część 4, brzeg kratki: sześcian w środku kratki, zakryty (najgrubsze kostki): na ścianach ±X, ±Y, ±Z tyle
// samo wierzchołków. Kostki przy górnym brzegu wystają za kratkę (próbki poza nią to powietrze); bez tego
// ściany przy górnym brzegu nie scalały się ponad kostki 4.
import { ADAPT_FULL_VISIBILITY, ADAPT_LEVELS, CELL_GROUP, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, device, median, p, r, run, SAMPLES, shapes, tube, type Mesh, type Timing } from "./common";

interface Surface {
  gap: number;
  vertCount: number;
  edgeCount: number;
  triCount: number;
  nonManifoldEdges: number;
  openQuads: number;
  overflow: number;
  area: number;
  volume: number;
}

/** Folia z widocznością trójkątów celu `visibility`, `levels` poziomami scalania i tolerancją płaskości w h. */
async function surface(mesh: Mesh, res: number, skin: number, visibility: Float32Array, levels: number, adaptTolerance: number): Promise<Surface> {
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, mesh, res, skin, { adaptTolerance });
  device.queue.writeBuffer(r.targetVisibility.gpu, 0, visibility);
  await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
  await buildSurface(timing, res, levels);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
    ["clearGap", (pass) => pass.run(p.clearGap, { workgroups: Array(3).fill(Math.ceil(res / CELL_GROUP)) as [number, number, number] })],
    ["splatFoil", (pass) => pass.run(p.splatFoil, { indirectBuffer: r.triDispatch })],
    ["splatFoilNearest", (pass) => pass.run(p.splatFoilNearest, { indirectBuffer: r.triDispatch })],
    ["measureGap", (pass) => pass.run(p.measureGap, { workgroups: wideWorkgroups(mesh.tris.length) })],
  ]);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const stats = (await r.meshStats.readback({ dropIfBusy: false })) as Omit<Surface, keyof typeof counts | "gap">;
  const gap = (await r.gapStats.readback({ dropIfBusy: false })) as { maxDist: number };
  return { ...counts, ...stats, gap: new Float32Array(new Uint32Array([gap.maxDist]).buffer)[0]! / h };
}

/** Widoczność trójkąta z jego środka. */
const pattern = (mesh: Mesh, v: (center: [number, number, number]) => number) =>
  new Float32Array(mesh.tris.map((t) => v([0, 1, 2].map((k) => (mesh.verts[t[0]]![k]! + mesh.verts[t[1]]![k]! + mesh.verts[t[2]]![k]!) / 3) as [number, number, number])));

const SKIN = 0.02;
const TOLERANCE = 0.5;
const coarse = 4 ** -ADAPT_LEVELS;
const hidden = (x: number) => x <= 0.05;
type Case = { name: string; mesh: Mesh; v: (c: [number, number, number]) => number; tolerance: number; ratio: (r: number) => boolean; expect: string };
const cases: Case[] = [
  { name: "sphere visible", mesh: shapes.sphere.mesh(), v: () => 1, tolerance: 0, ratio: (x) => x === 1, expect: "= 1" },
  { name: "sphere y<0 hid", mesh: shapes.sphere.mesh(), v: (c) => (c[1] > 0 ? 1 : 0), tolerance: 0, ratio: (x) => x >= 0.5 && x <= 0.5 * (1 + coarse) + 0.08, expect: `${(0.5 * (1 + coarse)).toFixed(3)}+` },
  { name: "sphere hidden", mesh: shapes.sphere.mesh(), v: () => 0, tolerance: 0, ratio: hidden, expect: "≤0.05" },
  { name: "cube hidden", mesh: shapes.cube.mesh(), v: () => 0, tolerance: 0, ratio: hidden, expect: "≤0.05" },
  { name: "2sph apart hid", mesh: shapes.apart.mesh(SKIN), v: () => 0, tolerance: 0, ratio: hidden, expect: "≤0.05" },
  { name: "2sph merged hid", mesh: shapes.merged.mesh(SKIN), v: () => 0, tolerance: 0, ratio: hidden, expect: "≤0.05" },
  { name: "tube hidden", mesh: tube(0.5, 0.25, 0.8), v: () => 0, tolerance: 0, ratio: hidden, expect: "≤0.05" },
  { name: "sphere flat", mesh: shapes.sphere.mesh(), v: () => 1, tolerance: TOLERANCE, ratio: (x) => x < 1, expect: "< 1" },
  { name: "cube flat", mesh: shapes.cube.mesh(), v: () => 1, tolerance: TOLERANCE, ratio: (x) => x < 1, expect: "< 1" },
  { name: "2sph merged flat", mesh: shapes.merged.mesh(SKIN), v: () => 1, tolerance: TOLERANCE, ratio: (x) => x < 1, expect: "< 1" },
  { name: "tube flat", mesh: tube(0.5, 0.25, 0.8), v: () => 1, tolerance: TOLERANCE, ratio: (x) => x < 1, expect: "< 1" },
];

let failures = 0;
console.log("case             res      V   ratio  expect     E       F  χ  χ₀  nm open ovf   Δarea%  Δvol%   gap₀   gap  (h)");
for (const { name, mesh, v, tolerance, ratio, expect } of cases) {
  const visibility = pattern(mesh, v);
  for (const res of [64, 96, 128]) {
    const uniform = await surface(mesh, res, SKIN, visibility, 0, tolerance);
    const samples: Surface[] = [];
    for (let i = 0; i < SAMPLES; i++) samples.push(await surface(mesh, res, SKIN, visibility, ADAPT_LEVELS, tolerance));
    const s = samples[0]!;
    const same = samples.every((x) => x.vertCount === s.vertCount && x.edgeCount === s.edgeCount && x.triCount === s.triCount);
    const chi = s.vertCount - s.edgeCount + s.triCount;
    const chi0 = uniform.vertCount - uniform.edgeCount + uniform.triCount;
    const vr = s.vertCount / uniform.vertCount;
    // Płaskość: folia odstaje od celu najwyżej o tolerancję więcej (próbki co 1/3 trójkąta celu dają zapas 0.1 h).
    const gapOk = tolerance === 0 || s.gap <= uniform.gap + tolerance + 0.1;
    const ok = same && chi === chi0 && 2 * s.edgeCount === 3 * s.triCount && s.nonManifoldEdges === 0 && s.openQuads === 0 && s.overflow === 0 && ratio(vr) && gapOk;
    if (!ok) failures++;
    const da = (100 * (median(samples.map((x) => x.area)) - uniform.area)) / uniform.area;
    const dv = (100 * (median(samples.map((x) => x.volume)) - uniform.volume)) / uniform.volume;
    console.log(
      `${name.padEnd(15)} ${String(res).padStart(4)} ${String(s.vertCount).padStart(6)} ${vr.toFixed(3).padStart(7)} ${expect.padStart(7)} ` +
        `${String(s.edgeCount).padStart(7)} ${String(s.triCount).padStart(7)} ${String(chi).padStart(2)} ${String(chi0).padStart(3)} ` +
        `${String(s.nonManifoldEdges).padStart(3)} ${String(s.openQuads).padStart(4)} ${String(s.overflow).padStart(3)} ` +
        `${da.toFixed(2).padStart(8)} ${dv.toFixed(2).padStart(6)} ${uniform.gap.toFixed(2).padStart(6)} ${s.gap.toFixed(2).padStart(5)}` + (ok ? "" : "  FAIL"),
    );
  }
}
console.log("\nczęść 3: tolerancja zależna od widoczności (16 h wobec 0.5 h)");
for (const [name, mesh] of [["sphere", shapes.sphere.mesh()], ["cube", shapes.cube.mesh()]] as const) {
  for (const v of [1, 0.25]) {
    const visibility = pattern(mesh, () => v);
    const tight = await surface(mesh, 128, SKIN, visibility, ADAPT_LEVELS, TOLERANCE);
    const loose = await surface(mesh, 128, SKIN, visibility, ADAPT_LEVELS, 16);
    const ok = v >= ADAPT_FULL_VISIBILITY
      ? loose.vertCount === tight.vertCount && loose.triCount === tight.triCount
      : loose.vertCount < tight.vertCount && 2 * loose.edgeCount === 3 * loose.triCount && loose.vertCount - loose.edgeCount + loose.triCount === 2;
    if (!ok) failures++;
    console.log(`${name.padEnd(7)} v ${v.toFixed(2)}  V 0.5 h ${tight.vertCount}  V 16 h ${loose.vertCount}  ${v >= ADAPT_FULL_VISIBILITY ? "równe" : "mniej"}` + (ok ? "" : "  FAIL"));
  }
}

console.log("\nczęść 4: wierzchołki na ścianach sześcianu zakrytego (+ / −)");
for (const res of [64, 96, 128]) {
  const mesh = shapes.cube.mesh();
  await surface(mesh, res, SKIN, pattern(mesh, () => 0), ADAPT_LEVELS, 0);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number };
  const verts = ((await r.verts.readback({ dropIfBusy: false, count: counts.vertCount })) as { pos: number[] }[]).map((x) => x.pos);
  const sides = [0, 1, 2].map((k) => [verts.filter((p) => p[k]! > 0.45).length, verts.filter((p) => p[k]! < -0.45).length]);
  // Kostki wyrównane od zera: ściany ± leżą w innym miejscu swojej kostki, więc przy res 64 różnią się o kilka
  // wierzchołków; bez kostek wystających za kratkę strona przy górnym brzegu miała 2.8–4 razy więcej.
  const ok = sides.every(([plus, minus]) => Math.abs(plus! - minus!) <= 0.25 * Math.max(plus!, minus!));
  if (!ok) failures++;
  console.log(`${String(res).padStart(4)}  X ${sides[0]!.join(" / ")}  Y ${sides[1]!.join(" / ")}  Z ${sides[2]!.join(" / ")}` + (ok ? "" : "  FAIL"));
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
