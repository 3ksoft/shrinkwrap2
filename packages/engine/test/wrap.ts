// Owijanie folii (`wrapPasses`): ssanie w stronę celu, naciąg krawędzi, kontakt wierzchołków i cięciw na offsecie od
// celu. Na sferze każdy wierzchołek z masą kończy na offsecie, podniesiony najwyżej o ugięcie cięciw, więc najmniejsza i
// największa odległość wierzchołka od celu to offset. Sześcian z górną ścianą pofalowaną drobniej niż krok kratki
// ma płaską powierzchnię offsetu (fala znosi się do ok. 0.03 h), więc owinięta folia nie może mieć na niej więcej
// załamań niż na gładkim sześcianie. Dociąganie do najbliższego punktu jest punktem odniesienia.
import { CHECK_BIN, CELL_GROUP, GAP_HIST_BINS, GAP_HIST_MAX, LIMITS, PULL_OFFSET, VIS_HIST_AREA_SCALE, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, bumpyBox, cube, device, mapPasses, p, r, run, shapes, tube, wrapPasses, type Mesh, type PassBody, type Timing } from "./common";

// Skin jak w GUI: sama podłoga 0.6 h.
const SKIN = 1e-9;
const f32 = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;
type Mode = "skin" | "pull" | "wrap" | "map";

async function foil(mesh: Mesh, res: number, mode: Mode) {
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, mesh, res, SKIN);
  device.queue.writeBuffer(r.targetVisibility.gpu, 0, new Float32Array(mesh.tris.length).fill(1));
  await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
  await buildSurface(timing, res, 0, mode === "pull", mode === "pull", mode === "pull");
  const t0 = performance.now();
  if (mode === "wrap") await run(timing, wrapPasses());
  if (mode === "map") await run(timing, mapPasses());
  await device.queue.onSubmittedWorkDone();
  const ms = performance.now() - t0;
  const cells = Math.ceil(res / CELL_GROUP);
  const bins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
  const passes: [string, PassBody][] = [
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
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["measureFolds", (pass) => pass.run(p.measureFolds, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["clearContact", (pass) => pass.run(p.clearContact, { items: 1 })],
    ["measureContact", (pass) => pass.run(p.measureContact, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ];
  await run(timing, passes);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const gap = (await r.gapStats.readback({ dropIfBusy: false })) as { maxDist: number; unreached: number };
  const hist = ((await r.gapHistogram.readback({ dropIfBusy: false, count: GAP_HIST_BINS })) as number[]).map((x) => x / VIS_HIST_AREA_SCALE);
  const total = hist.reduce((a, b) => a + b, 0);
  const mean = hist.reduce((sum, a, k) => sum + (a * (k + 0.5) * GAP_HIST_MAX) / GAP_HIST_BINS, 0) / total;
  const check = (await r.checkStats.readback({ dropIfBusy: false })) as Record<string, number>;
  const contact = (await r.contactStats.readback({ dropIfBusy: false })) as { minDist: number; maxDist: number; frozen: number; binOverflow: number };
  return {
    h,
    ms,
    chi: counts.vertCount - counts.edgeCount + counts.triCount,
    vertCount: counts.vertCount,
    gapMax: f32(gap.maxDist) / h,
    gapMean: mean,
    contactMin: f32(contact.minDist) / h,
    contactMax: f32(contact.maxDist) / h,
    frozen: mode === "wrap" || mode === "map" ? contact.frozen : 0,
    binOverflow: contact.binOverflow,
    intersections: check.intersections!,
    flipped: check.flipped!,
    needles: check.needles!,
    minQuality: f32(check.minQuality!),
    adjacencyErrors: check.adjacencyErrors!,
    folds: check.folds!,
    sharpFolds: check.sharpFolds!,
  };
}

let failures = 0;
console.log(`offset ${PULL_OFFSET} h; odległości w h; kontakt = najmniejsza i największa odległość wierzchołka z masą od celu`);
console.log("model           res  tryb       V   max   mean  kontakt min/max  stoi  przebicia odwr. igły  min q  >60° >90°  CSR  χ     ms");
for (const res of [64, 128]) {
  // Fala o długości h/4 i amplitudzie 0.3 h, 4 wierzchołki celu na długość fali (piramidki). Nad dołkiem najbliższe
  // szczyty są h/8 w bok, więc powierzchnia offsetu 0.25 h jest płaska do ok. 0.03 h.
  const h = (1 + 2 * SKIN) / (res - 8);
  const waves = Math.round(4 / h);
  const bumpy = { name: "bumpy λ=h/4", mesh: () => bumpyBox(1, 48, 4 * waves, waves, 0.3 * h) };
  const smooth = { name: "cube a1", mesh: () => cube(1, 48) };
  const folds = new Map<string, number>();
  // Pofalowany sześcian tylko przy 64: przy 128 ma 7 mln trójkątów celu.
  for (const shape of [shapes.sphere, smooth, ...(res === 64 ? [bumpy] : []), shapes.merged, { name: "tube", mesh: () => tube(0.5, 0.25, 0.8) }]) {
    const mesh = shape.mesh(0.02);
    for (const mode of ["skin", "pull", "wrap", "map"] as const) {
      const s = await foil(mesh, res, mode);
      folds.set(`${shape.name} ${mode}`, s.folds);
      let ok = s.adjacencyErrors === 0 && s.binOverflow === 0 && s.chi === 2 - (shape.name === "tube" ? 2 : 0);
      if (mode === "map") ok &&= s.intersections === 0 && s.flipped === 0;
      if (mode === "wrap") {
        ok &&= s.intersections === 0 && s.flipped === 0;
        // Sfera: wierzchołki na offsecie, podniesione najwyżej o ugięcie cięciw (kontakt cięciw), ok. l² / 6R ≈ 0.01 h.
        if (shape === shapes.sphere) ok &&= s.frozen === 0 && s.contactMin > PULL_OFFSET - 0.005 && s.contactMax < PULL_OFFSET + 0.02;
        if (shape === bumpy) ok &&= s.folds <= (folds.get(`${smooth.name} wrap`) ?? 0) + 4;
      }
      if (!ok) failures++;
      console.log(
        `${shape.name.padEnd(14)} ${String(res).padStart(4)}  ${mode.padEnd(5)} ${String(s.vertCount).padStart(6)} ${s.gapMax.toFixed(2).padStart(5)} ${s.gapMean.toFixed(2).padStart(6)} ` +
          `${s.contactMin.toFixed(3).padStart(7)} ${s.contactMax.toFixed(3).padStart(7)} ${String(s.frozen).padStart(6)} ${String(s.intersections).padStart(10)} ${String(s.flipped).padStart(6)} ` +
          `${String(s.needles).padStart(4)} ${s.minQuality.toFixed(3).padStart(6)} ${String(s.folds).padStart(5)} ${String(s.sharpFolds).padStart(4)} ${String(s.adjacencyErrors).padStart(4)} ${String(s.chi).padStart(2)} ${s.ms.toFixed(0).padStart(6)}` +
          (ok ? "" : "  FAIL"),
      );
    }
  }
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
