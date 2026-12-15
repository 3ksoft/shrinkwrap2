// Zamykanie tuneli (`Params.tunnelRadius` = K komórek) przy błotku flood i z linii na wylot (views), licznik kawałków folii.
// - Rura z wąskim otworem (r = 0.07, długość L = 0.8, skin s): powietrze w otworze ma szerokość ok. 2(r − s)/h komórek. Przy
//   K, przy którym rdzeń mieści się w otworze, folia zostaje rurą (χ 0, objętość jak bez zamykania); przy większym K otwór
//   zatyka błotko: χ 2, a objętość rośnie o korek, walec powietrza o promieniu r − s i długości L + 2s, minus wgłębienia
//   przy wylotach (najwyżej 3 h z każdej strony).
// - Rura z szerokim otworem (r = 0.25), sfera: zamykanie nic nie zmienia (χ, objętość do 0.2 %).
// - Dwie sfery ze szczeliną szerszą niż 2K komórek: osobno, 2 kawałki, χ 4.
// - Licznik kawałków: 27 rozdzielonych kulek daje 27, rura 1.
import { buildMud, buildSurface, countComponents, icosphere, median, p, r, run, SAMPLES, tube, twoSpheres, type Mesh, type Timing } from "./common";

const SKIN = 0.02;

type Mud = "flood" | "views";

async function foil(mesh: Mesh, res: number, tunnel: number, mud: Mud) {
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, mesh, res, SKIN, { tunnel, mud });
  await buildSurface(timing, res, 0);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
  ]);
  const components = await countComponents(timing);
  const c = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const s = (await r.meshStats.readback({ dropIfBusy: false })) as { volume: number; nonManifoldEdges: number; openQuads: number };
  return {
    h,
    volume: s.volume,
    chi: c.vertCount - c.edgeCount + c.triCount,
    components,
    manifold: s.nonManifoldEdges === 0 && s.openQuads === 0 && 2 * c.edgeCount === 3 * c.triCount,
  };
}
type Foil = Awaited<ReturnType<typeof foil>>;

async function samples(mesh: Mesh, res: number, tunnel: number, mud: Mud = "flood") {
  const runs: Foil[] = [];
  for (let i = 0; i < SAMPLES; i++) runs.push(await foil(mesh, res, tunnel, mud));
  const first = runs[0]!;
  return {
    h: first.h,
    volume: median(runs.map((x) => x.volume)),
    chi: first.chi,
    components: first.components,
    stable: runs.every((x) => x.chi === first.chi && x.components === first.components && x.manifold),
  };
}

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const pct = (x: number, e: number) => (100 * (x - e)) / e;

const L = 0.8;
const narrow = tube(0.5, 0.07, L);
const wide = tube(0.5, 0.25, L);
const sphere = icosphere(0.4, 5);
const apart = twoSpheres(0.3, 2 * SKIN + 0.3, [1, 1, 1]);
const beads: Mesh = { verts: [], tris: [] };
const bead = icosphere(0.08, 2);
for (let k = 0; k < 27; k++) {
  const o = [(k % 3) - 1, Math.floor(k / 3) % 3 - 1, Math.floor(k / 9) - 1].map((v) => 0.35 * v);
  const n = beads.verts.length;
  beads.verts.push(...bead.verts.map(([x, y, z]): [number, number, number] => [x + o[0]!, y + o[1]!, z + o[2]!]));
  beads.tris.push(...bead.tris.map(([a, b, c]): [number, number, number] => [a + n, b + n, c + n]));
}

// K przy res 64 i 128: otwór r = 0.07 ma ok. 5.4 i 11.5 komórki powietrza w poprzek, rdzeń mieści się w nim przy K ≤ 2 i 4.
const radii = [
  { res: 64, open: 2, close: 4 },
  { res: 128, open: 4, close: 8 },
];
for (const { res, open, close } of radii) {
  for (const mud of ["flood", "views"] as const) {
    const base = await samples(narrow, res, 0, mud);
    const kept = await samples(narrow, res, open, mud);
    const shut = await samples(narrow, res, close, mud);
    const rho = 0.07 - SKIN;
    const plugMax = Math.PI * rho * rho * (L + 2 * SKIN);
    const plugMin = Math.PI * rho * rho * (L + 2 * SKIN - 6 * base.h);
    const plug = shut.volume - base.volume;
    check(
      base.chi === 0 && kept.chi === 0 && Math.abs(pct(kept.volume, base.volume)) <= 0.2 && kept.stable && base.stable,
      `res ${res} ${mud} wąska rura, K ${open}: χ ${kept.chi} (bez zamykania ${base.chi}), objętość ${kept.volume.toFixed(5)} / ${base.volume.toFixed(5)} (${pct(kept.volume, base.volume).toFixed(3)} %)`,
    );
    check(
      shut.chi === 2 && shut.components === 1 && shut.stable && plug >= plugMin && plug <= plugMax,
      `res ${res} ${mud} wąska rura, K ${close}: χ ${shut.chi}, kawałki ${shut.components}, korek ${plug.toFixed(5)} w [${plugMin.toFixed(5)}, ${plugMax.toFixed(5)}]`,
    );
    for (const [name, mesh, chi, components] of [
      ["szeroka rura", wide, 0, 1],
      ["sfera", sphere, 2, 1],
      ["dwie sfery", apart, 4, 2],
    ] as const) {
      const a = await samples(mesh, res, 0, mud);
      const b = await samples(mesh, res, close, mud);
      check(
        a.chi === chi && b.chi === chi && a.components === components && b.components === components && a.stable && b.stable && Math.abs(pct(b.volume, a.volume)) <= 0.2,
        `res ${res} ${mud} ${name}, K ${close}: χ ${b.chi} (bez ${a.chi}), kawałki ${b.components}, objętość ${b.volume.toFixed(5)} / ${a.volume.toFixed(5)} (${pct(b.volume, a.volume).toFixed(3)} %)`,
      );
    }
  }
  const counted = await samples(beads, res, 0);
  check(counted.components === 27 && counted.chi === 54 && counted.stable, `res ${res} 27 kulek: kawałki ${counted.components}, χ ${counted.chi}`);
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
