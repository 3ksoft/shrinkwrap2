// Płaski wachlarz nad górną ścianą kostki. Początkowo cztery promienie
// długości h. Zmieniamy wyłącznie prawy, więc korekta w środku ma znane x.
import { strict as assert } from "node:assert";
import { buildMud, cube, device, median, p, r, run, SAMPLES, uploadFoil, type Timing } from "./common";
import { LIMITS, wideWorkgroups } from "../src/layout";

const h = 1 / 32;
const z = 0.5 + 0.25 * h;
const timing: Timing = new Map();
const vertices = { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) };
const edges = { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) };
await buildMud(timing, cube(1, 16), 64, 1e-9, { grid: { h, origin: -1 }, pullOffset: 0.02 });
await uploadFoil(timing, {
  verts: [[0, 0, z], [h, 0, z], [0, h, z], [-h, 0, z], [0, -h, z], [0, 0, z - h]],
  tris: [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]],
});
await run(timing, [
  ["restEdges", (pass) => pass.run(p.restEdges, edges)],
  ["clearFlips", (pass) => pass.run(p.clearFlips, edges)],
  ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
  ["wrapOffset", (pass) => pass.run(p.wrapOffset, vertices)],
]);
for (const [length, expected] of [[1, 0], [1.3, 0.075], [0.55, -0.075]] as const) {
  const xs: number[] = [];
  for (let k = 0; k < SAMPLES; k++) {
    device.queue.writeBuffer(r.verts.gpu, r.verts.compiledInfo.physicalStride, new Float32Array([length * h]));
    await run(timing, [
      ["mapGoal", (pass) => pass.run(p.mapGoal, vertices)],
      ["mapStrain", (pass) => pass.run(p.mapStrain, vertices)],
      ["mapStep", (pass) => pass.run(p.mapStep, vertices)],
    ]);
    const result = await r.verts.readback({ dropIfBusy: false, count: 6 }) as { iterPos: number[] }[];
    const pos = result[0]!.iterPos;
    xs.push(pos[0]! / h);
    assert.ok(Math.abs((pos[2]! - z) / h + 0.07) < 1e-5);
  }
  console.log({ length, correction: median(xs), expected });
  assert.ok(Math.abs(median(xs) - expected) < 1e-5);
}
process.exit(0);
