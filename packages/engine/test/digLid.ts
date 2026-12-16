// Przy dig 64 promień osiowy przechodzi przez całe wnętrze kostki 32³.
// Pokrywka ma zatrzymać go tylko wtedy, gdy wchodzi od strony odciętej.
import { strict as assert } from "node:assert";
import { buildMud, cube, p, r, run, type Vec3 } from "./common";
import { CELL_GROUP } from "../src/layout";

const res = 32;
const box = cube(1, 16);
const cells = Math.ceil(res / CELL_GROUP);
for (const [axis, sign] of [[1, -1], [0, 1], [2, -1]] as const) {
  const normal: Vec3 = [0, 0, 0];
  normal[axis] = sign;
  for (const [opening, lid, dig, air] of [
    [axis, false, 64, true],
    [axis, true, 64, false],
    [(axis + 1) % 3, true, 64, true],
    [(axis + 1) % 3, true, 0, false],
  ] as const) {
    const tris = box.tris.filter((t) => !t.every((v) => box.verts[v]![opening] === sign * 0.5));
    await buildMud(new Map(), { verts: box.verts, tris }, res, 1e-9, {
      mud: "views", carveDepth: dig, cut: { normal, offset: 0.25, lid },
    });
    await run(new Map(), [
      ["measureMud", (pass) => pass.run(p.measureMud, { workgroups: [cells, cells, cells] })],
      ["finalizeMud", (pass) => pass.run(p.finalizeMud, { workgroups: [1, 1, 1] })],
    ]);
    const { volume } = await r.mudStats.readback({ dropIfBusy: false }) as { volume: number };
    // Po odcięciu ćwiartki pełna kostka ma V ≥ 0.75, a skorupa zajmuje mniej niż połowę.
    assert.ok(air ? volume < 0.375 : volume >= 0.75, JSON.stringify({ normal, opening, lid, dig, volume }));
  }
}
console.log("OK: pokrywka blokuje kopanie od strony cięcia i zachowuje wejście boczne");
process.exit(0);
