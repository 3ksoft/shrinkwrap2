// Nitka szerokości 0.5 h w kuli o promieniu 4 h ma pole ≤ 4 h²,
// pełny płat w środku π·16 h². Próg 0.45·π·16 h² leży między nimi.
import { strict as assert } from "node:assert";
import { buildMud, median, p, r, run, SAMPLES, type Mesh, type Timing } from "./common";
import { CELL_GROUP } from "../src/layout";

const res = 64;
const h = 1 / res;
const cells = res / CELL_GROUP;
const timing: Timing = new Map();

function strip(width: number, divisions: number): Mesh {
  const mesh: Mesh = { verts: [], tris: [] };
  for (let i = 0; i <= divisions; i++) {
    const x = (i / divisions - 0.5) * 40 * h;
    for (const sign of [-1, 1]) mesh.verts.push([x, sign * width * h / 2, 0]);
    if (i === 0) continue;
    const a = 2 * (i - 1);
    mesh.tris.push([a, a + 2, a + 1], [a + 1, a + 2, a + 3]);
  }
  return mesh;
}

async function volume(mesh: Mesh, minFeature: number) {
  const samples: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    await buildMud(timing, mesh, res, 1e-9, { minFeature, grid: { h, origin: -0.5 } });
    await run(timing, [
      ["measureMud", (pass) => pass.run(p.measureMud, { workgroups: [cells, cells, cells] })],
      ["finalizeMud", (pass) => pass.run(p.finalizeMud, { workgroups: [1, 1, 1] })],
    ]);
    const stats = await r.mudStats.readback({ dropIfBusy: false }) as { volume: number };
    samples.push(stats.volume);
  }
  return median(samples);
}

for (const n of [1, 40]) {
  const thread = strip(0.5, n);
  const sheet = strip(20, n);
  assert.ok(await volume(thread, 0) > 0);
  assert.equal(await volume(thread, 4), 0);
  const full = await volume(sheet, 0);
  assert.ok(full > 0);
  assert.equal(await volume(sheet, 4), full);
  assert.ok(await volume(thread, 0) > 0);
}
// W promieniu 8 h widać już płat, ale odrzucenie nitki z 3 h musi pozostać.
const panel = strip(20, 1);
const strand = strip(0.5, 40);
const both: Mesh = {
  verts: [...panel.verts, ...strand.verts.map(([x, y]): [number, number, number] => [x, y, 4 * h])],
  tris: [...panel.tris, ...strand.tris.map(([a, b, c]): [number, number, number] =>
    [a + panel.verts.length, b + panel.verts.length, c + panel.verts.length])],
};
assert.ok(await volume(both, 0) > await volume(panel, 0));
for (const radius of [3, 8]) assert.equal(await volume(both, radius), await volume(panel, radius));
console.log("OK: filtr usuwa nitkę także przy płacie, zachowuje płat i daje się wyłączyć");
process.exit(0);
