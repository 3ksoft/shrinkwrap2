import { create, globals } from "webgpu";
import { defineShrinkwrapFromArtifact } from "../src/artifact";
import { ADAPT_LEVELS, ADAPT_TOLERANCE, BALANCE_ROUNDS, CHECK_BIN, COLLAPSE_ROUNDS, LIMITS, REPAIR_ROUNDS, SEAM_ROUNDS, SIMPLIFY_ROUNDS, WRAP_ITERATIONS, WRAP_SCALE_ROUNDS, MAP_ROUNDS, WRAP_SUBSTEPS, PULL_OFFSET, PULL_ROUNDS, RELAX_ROUNDS, FLIP_ROUNDS, CREASE_ROUNDS, CELL_GROUP, JUMP_STEPS, targetBinRes, LINE_GROUP, SYM_LEVELS, UNIFORM_STRIDE, CARVE_WIDTH, VIEW_CONE, CARVE_LINES, CARVE_DEPTH, CARVE_SMOOTH, TUNNEL_ROUNDS, COMPONENT_ROUNDS, wideWorkgroups } from "../src/layout";
import { cube, icosphere, polyhedronOffset, twoSpheres, twoSpheresOffset, type Mesh, type Vec3 } from "./shapes";

export * from "./shapes";

Object.assign(globalThis, globals);

export const SAMPLES = 3;
export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

// Keep the Dawn instance reachable: if it is collected while the device lives,
// the native side aborts with `std::system_error: Invalid argument`.
const gpu = create([]);
Object.defineProperty(globalThis, "navigator", { value: { gpu }, configurable: true });
const adapter = await gpu.requestAdapter();
if (!adapter) throw new Error("no WebGPU adapter");
export const device = await adapter.requestDevice({
  requiredFeatures: adapter.features.has("timestamp-query") ? ["timestamp-query"] : [],
  requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize },
});
export const sw = defineShrinkwrapFromArtifact();
const report = await sw.engine.compile({ device });
if (report.status !== "ok") {
  for (const p of report.programs) if (p.status === "failed") console.error(p.label, p.errors);
  throw new Error(`compile ${report.status}`);
}
export const r = sw.resources;
export const p = sw.programs;
export const probe = sw.engine.attachSandometer({ capacity: 32, label: "test" });
if (!probe) console.warn("no timestamp-query: kernel timings skipped");

export type PassBody = Parameters<typeof sw.engine.computePass>[0];
export type Timing = Map<string, number>;

/** One submit, one timed pass per kernel; durations of same-label passes add up. */
export async function run(timing: Timing, passes: [string, PassBody][]) {
  sw.engine.submit((enc) => {
    for (const [label, body] of passes) enc.compute({ label }, body);
  });
  if (!probe) return;
  for (const pass of (await probe.read()).passes) {
    timing.set(pass.label, (timing.get(pass.label) ?? 0) + pass.durationNs);
  }
}

const sweeps = new Uint32Array((3 * UNIFORM_STRIDE) / 4);
for (let axis = 0; axis < 3; axis++) sweeps[(axis * UNIFORM_STRIDE) / 4] = axis;
device.queue.writeBuffer(r.sweep.gpu, 0, sweeps);
const jumps = new Uint32Array((JUMP_STEPS.length * UNIFORM_STRIDE) / 4);
JUMP_STEPS.forEach((step, k) => (jumps[(k * UNIFORM_STRIDE) / 4] = step));
device.queue.writeBuffer(r.jump.gpu, 0, jumps);
const adapt = new Uint32Array((ADAPT_LEVELS * UNIFORM_STRIDE) / 4);
for (let l = 1; l <= ADAPT_LEVELS; l++) adapt[((l - 1) * UNIFORM_STRIDE) / 4] = l;
device.queue.writeBuffer(r.adaptPass.gpu, 0, adapt);
const carve = new Uint32Array((2 * CARVE_LINES * UNIFORM_STRIDE) / 4);
for (let k = 0; k < 2 * CARVE_LINES; k++) carve[(k * UNIFORM_STRIDE) / 4] = k;
device.queue.writeBuffer(r.carvePass.gpu, 0, carve);
const levels = new Float32Array((SYM_LEVELS.length * UNIFORM_STRIDE) / 4);
SYM_LEVELS.forEach(({ thetaSpan, offsetSpan }, k) => levels.set([thetaSpan, offsetSpan], (k * UNIFORM_STRIDE) / 4));
device.queue.writeBuffer(r.symPass.gpu, 0, levels);
// Harmonogram iteracji owijania: bez przyspieszenia Chebysheva (ω = 1, γ = 1).
const iterations = new Float32Array((WRAP_ITERATIONS * UNIFORM_STRIDE) / 4);
for (let k = 0; k < WRAP_ITERATIONS; k++) iterations.set([1, 1], (k * UNIFORM_STRIDE) / 4);
device.queue.writeBuffer(r.iteration.gpu, 0, iterations);

/**
 * Błotko wokół `mesh`: pole odległości i powietrze. `flood` puszcza powietrze z brzegu kratki dowolną
 * drogą do zbieżności, `views` rzeźbi je liniami na wylot z rodzin `CARVE_LINES`.
 */
export async function buildMud(
  timing: Timing,
  mesh: Mesh,
  res: number,
  skin: number,
  { minFeature = 0, noHold = false, repair = true, hidden, mud = "flood", adaptTolerance = ADAPT_TOLERANCE, carveDepth = CARVE_DEPTH, smooth = CARVE_SMOOTH, grid, cut, pullOffset = PULL_OFFSET, pullEdge = 0, tunnel = 0 }: { minFeature?: number; noHold?: boolean; pullOffset?: number; pullEdge?: number; repair?: boolean; hidden?: number; mud?: "flood" | "views"; adaptTolerance?: number; carveDepth?: number; smooth?: number; grid?: { h: number; origin: number }; cut?: { normal: Vec3; offset: number; lid?: boolean }; tunnel?: number } = {},
): Promise<{ rounds: number; passes: number; repairs: number; h: number; origin: number }> {
  device.queue.writeBuffer(r.targetVerts.gpu, 0, new Float32Array(mesh.verts.flat()));
  device.queue.writeBuffer(r.targetTris.gpu, 0, new Uint32Array(mesh.tris.flat()));

  let lo = Infinity;
  let hi = -Infinity;
  for (const v of mesh.verts) for (const c of v) { lo = Math.min(lo, c); hi = Math.max(hi, c); }
  const extent = hi - lo + 2 * skin;
  const h = grid?.h ?? extent / (res - 8);
  const origin = grid?.origin ?? lo - skin - 4 * h;
  r.params.write({
    gravity: [0, 0, 0],
    dt: 0,
    origin: [origin, origin, origin],
    h,
    selectedVertices: [0, 0, 0],
    res,
    damping: 0,
    stretchCompliance: 0,
    skin,
    ramp: 2 * h,
    targetTriCount: mesh.tris.length,
    visibilityThreshold: hidden ?? 0,
    viewCone: VIEW_CONE,
    adaptTolerance,
    pullOffset,
    pullEdge,
    carveDepth,
    minFeature,
    cutNormal: cut?.normal ?? [0, 0, 0],
    cutOffset: cut?.offset ?? 0,
    cutLid: cut?.lid && mud === "flood" ? 1 : 0,
    digLid: cut?.lid && mud === "views" ? 1 : 0,
    tunnelRadius: tunnel,
    noHold: noHold ? 1 : 0,
    mudRes: res,
  });

  const cells = Math.ceil(res / CELL_GROUP);
  const lines = Math.ceil(res / LINE_GROUP);
  if (minFeature > 0) await run(timing, [
    ["clearFeatureArea", (pass) => pass.run(p.clearFeatureArea, { workgroups: [cells, cells, cells] })],
    ["splatFeatureArea", (pass) => pass.run(p.splatFeatureArea, { workgroups: wideWorkgroups(mesh.tris.length) })],
    ["filterFeatures", (pass) => pass.run(p.filterFeatures, { workgroups: wideWorkgroups(mesh.tris.length) })],
  ]);
  await run(timing, [
    ["clearGrid", (pass) => pass.run(p.clearGrid, { workgroups: [cells, cells, cells] })],
    ["splatDistance", (pass) => pass.run(p.splatDistance, { workgroups: wideWorkgroups(mesh.tris.length) })],
  ]);
  // Kubełki celu do dokładnego najbliższego punktu (owijanie).
  const targetBins = Math.ceil(targetBinRes(res) / CELL_GROUP);
  await run(timing, [
    ["clearTargetBins", (pass) => pass.run(p.clearTargetBins, { workgroups: [targetBins, targetBins, targetBins] })],
    ["countTargetBins", (pass) => pass.run(p.countTargetBins, { workgroups: wideWorkgroups(mesh.tris.length) })],
    ["scanTargetBins", (pass) => pass.run(p.scanTargetBins, { workgroups: [1, 1, 1] })],
    ["fillTargetBins", (pass) => pass.run(p.fillTargetBins, { workgroups: wideWorkgroups(mesh.tris.length) })],
  ]);
  if (hidden !== undefined) {
    // Wypełnienie zakrytego: najbliższy trójkąt celu w każdej komórce, a gdy jest poniżej progu
    // widoczności i sam punkt też, komórka staje się ścianą floodu. Wymaga `targetVisibility`.
    const grid = { workgroups: [cells, cells, cells] as [number, number, number] };
    await run(timing, [
      ["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })],
      ["seedNearTarget", (pass) => pass.run(p.seedNearTarget, grid)],
      ...JUMP_STEPS.map((_, k): [string, PassBody] => [
        "jumpFloodAll",
        (pass) =>
          pass.run(p.jumpFloodAll, grid, {
            dynamicOffsets: { jump: k * UNIFORM_STRIDE },
            ...(k % 2 ? { resources: { nearSrc: r.nearB, nearDst: r.nearA } } : {}),
          }),
      ]),
      ["markHidden", (pass) => pass.run(p.markHidden, grid)],
    ]);
  }
  // Flood do zbieżności, potem naprawa konfiguracji krytycznych. Naprawa stawia ściany w `skin`
  // i może odciąć kieszeń powietrza, więc po niej powietrze startuje od nowa, aż naprawa nic nie zmieni.
  let rounds = 0;
  let passes = 0;
  let flooded = 0;
  let repairs = 0;
  while (passes < 16) {
    passes++;
    // Linie na wylot liczą się raz; kolejne przebiegi naprawy tylko zabierają powietrze nowym ścianom (`dropAir`).
    // Płaszczyzna odcięcia po każdej odbudowie powietrza: naprawa czyta `air`.
    const cutAir: [string, PassBody] = ["cutAir", (pass) => pass.run(p.cutAir, { workgroups: [cells, cells, cells] })];
    if (mud === "views" && passes > 1) await run(timing, [["dropAir", (pass) => pass.run(p.dropAir, { workgroups: [cells, cells, cells] })], cutAir]);
    else await run(timing, [["seedAir", (pass) => pass.run(p.seedAir, { workgroups: [cells, cells, cells] })]]);
    if (mud === "views" && passes === 1) {
      await run(
        timing,
        [["markWide", (pass) => pass.run(p.markWide, { workgroups: [cells, cells, cells] })] as [string, PassBody], ...Array.from({ length: CARVE_LINES }, (_, k): [string, PassBody] => [
          "carveView",
          (pass) => pass.run(p.carveView, { workgroups: [cells, cells, cells] }, { dynamicOffsets: { carvePass: k * UNIFORM_STRIDE } }),
        ])],
      );
      if (carveDepth > 0) {
        await run(
          timing,
          Array.from({ length: 2 * CARVE_LINES }, (_, k): [string, PassBody] => [
            "carveShallow",
            (pass) => pass.run(p.carveShallow, { workgroups: [cells, cells, cells] }, { dynamicOffsets: { carvePass: k * UNIFORM_STRIDE } }),
          ]),
        );
      }
      await run(
        timing,
        Array.from({ length: smooth }).flatMap((): [string, PassBody][] => [
          ["smoothAir", (pass) => pass.run(p.smoothAir, { workgroups: [cells, cells, cells] })],
          ["commitAir", (pass) => pass.run(p.commitAir, { workgroups: [cells, cells, cells] })],
        ]),
      );
      await run(
        timing,
        Array.from({ length: CARVE_WIDTH }, (_, k): [string, PassBody] => [
          "widenAir",
          (pass) => pass.run(p.widenAir, { workgroups: [cells, cells, cells] }, { dynamicOffsets: { carvePass: k * UNIFORM_STRIDE } }),
        ]),
      );
      await run(timing, [cutAir]);
    }
    for (let round = 0; round < (mud === "views" ? 0 : 32); round++) {
      rounds++;
      await run(
        timing,
        [0, 1, 2].map((axis): [string, PassBody] => [
          `floodAxis${axis}`,
          (pass) => pass.run(p.floodAxis, { workgroups: [lines, lines, 1] }, { dynamicOffsets: { sweep: axis * UNIFORM_STRIDE } }),
        ]),
      );
      const s = (await r.mudStats.readback({ dropIfBusy: false })) as { floodChanges: number };
      const changed = s.floodChanges - flooded;
      flooded = s.floodChanges;
      if (changed === 0) break;
    }
    if (mud === "flood") await run(timing, [cutAir]);
    if (tunnel > 0) rounds += await closeTunnels(timing, res, tunnel);
    if (!repair) break;
    await run(timing, [["repairMud", (pass) => pass.run(p.repairMud, { workgroups: [cells, cells, cells] })]]);
    const s = (await r.mudStats.readback({ dropIfBusy: false })) as { repairs: number };
    const changed = s.repairs - repairs;
    repairs = s.repairs;
    if (changed === 0) break;
  }
  return { rounds, passes, repairs, h, origin };
}

/**
 * Zamykanie tuneli po zbudowaniu powietrza (K = `radius` komórek): głębokość powietrza, flood rdzenia do zbieżności, zasięg odrostu
 * i odrost warstwami po ośmiu podkratkach. Zwraca liczbę rund floodu rdzenia.
 */
async function closeTunnels(timing: Timing, res: number, radius: number) {
  const cells = Math.ceil(res / CELL_GROUP);
  const half = Math.ceil(Math.ceil(res / 2) / CELL_GROUP);
  const lines = Math.ceil(res / LINE_GROUP);
  const grid = { workgroups: [cells, cells, cells] as [number, number, number] };
  await run(timing, [
    ["depthAir", (pass) => pass.run(p.depthAir, grid)],
    ...Array.from({ length: radius }, (): [string, PassBody] => ["erodeAir", (pass) => pass.run(p.erodeAir, grid)]),
    ["seedCore", (pass) => pass.run(p.seedCore, grid)],
  ]);
  let rounds = 0;
  let flooded = ((await r.mudStats.readback({ dropIfBusy: false })) as { floodChanges: number }).floodChanges;
  for (; rounds < 64; ) {
    rounds++;
    await run(
      timing,
      [0, 1, 2].map((axis): [string, PassBody] => [
        "floodCore",
        (pass) => pass.run(p.floodCore, { workgroups: [lines, lines, 1] }, { dynamicOffsets: { sweep: axis * UNIFORM_STRIDE } }),
      ]),
    );
    const s = (await r.mudStats.readback({ dropIfBusy: false })) as { floodChanges: number };
    const changed = s.floodChanges - flooded;
    flooded = s.floodChanges;
    if (changed === 0) break;
  }
  const grow: [string, PassBody][] = [];
  for (let layer = 1; layer <= radius; layer++) {
    for (let round = 0; round < TUNNEL_ROUNDS; round++) {
      for (let sub = 0; sub < 8; sub++) {
        grow.push(["growAir", (pass) => pass.run(p.growAir, { workgroups: [half, half, half] }, { dynamicOffsets: { carvePass: (8 * layer + sub) * UNIFORM_STRIDE } })]);
      }
    }
  }
  await run(timing, [
    ["reachAir", (pass) => pass.run(p.reachAir, grid)],
    ...Array.from({ length: radius }, (): [string, PassBody] => ["spreadReach", (pass) => pass.run(p.spreadReach, grid)]),
    ...grow,
  ]);
  return rounds;
}

/** Kawałki folii: etykietowanie wierzchołków po krawędziach (`COMPONENT_ROUNDS` rund). */
export async function countComponents(timing: Timing) {
  const verts = { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) };
  const edges = { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) };
  await run(timing, [
    ["seedLabels", (pass) => pass.run(p.seedLabels, verts)],
    ...Array.from({ length: COMPONENT_ROUNDS }).flatMap((): [string, PassBody][] => [
      ["linkLabels", (pass) => pass.run(p.linkLabels, edges)],
      ["jumpLabels", (pass) => pass.run(p.jumpLabels, verts)],
      ["jumpLabels", (pass) => pass.run(p.jumpLabels, verts)],
    ]),
    ["countComponents", (pass) => pass.run(p.countComponents, verts)],
  ]);
  return ((await r.meshStats.readback({ dropIfBusy: false })) as { components: number }).components;
}

/**
 * Siatka folii z błotka (Surface Nets) i argumenty dispatchu po trójkątach. `levels` > 0 scala komórki
 * w kostki do 2^levels według widoczności (`targetVisibility` przez `nearTri`, czyli po `splatNearest`).
 */
/** Lista sąsiadów (CSR wierzchołek → krawędzie): zliczenie, suma prefiksowa, wypełnienie, sortowanie. */
export const adjacencyPasses = (): [string, PassBody][] => [
  ["clearAdjacency", (pass) => pass.run(p.clearAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["countAdjacency", (pass) => pass.run(p.countAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["scanAdjacency", (pass) => pass.run(p.scanAdjacency, { workgroups: [1, 1, 1] })],
  ["fillAdjacency", (pass) => pass.run(p.fillAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["sortAdjacency", (pass) => pass.run(p.sortAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
];

/**
 * Dociągnięcie do płaszczyzny odcięcia: krawędź → trójkąty i normalne wierzchołków, mapa głębi zaślepki, wierzchołki widoczne
 * z płaszczyzny do CUT_REACH na ścianę (poza tymi na powierzchni odwróconej od niej).
 */
export const cutPasses = (res: number): [string, PassBody][] => [
  ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
  ["foilNormals", (pass) => pass.run(p.foilNormals, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["clearCutDepth", (pass) => pass.run(p.clearCutDepth, { workgroups: wideWorkgroups(res * res) })],
  ["splatCutDepth", (pass) => pass.run(p.splatCutDepth, { indirectBuffer: r.triDispatch })],
  ["pullToCut", (pass) => pass.run(p.pullToCut, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
];

/**
 * Lustro względem płaszczyzny odcięcia po `cutPasses` (krawędź → trójkąty i czysty szew z nich): domknięcie zaślepki, kopie
 * i martwe elementy, kompaktowanie, CSR.
 */
export const mirrorPasses = (): [string, PassBody][] => [
  ...Array.from({ length: SEAM_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["closeSeam", (pass) => pass.run(p.closeSeam, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["commitRelax", (pass) => pass.run(p.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ]),
  ["markSeam", (pass) => pass.run(p.markSeam, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) })],
  ["mirrorVerts", (pass) => pass.run(p.mirrorVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["mirrorEdges", (pass) => pass.run(p.mirrorEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["mirrorKeep", (pass) => pass.run(p.mirrorKeep, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["mirrorTris", (pass) => pass.run(p.mirrorTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) })],
  ["startMirror", (pass) => pass.run(p.startMirror, { items: 1 })],
  ["scanCompact", (pass) => pass.run(p.scanCompact, { workgroups: [1, 1, 1] })],
  ["moveVerts", (pass) => pass.run(p.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["moveEdges", (pass) => pass.run(p.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["moveTris", (pass) => pass.run(p.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) })],
  ["commitMesh", (pass) => pass.run(p.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["finishMirror", (pass) => pass.run(p.finishMirror, { items: 1 })],
  ["prepareDispatch", (pass) => pass.run(p.prepareDispatch, { items: 1 })],
  ...adjacencyPasses(),
];

const relaxPasses = (): [string, PassBody][] =>
  Array.from({ length: RELAX_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["relaxFoil", (pass) => pass.run(p.relaxFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["commitRelax", (pass) => pass.run(p.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ]);

/** Rundy kolapsu krótkich krawędzi: krawędź → trójkąty, kandydaci, rezerwacja, kolaps, kompaktowanie, CSR. */
export const collapsePasses = (): [string, PassBody][] =>
  Array.from({ length: COLLAPSE_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["proposeCollapse", (pass) => pass.run(p.proposeCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["claimCollapse", (pass) => pass.run(p.claimCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["ringCollapse", (pass) => pass.run(p.ringCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["tieCollapse", (pass) => pass.run(p.tieCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["applyCollapse", (pass) => pass.run(p.applyCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["scanCompact", (pass) => pass.run(p.scanCompact, { workgroups: [1, 1, 1] })],
    ["moveVerts", (pass) => pass.run(p.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["moveEdges", (pass) => pass.run(p.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["moveTris", (pass) => pass.run(p.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) })],
    ["commitMesh", (pass) => pass.run(p.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["finishCompact", (pass) => pass.run(p.finishCompact, { items: 1 })],
    ["prepareDispatch", (pass) => pass.run(p.prepareDispatch, { items: 1 })],
    ...adjacencyPasses(),
  ]);

/** Rundy flipów: krawędź → trójkąty, kandydaci, flipy, nowa lista sąsiadów. */
/** Flipy wzdłuż grani po owijaniu: rundy krawędź → trójkąty, sąsiedzi trójkątów, kandydaci, flipy, CSR. */
export const creasePasses = (): [string, PassBody][] =>
  Array.from({ length: CREASE_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["linkTriangles", (pass) => pass.run(p.linkTriangles, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["proposeCrease", (pass) => pass.run(p.proposeCrease, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["claimFlips", (pass) => pass.run(p.claimFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["applyFlips", (pass) => pass.run(p.applyFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ...adjacencyPasses(),
  ]);

const flipPasses = (): [string, PassBody][] =>
  Array.from({ length: FLIP_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["proposeFlips", (pass) => pass.run(p.proposeFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["claimFlips", (pass) => pass.run(p.claimFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["applyFlips", (pass) => pass.run(p.applyFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ...adjacencyPasses(),
  ]);

/**
 * Upraszczanie QEM: kwadryki z obecnej siatki, potem rundy: krawędź → trójkąty i sąsiedzi trójkątów, koszt i
 * punkt, kandydaci, rezerwacja, dogrywka, kwadryki po kolapsie, kolaps, kompaktowanie (z kwadrykami i
 * kierunkami dociągania), CSR.
 */
export const simplifyPasses = (): [string, PassBody][] => [
  ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
  ["initQuadrics", (pass) => pass.run(p.initQuadrics, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ...Array.from({ length: SIMPLIFY_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["linkTriangles", (pass) => pass.run(p.linkTriangles, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["edgeCost", (pass) => pass.run(p.edgeCost, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["proposeSimplify", (pass) => pass.run(p.proposeSimplify, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["claimCollapse", (pass) => pass.run(p.claimCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["ringCollapse", (pass) => pass.run(p.ringCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["tieCollapse", (pass) => pass.run(p.tieCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["mergeQuadrics", (pass) => pass.run(p.mergeQuadrics, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["applySimplify", (pass) => pass.run(p.applySimplify, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["scanCompact", (pass) => pass.run(p.scanCompact, { workgroups: [1, 1, 1] })],
    ["moveVerts", (pass) => pass.run(p.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["moveVertData", (pass) => pass.run(p.moveVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["moveEdges", (pass) => pass.run(p.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["moveTris", (pass) => pass.run(p.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) })],
    ["commitMesh", (pass) => pass.run(p.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["commitVertData", (pass) => pass.run(p.commitVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["finishSimplify", (pass) => pass.run(p.finishSimplify, { items: 1 })],
    ["prepareDispatch", (pass) => pass.run(p.prepareDispatch, { items: 1 })],
    ...adjacencyPasses(),
  ]),
];

/** Naprawa: rundy kontroli folii i kolapsu krawędzi trójkątów przecinających się albo odwróconych. */
export const repairPasses = (res: number): [string, PassBody][] => {
  const bins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
  return Array.from({ length: REPAIR_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["clearCheck", (pass) => pass.run(p.clearCheck, { workgroups: [bins, bins, bins] })],
    ["measureQuality", (pass) => pass.run(p.measureQuality, { indirectBuffer: r.triDispatch })],
    ["countBins", (pass) => pass.run(p.countBins, { indirectBuffer: r.triDispatch })],
    ["scanBins", (pass) => pass.run(p.scanBins, { workgroups: [1, 1, 1] })],
    ["binFoil", (pass) => pass.run(p.binFoil, { indirectBuffer: r.triDispatch })],
    ["intersectFoil", (pass) => pass.run(p.intersectFoil, { workgroups: [bins, bins, bins] })],
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["markRepair", (pass) => pass.run(p.markRepair, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["proposeRepair", (pass) => pass.run(p.proposeRepair, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["claimCollapse", (pass) => pass.run(p.claimCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["ringCollapse", (pass) => pass.run(p.ringCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["tieCollapse", (pass) => pass.run(p.tieCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["applyCollapse", (pass) => pass.run(p.applyCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["scanCompact", (pass) => pass.run(p.scanCompact, { workgroups: [1, 1, 1] })],
    ["moveVerts", (pass) => pass.run(p.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["moveVertData", (pass) => pass.run(p.moveVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["moveEdges", (pass) => pass.run(p.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["moveTris", (pass) => pass.run(p.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) })],
    ["commitMesh", (pass) => pass.run(p.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["commitVertData", (pass) => pass.run(p.commitVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["finishRepair", (pass) => pass.run(p.finishRepair, { items: 1 })],
    ["prepareDispatch", (pass) => pass.run(p.prepareDispatch, { items: 1 })],
    ...adjacencyPasses(),
  ]);
};

/**
 * Owijanie: wierzchołki z masą i górna granica kontaktu, krawędź → trójkąty dla normalnych, potem podstepy: krawędzie
 * skrócone względem obecnej długości (naciąg folii, która się kurczy), ssanie w stronę celu, iteracje Jacobiego więzów
 * krawędzi z kontaktem po każdej i kontakt cięciw. Na końcu długości spoczynkowe z nowych pozycji.
 */
/** Początek owijania: wierzchołki z masą, offset kontaktu (bazowy albo z wygładzonej skali długości krawędzi). */
export const wrapStartPasses = (): [string, PassBody][] => [
  ["wrapStart", (pass) => pass.run(p.wrapStart, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["edgeScale", (pass) => pass.run(p.edgeScale, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ...Array.from({ length: WRAP_SCALE_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["spreadScale", (pass) => pass.run(p.spreadScale, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["commitScale", (pass) => pass.run(p.commitScale, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ]),
  ["wrapOffset", (pass) => pass.run(p.wrapOffset, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
];

/**
 * Dociąganie odwzorowaniem offsetu: rundy celu (`farGoal` poza zasięgiem kubełków celu, `mapGoal`, offset od dokładnego najbliższego punktu celu) i kroku z
 * kontrolą wachlarza (`mapStep`, krok 1…⅛ bez odwrócenia i igły), `commitRelax`, kontakt cięciw (`chordFoil`, `pushFoil`).
 */
export const mapPasses = (): [string, PassBody][] => [
  ...wrapStartPasses(),
  ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
  ...Array.from({ length: MAP_ROUNDS }).flatMap((): [string, PassBody][] => [
    ["farGoal", (pass) => pass.run(p.farGoal, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["mapGoal", (pass) => pass.run(p.mapGoal, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["mapStep", (pass) => pass.run(p.mapStep, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["commitRelax", (pass) => pass.run(p.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["chordFoil", (pass) => pass.run(p.chordFoil, { indirectBuffer: r.triDispatch })],
    ["pushFoil", (pass) => pass.run(p.pushFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ]),
];

export const wrapPasses = (): [string, PassBody][] => [
  ...wrapStartPasses(),
  ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
  ...Array.from({ length: WRAP_SUBSTEPS }).flatMap((): [string, PassBody][] => [
    ["wrapRest", (pass) => pass.run(p.wrapRest, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["foilNormals", (pass) => pass.run(p.foilNormals, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["suckFoil", (pass) => pass.run(p.suckFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ...Array.from({ length: WRAP_ITERATIONS }).flatMap((_, k): [string, PassBody][] => [
      ["solveDistance", (pass) => pass.run(p.solveDistance, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
      ["chebyshev", (pass) => pass.run(p.chebyshev, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) }, { dynamicOffsets: { iteration: k * UNIFORM_STRIDE } })],
      ["contactFoil", (pass) => pass.run(p.contactFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ]),
    ["chordFoil", (pass) => pass.run(p.chordFoil, { indirectBuffer: r.triDispatch })],
    ["pushFoil", (pass) => pass.run(p.pushFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ]),
  ["settleHeld", (pass) => pass.run(p.settleHeld, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["commitRelax", (pass) => pass.run(p.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ["restEdges", (pass) => pass.run(p.restEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
];

export async function buildSurface(timing: Timing, res: number, levels = 0, pull = false, relax = false, flip = false, collapse = true, simplify = false, repair = false) {
  const cells = Math.ceil(res / CELL_GROUP);
  const grid = { workgroups: [cells, cells, cells] as [number, number, number] };
  await run(timing, [
    ["clearMesh", (pass) => pass.run(p.clearMesh, { items: 1 })],
    ["seedAdapt", (pass) => pass.run(p.seedAdapt, grid)],
    ...Array.from({ length: levels }, (_, k): [string, PassBody] => {
      const blocks = Math.ceil(Math.ceil((res - 1) / 2 ** (k + 1)) / CELL_GROUP);
      return ["collapseBlocks", (pass) => pass.run(p.collapseBlocks, { workgroups: [blocks, blocks, blocks] }, { dynamicOffsets: { adaptPass: k * UNIFORM_STRIDE } })];
    }),
    // Wyrównanie 2:1: rundy po poziomach od najgrubszego do 2.
    ...(levels > 1 ? Array.from({ length: BALANCE_ROUNDS }) : []).flatMap(() =>
      Array.from({ length: levels - 1 }, (_, i): [string, PassBody] => {
        const level = levels - i;
        const blocks = Math.ceil(Math.ceil((res - 1) / 2 ** level) / CELL_GROUP);
        return ["balanceLeaves", (pass) => pass.run(p.balanceLeaves, { workgroups: [blocks, blocks, blocks] }, { dynamicOffsets: { adaptPass: (level - 1) * UNIFORM_STRIDE } })];
      }),
    ),
    ["buildVertices", (pass) => pass.run(p.buildVertices, grid)],
    ["buildTriangles", (pass) => pass.run(p.buildTriangles, grid)],
    ["countNonManifold", (pass) => pass.run(p.countNonManifold, grid)],
    ["prepareDispatch", (pass) => pass.run(p.prepareDispatch, { items: 1 })],
    ...adjacencyPasses(),
    // Kolaps krótkich krawędzi z Surface Nets (pary niemal pokrywających się wierzchołków).
    ...(collapse ? collapsePasses() : []),
    ...(simplify && !pull ? simplifyPasses() : []),
    // Dociąganie na offset, rundy więzu cięciw i długości spoczynkowe krawędzi z nowych pozycji. Liczby
    // wierzchołków i krawędzi CPU nie zna: dispatch na limit bufora, wątki ponad licznik wychodzą od razu.
    ...(pull
      ? ([
          ["pullFoil", (pass) => pass.run(p.pullFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
          ["smoothPull", (pass) => pass.run(p.smoothPull, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
          ["commitRelax", (pass) => pass.run(p.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
          ["finishPull", (pass) => pass.run(p.finishPull, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
          // Relaksacja, flipy spłaszczonych trójkątów i druga relaksacja już na nowej topologii.
          ...(relax ? relaxPasses() : []),
          ...(relax && flip ? [...flipPasses(), ...relaxPasses()] : []),
          // Upraszczanie po ułożeniu folii, przed więzem cięciw (ten pilnuje odstępu nowych, dłuższych cięciw).
          ...(simplify ? simplifyPasses() : []),
          ...Array.from({ length: PULL_ROUNDS }).flatMap((): [string, PassBody][] => [
            ["pushChords", (pass) => pass.run(p.pushChords, { indirectBuffer: r.triDispatch })],
            ["pushVerts", (pass) => pass.run(p.pushVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
          ]),
          ["restEdges", (pass) => pass.run(p.restEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
        ] as [string, PassBody][])
      : []),
    ...(repair ? repairPasses(res) : []),
    // Wierzchołki zepchnięte za ścianę odcięcia wracają na nią.
    ["clampCut", (pass) => pass.run(p.clampCut, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ]);
}

/** Wgrywa siatkę folii z CPU (tylko test) i przygotowuje dispatch po trójkątach. */
export async function uploadFoil(timing: Timing, foil: Mesh) {
  const stride = r.verts.compiledInfo.physicalStride;
  const staging = new ArrayBuffer(stride * foil.verts.length);
  const view = new DataView(staging);
  foil.verts.forEach((pos, id) => r.verts.encodeInto({ pos, invMass: 1, prevPos: pos, id, iterPos: pos }, view, id * stride));
  device.queue.writeBuffer(r.verts.gpu, 0, staging);
  device.queue.writeBuffer(r.tris.gpu, 0, new Uint32Array(foil.tris.flat()));
  // Krawędzie z trójkątów i lista sąsiadów (CSR), jak po budowie folii na GPU.
  const edges = new Map<string, [number, number]>();
  for (const t of foil.tris) for (let s = 0; s < 3; s++) {
    const [a, b] = [Math.min(t[s]!, t[(s + 1) % 3]!), Math.max(t[s]!, t[(s + 1) % 3]!)];
    edges.set(`${a},${b}`, [a, b]);
  }
  const edgeStride = r.edges.compiledInfo.physicalStride;
  const edgeStaging = new ArrayBuffer(edgeStride * Math.max(edges.size, 1));
  const edgeView = new DataView(edgeStaging);
  [...edges.values()].forEach(([a, b], k) => r.edges.encodeInto({ a, b, rest: 0, lambda: 0, corr: [0, 0, 0] }, edgeView, k * edgeStride));
  device.queue.writeBuffer(r.edges.gpu, 0, edgeStaging);
  r.counts.write({ vertCount: foil.verts.length, edgeCount: edges.size, triCount: foil.tris.length });
  await run(timing, [["prepareDispatch", (pass) => pass.run(p.prepareDispatch, { items: 1 })], ...adjacencyPasses()]);
}

export interface ChordStats {
  vertexDeficit: number;
  vertexExcess: number;
  edgeDeficit: number;
  edgeExcess: number;
  faceDeficit: number;
  faceExcess: number;
}

/** Odchyłki folii od poziomu skin w próbkach trójkątów; `triDispatch` musi być gotowy. */
export async function measureChord(timing: Timing): Promise<ChordStats> {
  await run(timing, [
    ["clearChord", (pass) => pass.run(p.clearChord, { items: 1 })],
    ["measureChord", (pass) => pass.run(p.measureChord, { indirectBuffer: r.triDispatch })],
  ]);
  // Pola to bity f32 w atomikach u32 (atomicMax na nieujemnych floatach).
  const bits = (await r.chordStats.readback({ dropIfBusy: false })) as Record<keyof ChordStats, number>;
  const asFloat = (u: number) => new Float32Array(new Uint32Array([u]).buffer)[0]!;
  return Object.fromEntries(Object.entries(bits).map(([k, v]) => [k, asFloat(v)])) as unknown as ChordStats;
}

export interface WrapStats {
  maxBurial: number;
  cells: number;
  unreached: number;
}

/** Zakopanie celu pod folią: odległość do powietrza (jump flooding) w komórkach przecinających cel. */
export async function measureBurial(timing: Timing, res: number): Promise<WrapStats> {
  const cells = Math.ceil(res / CELL_GROUP);
  const grid = { workgroups: [cells, cells, cells] as [number, number, number] };
  await run(timing, [
    ["seedNearAir", (pass) => pass.run(p.seedNearAir, grid)],
    ...JUMP_STEPS.map((_, k): [string, PassBody] => [
      "jumpFlood",
      (pass) =>
        pass.run(p.jumpFlood, grid, {
          dynamicOffsets: { jump: k * UNIFORM_STRIDE },
          // Ping-pong: parzyste przejścia A → B, nieparzyste B → A.
          ...(k % 2 ? { resources: { nearSrc: r.nearB, nearDst: r.nearA } } : {}),
        }),
    ]),
    ["measureBurial", (pass) => pass.run(p.measureBurial, grid)],
  ]);
  const s = (await r.wrapStats.readback({ dropIfBusy: false })) as WrapStats;
  return { ...s, maxBurial: new Float32Array(new Uint32Array([s.maxBurial]).buffer)[0]! };
}

export interface Case {
  name: string;
  /** Kształt może zależeć od skinu (przerwa liczona względem 2·skin). */
  mesh: (skin: number) => Mesh;
  expect: (mesh: Mesh, skin: number) => { area: number; volume: number };
  /** Oczekiwana charakterystyka Eulera siatki; brak = 2 albo 4 (próg sklejenia). */
  chi?: number;
}

const DIAGONAL: Vec3 = [1, 1, 1];
const SPHERE_R = 0.3;

/** Kształty z wynikiem analitycznym. Sfery idą po przekątnej kratki, żeby trafić w konfiguracje krytyczne. */
export const shapes = (() => {
  const sphere = icosphere(0.5, 5);
  const box = cube(1, 48);
  const pair = (name: string, gap: (skin: number) => number, chi?: number): Case => ({
    name,
    mesh: (skin) => twoSpheres(SPHERE_R, gap(skin), DIAGONAL),
    expect: (_mesh, skin) => twoSpheresOffset(SPHERE_R, gap(skin), skin),
    ...(chi === undefined ? {} : { chi }),
  });
  return {
    sphere: { name: "sphere r0.5", mesh: () => sphere, expect: polyhedronOffset, chi: 2 } satisfies Case,
    cube: { name: "cube a1", mesh: () => box, expect: polyhedronOffset, chi: 2 } satisfies Case,
    merged: pair("2sph g=s", (s) => s, 2),
    apart: pair("2sph g=2s+.08", (s) => 2 * s + 0.08, 4),
    pinch: [-0.01, 0, 0.01, 0.02].map((d) => pair(`2sph g=2s${d < 0 ? "" : "+"}${d}`, (s) => 2 * s + d)),
  };
})();
