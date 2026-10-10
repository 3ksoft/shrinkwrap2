// Kolaps krótkich krawędzi (`proposeCollapse`, `claimCollapse`, `applyCollapse`) z kompaktowaniem siatki.
// Icosfera z n krótkimi krawędziami: na krawędziach o rozłącznych otoczeniach (żadne dwie nie mają wspólnego
// wierzchołka w domkniętym otoczeniu końców) koniec b przesunięty prawie na a. Każdy kolaps usuwa wierzchołek,
// trzy krawędzie i dwa trójkąty: V − n, E − 3n, F − 2n, χ = 2, każda krawędź raz w każdą stronę (orientacja),
// lista sąsiadów bez błędów, żadnej krawędzi krótszej niż COLLAPSE_EDGE · h, bez samoprzecięć, a wierzchołek
// po kolapsie leży w środku krawędzi.
// 7-wierzchołkowy torus (Möbius–Kantor): każde dwa wierzchołki są sąsiadami, więc warunek łącza blokuje każdy
// kolaps, choć jedna krawędź jest krótka.
import { CELL_GROUP, CHECK_BIN, COLLAPSE_EDGE, LIMITS, wideWorkgroups } from "../src/layout";
import { buildMud, collapsePasses, icosphere, p, r, run, uploadFoil, type Mesh, type Timing, type Vec3 } from "./common";

interface After {
  verts: Vec3[];
  tris: [number, number, number][];
  edgeCount: number;
  collapses: number;
  adjacencyErrors: number;
  intersections: number;
}

async function collapse(timing: Timing, mesh: Mesh, res: number): Promise<After> {
  const bins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
  await run(timing, [["clearMesh", (pass) => pass.run(p.clearMesh, { items: 1 })]]);
  await uploadFoil(timing, mesh);
  await run(timing, [
    ...collapsePasses(),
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
  const stats = (await r.meshStats.readback({ dropIfBusy: false })) as { collapses: number };
  const check = (await r.checkStats.readback({ dropIfBusy: false })) as { adjacencyErrors: number; intersections: number };
  return { verts, tris, edgeCount: counts.edgeCount, collapses: stats.collapses, adjacencyErrors: check.adjacencyErrors, intersections: check.intersections };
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

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
let failures = 0;
const report = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(line + (ok ? "" : "  FAIL"));
};

console.log("icosfera z krótkimi krawędziami (b przesunięty na a + 0.005 (b − a))");
console.log("res    n     V        E        F       χ  kolapsy  orientacja  CSR  przecięcia  najkrótsza/h  środek");
for (const res of [64, 128]) {
  const base = icosphere(0.5, 3);
  const neighbors = base.verts.map(() => new Set<number>());
  for (const t of base.tris) for (let s = 0; s < 3; s++) {
    neighbors[t[s]!]!.add(t[(s + 1) % 3]!);
    neighbors[t[(s + 1) % 3]!]!.add(t[s]!);
  }
  // Krawędzie o rozłącznych domkniętych otoczeniach końców: wszystkie wygrywają w pierwszej rundzie.
  const taken = new Set<number>();
  const chosen: [number, number][] = [];
  for (const t of base.tris) {
    const [a, b] = [t[0]!, t[1]!];
    const ring = new Set([a, b, ...neighbors[a]!, ...neighbors[b]!]);
    if ([...ring].some((v) => taken.has(v))) continue;
    // Pierścień o jeden dalej też zajęty, żeby otoczenia innych krawędzi nie dotykały tego.
    for (const v of ring) for (const w of [v, ...neighbors[v]!]) taken.add(w);
    chosen.push([a, b]);
  }
  const verts = base.verts.map((v) => [...v] as Vec3);
  for (const [a, b] of chosen) verts[b] = verts[a]!.map((x, m) => x + 0.005 * (verts[b]![m]! - x)) as Vec3;
  const mesh: Mesh = { verts, tris: base.tris };
  const midpoints = chosen.map(([a, b]) => verts[a]!.map((x, m) => 0.5 * (x + verts[b]![m]!)) as Vec3);
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, base, res, 0.02);
  const after = await collapse(timing, mesh, res);
  const n = chosen.length;
  const E = (3 * base.tris.length) / 2;
  const edges = new Set(after.tris.flatMap((t) => [0, 1, 2].map((s) => [t[s]!, t[(s + 1) % 3]!].sort((x, y) => x - y).join())));
  const shortest = Math.min(...[...edges].map((k) => { const [a, b] = k.split(",").map(Number); return dist(after.verts[a!]!, after.verts[b!]!); }));
  const placed = midpoints.every((m) => after.verts.some((v) => dist(v, m) < 1e-6));
  const chi = after.verts.length - after.edgeCount + after.tris.length;
  const ok =
    after.verts.length === base.verts.length - n && after.edgeCount === E - 3 * n && after.tris.length === base.tris.length - 2 * n && edges.size === after.edgeCount &&
    chi === 2 && after.collapses === n && oriented(after.tris, after.verts.length) && after.adjacencyErrors === 0 && after.intersections === 0 &&
    shortest >= COLLAPSE_EDGE * h && placed;
  report(
    ok,
    `${String(res).padStart(3)}  ${String(n).padStart(3)}  ${base.verts.length} → ${after.verts.length}  ${E} → ${after.edgeCount}  ${base.tris.length} → ${after.tris.length}  ${String(chi).padStart(2)}  ` +
      `${String(after.collapses).padStart(7)}  ${String(oriented(after.tris, after.verts.length)).padStart(10)}  ${String(after.adjacencyErrors).padStart(3)}  ${String(after.intersections).padStart(10)}  ${(shortest / h).toFixed(3).padStart(12)}  ${placed}`,
  );
}

console.log("\n7-wierzchołkowy torus: każde dwa wierzchołki sąsiadami, krawędź 0–1 krótka");
{
  // Trójkąty (i, i+1, i+3) i (i, i+3, i+2) mod 7; pozycje na torusie, wierzchołek 1 prawie na 0.
  const verts: Vec3[] = Array.from({ length: 7 }, (_, i) => {
    const u = (2 * Math.PI * i) / 7;
    const v = (6 * Math.PI * i) / 7;
    return [(0.4 + 0.15 * Math.cos(v)) * Math.cos(u), (0.4 + 0.15 * Math.cos(v)) * Math.sin(u), 0.15 * Math.sin(v)];
  });
  verts[1] = verts[0]!.map((x, m) => x + 0.001 * (verts[1]![m]! - x)) as Vec3;
  const tris = Array.from({ length: 7 }, (_, i) => [[i, (i + 1) % 7, (i + 3) % 7], [i, (i + 3) % 7, (i + 2) % 7]] as [number, number, number][]).flat();
  const timing: Timing = new Map();
  await buildMud(timing, { verts, tris }, 64, 0.02);
  const after = await collapse(timing, { verts, tris }, 64);
  const ok = after.verts.length === 7 && after.tris.length === 14 && after.edgeCount === 21 && after.collapses === 0 && after.adjacencyErrors === 0;
  report(ok, `V ${after.verts.length}, E ${after.edgeCount}, F ${after.tris.length}, kolapsy ${after.collapses}, CSR ${after.adjacencyErrors}`);
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
