// Zamknięta kostka ma jedną powłokę, również po redukcji z niecałkowitym stosunkiem h.
import { strict as assert } from "node:assert";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });
const file = `${import.meta.dir}/../public/models/proc/cube.glb`;
const cube = parseModel(file, await Bun.file(file).arrayBuffer());
const sw = await createEngine();
sw.loadTarget(cube);
sw.setMud("views");
sw.setNarrow(true);
sw.setSmooth(2);
sw.setCarveDepth(10);
sw.setPull(null);
sw.setAdaptive(false);
sw.setSimplify(false);
sw.setCollapse(false);
sw.setRepair(0);

async function check(res: number, mud: number, cached: boolean) {
  const stages: string[] = [];
  const s = await sw.buildFoil(res, (label) => stages.push(label), mud);
  assert.equal(stages.includes("reducing cached mud"), cached);
  assert.equal(stages.some((l) => l.startsWith("mud: carving")), !cached);
  assert.equal(s.vertCount - s.edgeCount + s.triCount, 2);
  assert.equal(s.nonManifoldEdges, 0);
  assert.equal(s.openQuads, 0);
  assert.equal(s.contact.binOverflow, 0);
  const { positions } = await sw.readFoil();
  for (let k = 0; k < 3; k++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = k; i < positions.length; i += 3) {
      lo = Math.min(lo, positions[i]!);
      hi = Math.max(hi, positions[i]!);
    }
    assert.ok(Math.abs(lo + 1 + s.skin) < 1e-5 && Math.abs(hi - 1 - s.skin) < 1e-5);
  }
  return s.triCount;
}

const initial = await check(32, 96, false);
await check(16, 96, true);
assert.equal(await check(32, 96, true), initial);
sw.setSmooth(3);
await check(32, 96, false);
sw.loadTarget(cube);
await check(32, 96, false);
await check(32, 32, false);
await check(16, 32, true);
process.exit(0);
