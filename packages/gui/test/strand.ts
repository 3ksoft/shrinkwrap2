// Nitka nad kostką mieści się w promieniu 3 h kratki 32, ale na kratce
// analizy jest oddzielona od płata. Po filtracji zostaje sam skin kostki.
import { strict as assert } from "node:assert";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });
const file = `${import.meta.dir}/../public/models/proc/cube.glb`;
const cube = parseModel(file, await Bun.file(file).arrayBuffer());
const sw = await createEngine();
const positions = new Float32Array(cube.positions.length + 12);
positions.set(cube.positions.map(x => x / 2));
positions.set([-0.3, -0.002, 0.65, 0.3, -0.002, 0.65, 0.3, 0.002, 0.65, -0.3, 0.002, 0.65], cube.positions.length);
const k = cube.positions.length / 3;
const indices = new Uint32Array(cube.indices.length + 6);
indices.set(cube.indices);
indices.set([k, k + 1, k + 2, k, k + 2, k + 3], cube.indices.length);
sw.loadTarget({ positions, indices });
sw.setMud("views");
sw.setPull(null);
sw.setAdaptive(false);
sw.setSimplify(false);
sw.setCollapse(false);
sw.setRepair(0);

async function check(res: number, mud: number, percent: number, filterPass: boolean) {
  sw.setMinFeature(percent);
  const stages: string[] = [];
  const stats = await sw.buildFoil(res, label => stages.push(label), mud);
  assert.equal(stages.includes("filtering small features"), filterPass);
  const foil = await sw.readFoil();
  let top = -Infinity;
  for (let i = 2; i < foil.positions.length; i += 3) top = Math.max(top, foil.positions[i]!);
  if (percent === 0) assert.ok(top > 0.6);
  else assert.ok(Math.abs(top - 0.5 - stats.skin) < 1e-5, JSON.stringify({ res, mud, percent, top }));
}

await check(32, 32, 0, false);
await check(32, 32, 5, true);
await check(32, 96, 5, false);
await check(64, 96, 5, false);
await check(32, 32, 0.5, true);
await check(32, 32, 0, false);
sw.loadTarget({ positions, indices });
await check(32, 32, 0.5, true);
process.exit(0);
