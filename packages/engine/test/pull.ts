// Dociąganie folii (`pullFoil`): wierzchołek idzie na PULL_OFFSET · h od najbliższego punktu celu, opcjonalnie
// z relaksacją styczną (`relaxFoil`), która wyrównuje trójkąty po powierzchni offsetu.
// Na sferze R wierzchołki leżą wtedy dokładnie na R + offset, więc odległość od celu do folii (od strony
// celu) to offset plus ugięcie cięciw: średnia blisko offsetu, maksimum nad nim o ugięcie. Bez
// dociągania folia leży na skinie z podłogą 0.6 h. Każdy wariant ma zostać bez przebić i bez trójkątów
// odwróconych; igły i najgorsza jakość to pomiar.
import { ADAPT_LEVELS, CELL_GROUP, CHECK_BIN, LIMITS, GAP_HIST_BINS, GAP_HIST_MAX, PULL_OFFSET, VIS_HIST_AREA_SCALE, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, device, p, r, run, shapes, tube, type Mesh, type Timing } from "./common";

interface Result {
  flips: number;
  chi: number;
  vertCount: number;
  gapMax: number;
  gapMean: number;
  unreached: number;
  intersections: number;
  flipped: number;
  needles: number;
  minQuality: number;
  binOverflow: number;
  adjacencyErrors: number;
}

const f32 = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;

async function foil(mesh: Mesh, res: number, levels: number, pull: boolean, relax: boolean, flip: boolean): Promise<Result> {
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, mesh, res, 0.02);
  device.queue.writeBuffer(r.targetVisibility.gpu, 0, new Float32Array(mesh.tris.length).fill(1));
  await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
  await buildSurface(timing, res, levels, pull, relax, flip);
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
  const mesh2 = (await r.meshStats.readback({ dropIfBusy: false })) as { flips: number };
  const gap = (await r.gapStats.readback({ dropIfBusy: false })) as { maxDist: number; unreached: number };
  const hist = ((await r.gapHistogram.readback({ dropIfBusy: false, count: GAP_HIST_BINS })) as number[]).map((x) => x / VIS_HIST_AREA_SCALE);
  const total = hist.reduce((a, b) => a + b, 0);
  const mean = hist.reduce((sum, a, k) => sum + (a * (k + 0.5) * GAP_HIST_MAX) / GAP_HIST_BINS, 0) / total;
  const check = (await r.checkStats.readback({ dropIfBusy: false })) as Omit<Result, "vertCount" | "gapMax" | "gapMean" | "unreached" | "flips" | "chi">;
  return { flips: mesh2.flips, chi: counts.vertCount - counts.edgeCount + counts.triCount, vertCount: counts.vertCount, gapMax: f32(gap.maxDist) / h, gapMean: mean, unreached: gap.unreached, ...check, minQuality: f32(check.minQuality) };
}

let failures = 0;
console.log(`dociąganie na ${PULL_OFFSET} h; odległości od celu do folii w h (średnia z histogramu co 0.25 h)`);
console.log("model            res  mesh      pull      V   max   mean  deep  przebicia odwrócone igły  min q  przepełn.  CSR   χ flipy");
for (const shape of [shapes.sphere, shapes.cube, shapes.merged, { name: "tube", mesh: () => tube(0.5, 0.25, 0.8) }]) {
  const mesh = shape.mesh(0.02);
  for (const res of [64, 128]) {
    for (const levels of [0, ADAPT_LEVELS]) {
      for (const [pull, relax, flip] of [[false, false, false], [true, true, false], [true, true, true]] as const) {
        const s = await foil(mesh, res, levels, pull, relax, flip);
        // Sfera po dociągnięciu: średnia najwyżej o ćwierć koszyka histogramu ponad offset (koszyki co 0.25 h).
        const sphereOk = !pull || shape !== shapes.sphere || Math.abs(s.gapMean - PULL_OFFSET) <= 0.25;
        // Twarde warunki na ścieżce domyślnej (dociąganie z relaksacją); bez relaksacji to pomiar porównawczy.
        const ok = s.adjacencyErrors === 0 && (!relax || (s.intersections === 0 && s.flipped === 0 && s.binOverflow === 0 && sphereOk));
        if (!ok) failures++;
        console.log(
          `${shape.name.padEnd(15)} ${String(res).padStart(4)}  ${(levels ? "adaptive" : "uniform").padEnd(8)} ${(flip ? "flip" : relax ? "relax" : pull ? "yes" : "no").padEnd(5)} ${String(s.vertCount).padStart(6)} ` +
            `${s.gapMax.toFixed(2).padStart(5)} ${s.gapMean.toFixed(2).padStart(6)} ${String(s.unreached).padStart(5)} ${String(s.intersections).padStart(10)} ${String(s.flipped).padStart(9)} ` +
            `${String(s.needles).padStart(4)} ${s.minQuality.toFixed(3).padStart(6)} ${String(s.binOverflow).padStart(9)} ${String(s.adjacencyErrors).padStart(4)} ${String(s.chi).padStart(3)} ${String(s.flips).padStart(5)}` + (ok ? "" : "  FAIL"),
        );
      }
    }
  }
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
