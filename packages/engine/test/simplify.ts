// Upraszczanie QEM (`initQuadrics`, `edgeCost`, `proposeSimplify`, `mergeQuadrics`, `applySimplify`) na
// ścieżce domyślnej GUI: jednolite Surface Nets, kolaps krótkich krawędzi, dociąganie, relaksacja, flipy,
// upraszczanie, więz cięciw. Kolaps idzie do punktu najmniejszej sumy kwadratów odległości od pierwotnych
// płaszczyzn i tylko wtedy, gdy ta suma nie przekracza kwadratu tolerancji, więc każdy wierzchołek zostaje
// najwyżej o tolerancję od każdej pierwotnej płaszczyzny swojego otoczenia:
// - widoczne wszędzie (tolerancja 0.5 h): odległość od celu do folii (`measureGap`, od strony celu) rośnie
//   najwyżej o 0.5 h (+ 0.1 h na próbki co 1/3 trójkąta celu), a wierzchołków jest mniej,
// - niezmienniki: χ i liczby jak w zamkniętej rozmaitości (2E = 3F), każda skierowana krawędź raz i jej
//   odwrotność też, lista sąsiadów bez błędów, bez przebić i bez trójkątów odwróconych,
// - stopień wierzchołka (z trójkątów) najwyżej SIMPLIFY_DEGREE, a najwyższy stopień z kontroli GPU równy temu z trójkątów,
// - sfera z zakrytą dolną połową przy tolerancji 16 h: dolna połowa traci wyraźnie więcej wierzchołków (przy
//   dociąganiu ogranicza ją odstęp nowych cięciw od celu, a nie tolerancja).
import { CELL_GROUP, CHECK_BIN, LIMITS, SIMPLIFY_DEGREE, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, device, p, r, run, shapes, tube, type Mesh, type Timing, type Vec3 } from "./common";

interface Foil {
  verts: Vec3[];
  tris: [number, number, number][];
  edgeCount: number;
  simplified: number;
  gap: number;
  intersections: number;
  flipped: number;
  needles: number;
  minQuality: number;
  adjacencyErrors: number;
  maxDegree: number;
}

const f32 = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;

async function foil(mesh: Mesh, res: number, visibility: Float32Array, tolerance: number, simplify: boolean): Promise<Foil> {
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, mesh, res, 0.02, { adaptTolerance: tolerance });
  device.queue.writeBuffer(r.targetVisibility.gpu, 0, visibility);
  await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
  await buildSurface(timing, res, 0, true, true, true, true, simplify);
  const cells = Math.ceil(res / CELL_GROUP);
  const bins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
  await run(timing, [
    ["clearGap", (pass) => pass.run(p.clearGap, { workgroups: [cells, cells, cells] })],
    ["splatFoil", (pass) => pass.run(p.splatFoil, { indirectBuffer: r.triDispatch })],
    ["splatFoilNearest", (pass) => pass.run(p.splatFoilNearest, { indirectBuffer: r.triDispatch })],
    ["measureGap", (pass) => pass.run(p.measureGap, { workgroups: wideWorkgroups(mesh.tris.length) })],
    ["clearCheck", (pass) => pass.run(p.clearCheck, { workgroups: [bins, bins, bins] })],
    ["measureQuality", (pass) => pass.run(p.measureQuality, { indirectBuffer: r.triDispatch })],
    ["countBins", (pass) => pass.run(p.countBins, { indirectBuffer: r.triDispatch })],
    ["scanBins", (pass) => pass.run(p.scanBins, { workgroups: [1, 1, 1] })],
    ["binFoil", (pass) => pass.run(p.binFoil, { indirectBuffer: r.triDispatch })],
    ["intersectFoil", (pass) => pass.run(p.intersectFoil, { workgroups: [bins, bins, bins] })],
    ["checkAdjacency", (pass) => pass.run(p.checkAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ]);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const verts = ((await r.verts.readback({ dropIfBusy: false, count: counts.vertCount })) as { pos: Vec3 }[]).map((v) => v.pos);
  const tris = ((await r.tris.readback({ dropIfBusy: false, count: counts.triCount })) as { a: number; b: number; c: number }[]).map((t) => [t.a, t.b, t.c] as [number, number, number]);
  const stats = (await r.meshStats.readback({ dropIfBusy: false })) as { simplified: number };
  const gap = (await r.gapStats.readback({ dropIfBusy: false })) as { maxDist: number };
  const check = (await r.checkStats.readback({ dropIfBusy: false })) as { intersections: number; flipped: number; needles: number; minQuality: number; adjacencyErrors: number; maxDegree: number };
  return { verts, tris, edgeCount: counts.edgeCount, simplified: stats.simplified, gap: f32(gap.maxDist) / h, ...check, minQuality: f32(check.minQuality) };
}

/** Każda skierowana krawędź trójkątów raz i jej odwrotność też: siatka zamknięta i zorientowana. */
function oriented(tris: [number, number, number][], vertCount: number) {
  const directed = new Set<string>();
  for (const t of tris) {
    if (t.some((v) => v < 0 || v >= vertCount) || new Set(t).size < 3) return false;
    for (let s = 0; s < 3; s++) {
      const key = `${t[s]},${t[(s + 1) % 3]}`;
      if (directed.has(key)) return false;
      directed.add(key);
    }
  }
  return [...directed].every((key) => directed.has(key.split(",").reverse().join()));
}

/** Najwyższy stopień wierzchołka: liczba trójkątów, w których leży. */
function maxDegree(tris: [number, number, number][], vertCount: number) {
  const degree = new Uint32Array(vertCount);
  for (const t of tris) for (const v of t) degree[v]!++;
  return Math.max(...degree);
}

const TOLERANCE = 0.5;
let failures = 0;
console.log("widoczne wszędzie, tolerancja 0.5 h; odległość od celu do folii w h");
console.log("model            res     V przed     V po  ratio   χ  orient. CSR  przecięcia odwrócone igły min q   gap przed  gap po  stopień przed  po");
for (const shape of [shapes.sphere, shapes.cube, shapes.merged, { name: "tube", mesh: () => tube(0.5, 0.25, 0.8) }]) {
  const mesh = shape.mesh(0.02);
  const visible = new Float32Array(mesh.tris.length).fill(1);
  for (const res of [64, 128]) {
    const before = await foil(mesh, res, visible, TOLERANCE, false);
    const after = await foil(mesh, res, visible, TOLERANCE, true);
    const chiBefore = before.verts.length - before.edgeCount + before.tris.length;
    const chi = after.verts.length - after.edgeCount + after.tris.length;
    const ok =
      after.verts.length < before.verts.length && after.simplified === before.verts.length - after.verts.length &&
      chi === chiBefore && 2 * after.edgeCount === 3 * after.tris.length && oriented(after.tris, after.verts.length) &&
      after.adjacencyErrors === 0 && after.intersections === 0 && after.flipped === 0 && after.gap <= before.gap + TOLERANCE + 0.1 &&
      maxDegree(after.tris, after.verts.length) <= SIMPLIFY_DEGREE && after.maxDegree === maxDegree(after.tris, after.verts.length);
    if (!ok) failures++;
    console.log(
      `${shape.name.padEnd(15)} ${String(res).padStart(4)}  ${String(before.verts.length).padStart(9)}  ${String(after.verts.length).padStart(7)}  ${(after.verts.length / before.verts.length).toFixed(3)}  ${String(chi).padStart(2)}  ` +
        `${String(oriented(after.tris, after.verts.length)).padStart(7)} ${String(after.adjacencyErrors).padStart(3)}  ${String(after.intersections).padStart(10)} ${String(after.flipped).padStart(9)} ${String(after.needles).padStart(4)} ${after.minQuality.toFixed(3)}  ` +
        `${before.gap.toFixed(2).padStart(9)} ${after.gap.toFixed(2).padStart(7)}  ${String(before.maxDegree).padStart(13)} ${String(after.maxDegree).padStart(3)}` + (ok ? "" : "  FAIL"),
    );
  }
}

console.log("\nsfera, dolna połowa zakryta, tolerancja 16 h: wierzchołki na górze i na dole");
{
  const mesh = shapes.sphere.mesh();
  const visibility = new Float32Array(mesh.tris.map((t) => (t.reduce((y, k) => y + mesh.verts[k]![1], 0) > 0 ? 1 : 0)));
  for (const res of [64, 128]) {
    const after = await foil(mesh, res, visibility, 16, true);
    const top = after.verts.filter((v) => v[1] > 0.1).length;
    const bottom = after.verts.filter((v) => v[1] < -0.1).length;
    // Przy dociąganiu na 0.25 h dół ogranicza odstęp nowych cięciw od celu (0.125 h), nie tolerancja.
    const ok = bottom < 0.75 * top && after.maxDegree <= SIMPLIFY_DEGREE && after.intersections === 0 && after.flipped === 0 && oriented(after.tris, after.verts.length);
    if (!ok) failures++;
    console.log(`${String(res).padStart(4)}  góra ${top}  dół ${bottom}  przecięcia ${after.intersections}  odwrócone ${after.flipped}  stopień ${after.maxDegree}` + (ok ? "" : "  FAIL"));
  }
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
