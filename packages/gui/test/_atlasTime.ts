// Tymczasowe: czas atlasu UV (`unwrapFoil`) na folii Eleny mv4 z ustawieniami GUI (res 256, pull 0, edge off, strain,
// tol 0, face bias). Pierwsze uruchomienie buduje folię i zapisuje ją do pliku, kolejne czytają plik.
//   nix develop -c bun test/_atlasTime.ts <plik.bin>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { unwrapFoil } from "../src/atlas";
import type { FoilMesh } from "../src/obj";

const cache = process.argv[2]!;
let mesh: FoilMesh;
if (existsSync(cache)) {
  const bytes = readFileSync(cache);
  const [v, t] = new Uint32Array(bytes.buffer, bytes.byteOffset, 2) as unknown as [number, number];
  mesh = {
    positions: new Float32Array(bytes.buffer.slice(bytes.byteOffset + 8, bytes.byteOffset + 8 + 12 * v)),
    indices: new Uint32Array(bytes.buffer.slice(bytes.byteOffset + 8 + 12 * v, bytes.byteOffset + 8 + 12 * v + 12 * t)),
  };
} else {
  const { create, globals } = await import("webgpu");
  Object.assign(globalThis, globals);
  Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });
  const { createEngine } = await import("../src/engine");
  const { parseModel } = await import("../src/mesh");
  const sw = await createEngine();
  const r = 256;
  const pct = (p: number) => ((p / 100) * 2) / (2 / (r - 8));
  sw.setMud("views");
  sw.setNarrow(true);
  sw.setAdaptive(true);
  sw.setWrap(true);
  sw.setPullEdge(false);
  sw.setStrain(true);
  sw.setCrease(true);
  sw.setMap(true);
  sw.setMembrane(true);
  sw.setHold(false);
  sw.setRelax(true);
  sw.setCollapse(true);
  sw.setRepair(128);
  sw.setSimplify(true);
  sw.setFlip(true);
  sw.setFaceBias(1);
  sw.setPull(pct(0));
  sw.setAdaptTolerance(pct(Number(process.env["TOL"] ?? 0)));
  sw.setMinFeature(1);
  sw.setTunnel(0);
  sw.setCarveDepth(pct(25));
  sw.setSmooth(Math.round(pct(6)));
  sw.setVisibilityThreshold(0);
  sw.setCut(null);
  const file = resolve(import.meta.dir, "../../assets/out/elena-vex-kovar-kcd1i/elena-vex-kovar-kcd1i_mv4.ply");
  const b = readFileSync(file);
  sw.loadTarget(parseModel(file, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
  await sw.analyzeTarget();
  const stats = await sw.buildFoil(r);
  console.log(`folia: ${stats.vertCount} wierzchołków, ${stats.triCount} trójkątów`);
  mesh = await sw.readFoil();
  const head = new Uint32Array([mesh.positions.length / 3, mesh.indices.length / 3]);
  writeFileSync(cache, Buffer.concat([Buffer.from(head.buffer), Buffer.from(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength), Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength)]));
}
console.log(`atlas: ${mesh.positions.length / 3} wierzchołków, ${mesh.indices.length / 3} trójkątów`);
const started = performance.now();
let last = started;
let label = "start";
const atlas = await unwrapFoil(mesh, 2048, (next) => {
  const now = performance.now();
  console.log(`  ${label}: ${((now - last) / 1000).toFixed(2)} s`);
  [last, label] = [now, next];
});
console.log(`  ${label}: ${((performance.now() - last) / 1000).toFixed(2)} s`);
console.log(`unwrapFoil: ${((performance.now() - started) / 1000).toFixed(1)} s, ${atlas.width}×${atlas.height}, ${atlas.positions.length / 3} wierzchołków`);
process.exit(0);
