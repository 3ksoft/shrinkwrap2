// Środek płaskiej ściany ma zerowy laplasjan. Przy zapasie 4 h zostaje
// wyłącznie ssanie, a przy celu i na ścianie naprawy ruch ma zniknąć.
import { strict as assert } from "node:assert";
import { buildMud, cube, device, median, p, r, run, uploadFoil, wrapStartPasses, type Mesh, type Timing } from "./common";
import { LIMITS, wideWorkgroups } from "../src/layout";

const timing: Timing = new Map();
const h = 1 / 32;
const vertices = { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) };
await buildMud(timing, cube(1, 8), 64, 1e-9, { grid: { h, origin: -1 } });

async function step(gap: number, repair: boolean) {
  const top = 0.5 + gap * h;
  const box = cube(2 * top, 8);
  // Wspólne krawędzie na styku ścian.
  const mesh: Mesh = { verts: [], tris: [] };
  const ids = new Map<string, number>();
  const index = box.verts.map((v) => {
    const key = v.join(",");
    if (!ids.has(key)) ids.set(key, mesh.verts.push(v) - 1);
    return ids.get(key)!;
  });
  mesh.tris = box.tris.map(([a, b, c]) => [index[a]!, index[b]!, index[c]!]);
  const center = ids.get([0, 0, top].join(","))!;
  await uploadFoil(timing, mesh);
  if (repair) {
    const cell = ((32 + top / h) * 64 + 32) * 64 + 32;
    device.queue.writeBuffer(r.skin.gpu, 4 * cell, new Float32Array([2 * h]));
  }
  await run(timing, [
    ...wrapStartPasses(),
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["mapGoal", (pass) => pass.run(p.mapGoal, vertices)],
    ["foilNormals", (pass) => pass.run(p.foilNormals, vertices)],
    ["membraneGoal", (pass) => pass.run(p.membraneGoal, vertices)],
    ["membraneLimit", (pass) => pass.run(p.membraneLimit, vertices)],
    ["mapStep", (pass) => pass.run(p.mapStep, vertices)],
    ["commitRelax", (pass) => pass.run(p.commitRelax, vertices)],
  ]);
  const verts = await r.verts.readback({ dropIfBusy: false, count: mesh.verts.length }) as { pos: number[] }[];
  return (top - verts[center]!.pos[2]!) / h;
}

for (const [gap, repair, expected] of [[4, false, 0.01], [0.5, false, 0], [4, true, 0]] as const) {
  const moved = median([await step(gap, repair), await step(gap, repair), await step(gap, repair)]);
  console.log({ gap, repair, moved });
  assert.ok(Math.abs(moved - expected) < 1e-5);
}
process.exit(0);
