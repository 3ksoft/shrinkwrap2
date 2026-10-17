import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const name = process.argv[2] ?? "planes/7_st_planes0.glb";
const res = Number(process.argv[3] ?? 256);
const tol = Number(process.argv[4] ?? 64);
const sw = await createEngine();
const file = resolve(import.meta.dir, "../public/models", name);
const mesh = parseModel(file, readFileSync(file).buffer as ArrayBuffer);
sw.loadTarget(mesh);
sw.setMud((process.env.MUD ?? "flood") as "flood" | "views");
sw.setCarveDepth(Number(process.env.DIG ?? 4));
sw.setSmooth(Number(process.env.SMOOTH ?? 2));
sw.setNarrow(process.env.NARROW === "1");
sw.setAdaptive(process.env.RAW !== "1");
sw.setPull(process.env.RAW === "1" ? null : Number(process.env.PULL ?? 0.1));
sw.setWrap(true);
sw.setCollapse(process.env.RAW !== "1");
sw.setSimplify(process.env.SIMPLIFY !== "0");
sw.setAdaptTolerance(tol);
sw.setVisibilityThreshold(Number(process.env.THRESHOLD ?? 0.01));
if (process.env.VIEWS) (globalThis as { __carveViews?: number[] }).__carveViews = process.env.VIEWS.split(",").map(Number);
await sw.analyzeTarget();
for (const rounds of (process.env.ROUNDS ?? "0,1,2,3,4,6").split(",").map(Number)) {
  sw.setRepair(rounds);
  const t0 = performance.now();
  const s = await sw.buildFoil(res);
  const ms = performance.now() - t0;
  const c = s.check;
  console.log(`${ms.toFixed(0)} ms  mudRepairs ${s.repairs}  rounds ${rounds}  V ${s.vertCount}  repaired ${s.repaired} in ${s.repairRounds}  int ${c.intersections}  flipped ${c.flipped}  needles ${c.needles}  minQ ${c.minQuality.toFixed(3)}  χ ${s.vertCount - s.edgeCount + s.triCount}  vol ${s.volume.toFixed(4)} unreached ${s.gap.unreached} gapMean ${s.gap.mean.toFixed(2)} folds ${c.folds} sharp ${c.sharpFolds} held ${s.contact.frozen} nonman ${s.nonManifoldEdges}  adjErr ${c.adjacencyErrors}  binOvf ${c.binOverflow}`);
}
process.exit(0);
