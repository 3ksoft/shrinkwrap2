// Środek płaskiej ściany ma zerowy laplasjan. Przy zapasie 4 h zostaje
// wyłącznie ssanie, a przy celu i na ścianie naprawy ruch ma zniknąć.
import { strict as assert } from "node:assert";
import { buildMud, cube, device, median, p, r, run, uploadFoil, wrapStartPasses, type Mesh, type Timing } from "./common";
import { LIMITS, wideWorkgroups } from "../src/layout";

const timing: Timing = new Map();
const h = 1 / 32;
const vertices = { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) };
await buildMud(timing, cube(1, 8), 64, 1e-9, { grid: { h, origin: -1 } });

async function membraneStep() {
  await run(timing, [
    ...wrapStartPasses(),
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["farGoal", (pass) => pass.run(p.farGoal, vertices)],
    ["mapGoal", (pass) => pass.run(p.mapGoal, vertices)],
    ["foilNormals", (pass) => pass.run(p.foilNormals, vertices)],
    ["membraneGoal", (pass) => pass.run(p.membraneGoal, vertices)],
    ["membraneLimit", (pass) => pass.run(p.membraneLimit, vertices)],
    ["mapStep", (pass) => pass.run(p.mapStep, vertices)],
    ["commitRelax", (pass) => pass.run(p.commitRelax, vertices)],
  ]);
}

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
  await membraneStep();
  const verts = await r.verts.readback({ dropIfBusy: false, count: mesh.verts.length }) as { pos: number[] }[];
  return (top - verts[center]!.pos[2]!) / h;
}

for (const [gap, repair, expected] of [[4, false, 0.01], [0.5, false, 0], [4, true, 0]] as const) {
  const moved = median([await step(gap, repair), await step(gap, repair), await step(gap, repair)]);
  console.log({ gap, repair, moved });
  assert.ok(Math.abs(moved - expected) < 1e-5);
}
// W środku szczeliny między płatami z = ±0.76 h wszystkie osiem próbek
// ma d = 0.26 h, więc d − √3 h/2 < 0. Kubełek wyklucza cel do 0.75 h.
// Czterej sąsiedzi są o 0.4 h niżej, więc laplasjan daje 0.35 · 0.4 h.
const planes: Mesh = { verts: [], tris: [] };
for (const sign of [-1, 1]) {
  const z = sign * 0.76 * h;
  const k = planes.verts.length;
  planes.verts.push([-0.25, -0.25, z], [0.25, -0.25, z], [0.25, 0.25, z], [-0.25, 0.25, z]);
  planes.tris.push([k, k + 1, k + 2], [k, k + 2, k + 3]);
}
await buildMud(timing, planes, 64, 1e-9, { grid: { h, origin: -1 }, pullOffset: 0.25, noHold: true });
async function between(z: number) {
  const rim = z - 0.4 * h;
  await uploadFoil(timing, {
    verts: [[0, 0, z], [h, 0, rim], [0, h, rim], [-h, 0, rim], [0, -h, rim], [0, 0, rim - h]],
    tris: [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]],
  });
  await membraneStep();
  const verts = await r.verts.readback({ dropIfBusy: false, count: 6 }) as { pos: number[] }[];
  return (z - verts[0]!.pos[2]!) / h;
}
// W środku smoothstep(0, 1, 0.75 − 0.25) = 0.5. Bliżej górnego
// płata steruje mapGoal: z = 0.41 h daje krok 0.1 h ku górze.
for (const [z, expected] of [[0, 0.07], [0.41 * h, -0.1]] as const) {
  const moved = median([await between(z), await between(z), await between(z)]);
  console.log({ z, moved, expected });
  assert.ok(Math.abs(moved - expected) < 1e-5);
}
process.exit(0);
