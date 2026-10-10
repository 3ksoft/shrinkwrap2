#!/usr/bin/env bun
/**
 * Topologia każdego modelu z katalogu (public/models.json): składowe, ile z nich
 * zamkniętych, brzegi, krawędzie nierozmaitościowe i niespójnie zorientowane.
 * `bun scripts/measure-models.ts [filtr]` mierzy tylko modele, których nazwa zawiera filtr.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseModel } from "../src/mesh";
import { meshStats } from "../src/meshStats";

type Entry = { set: string; name: string; format: string; url: string };

const publicDir = resolve(import.meta.dir, "../public");
const filter = process.argv[2] ?? "";
const entries = (JSON.parse(readFileSync(resolve(publicDir, "models.json"), "utf8")) as Entry[]).filter((e) =>
  `${e.set}/${e.name}.${e.format}`.includes(filter),
);

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
console.log(
  "model                              tris  verts→spaw  skł  zamk  otw  nierozm  niespój  genus  największa  brzeg  dup/degen",
);
let closedModels = 0;
let singleClosed = 0;
for (const entry of entries) {
  const file = readFileSync(resolve(publicDir, `.${entry.url}`));
  const mesh = parseModel(entry.url, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  const s = meshStats(mesh.positions, mesh.indices);
  const closed = s.components.filter((c) => c.closed);
  const nonManifold = s.components.reduce((sum, c) => sum + c.nonManifoldEdges, 0);
  const misoriented = s.components.reduce((sum, c) => sum + c.misorientedEdges, 0);
  const boundary = s.components.reduce((sum, c) => sum + c.boundaryEdges, 0);
  const totalArea = s.components.reduce((sum, c) => sum + c.area, 0);
  const largest = s.components[0]!;
  if (closed.length === s.components.length) closedModels++;
  if (s.components.length === 1 && largest.closed) singleClosed++;
  console.log(
    `${`${entry.set}/${entry.name}.${entry.format}`.slice(0, 32).padEnd(32)} ${String(s.tris).padStart(7)} ` +
      `${`${s.rawVerts}→${s.weldedVerts}`.padStart(13)} ${String(s.components.length).padStart(4)} ` +
      `${String(closed.length).padStart(5)} ${String(s.components.length - closed.length).padStart(4)} ` +
      `${String(nonManifold).padStart(8)} ${String(misoriented).padStart(8)} ` +
      `${String(largest.genus ?? "-").padStart(6)} ${pct(largest.area / totalArea).padStart(11)} ` +
      `${String(boundary).padStart(6)} ${`${s.duplicateTris}/${s.degenerateTris}`.padStart(10)}`,
  );
}
console.log(
  `\n${entries.length} modeli: wszystkie składowe zamknięte w ${closedModels}, jedna zamknięta składowa w ${singleClosed}`,
);
