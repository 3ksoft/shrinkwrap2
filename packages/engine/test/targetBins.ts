// Najbliższa ściana, krawędź i narożnik są w innych kubełkach niż próbka.
import { strict as assert } from "node:assert";
import { buildMud, cube, p, r, run, uploadFoil, type Mesh, type Timing } from "./common";
import { LIMITS, wideWorkgroups } from "../src/layout";

const timing: Timing = new Map();
const h = 1 / 32;
const f32 = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;
// Ściany kostki leżą 0.125 h od granic kubełków po obu stronach zera.
await buildMud(timing, cube(1 - 0.25 * h, 8), 64, 1e-9, { grid: { h, origin: -1 } });
for (const axes of [1, 2, 3]) {
  for (const gap of [0.74, 0.76]) {
    const x = 0.5 + (gap / Math.sqrt(axes) - 0.125) * h;
    const verts: Mesh["verts"] = [];
    for (const a of [-x, x]) for (const b of axes >= 2 ? [-x, x] : [0]) for (const c of axes >= 3 ? [-x, x] : [0]) {
      verts.push([a, b, c]);
    }
    // Każdy punkt osobno, żeby pominięcie jednego sąsiada nie znikło w min/max.
    for (const pos of verts) {
      await uploadFoil(timing, { verts: [pos], tris: [] });
      await run(timing, [
        ["clearContact", (pass) => pass.run(p.clearContact, { items: 1 })],
        ["measureContact", (pass) => pass.run(p.measureContact, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
      ]);
      const stats = await r.contactStats.readback({ dropIfBusy: false }) as { minDist: number; binOverflow: number };
      assert.equal(stats.binOverflow, 0);
      const distance = f32(stats.minDist) / h;
      assert.ok(gap > 0.75 ? distance === Infinity : Math.abs(distance - gap) < 1e-5, JSON.stringify({ pos, gap, distance }));
    }
  }
}
process.exit(0);
