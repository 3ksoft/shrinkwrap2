#!/usr/bin/env bun
/**
 * Kształty z testów silnika (wynik analityczny) jako GLB do zestawu `proc` w GUI.
 * Wyniki idą do generated/shapes (poza repo); `link-models` dokłada je do zestawu `proc`.
 *
 *   bun scripts/gen-shapes.ts && bun scripts/link-models.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cube, icosphere, tube, twoSpheres, type Mesh } from "../../engine/test/shapes";

/** Minimalny glTF 2.0 binarny: jedna siatka, POSITION (f32) i indeksy (u32). */
function glb(mesh: Mesh): Uint8Array {
  const positions = new Float32Array(mesh.verts.flat());
  const indices = new Uint32Array(mesh.tris.flat());
  const min = [0, 1, 2].map((k) => Math.min(...mesh.verts.map((v) => v[k]!)));
  const max = [0, 1, 2].map((k) => Math.max(...mesh.verts.map((v) => v[k]!)));
  const bin = new Uint8Array(positions.byteLength + indices.byteLength);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(indices.buffer), positions.byteLength);
  const json = {
    asset: { version: "2.0", generator: "shrinkwrap2 gen-shapes" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: mesh.verts.length, type: "VEC3", min, max },
      { bufferView: 1, componentType: 5125, count: indices.length, type: "SCALAR" },
    ],
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonChunk = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  jsonChunk.set(text);
  const total = 12 + 8 + jsonChunk.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonChunk.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonChunk, 20);
  const binStart = 20 + jsonChunk.length;
  view.setUint32(binStart, bin.length, true);
  view.setUint32(binStart + 4, 0x004e4942, true);
  out.set(bin, binStart + 8);
  return out;
}

const shapes: Record<string, Mesh> = {
  sphere: icosphere(0.5, 5),
  cube: cube(1, 48),
  tube: tube(0.5, 0.25, 0.8),
  spheres2: twoSpheres(0.3, 0.05, [1, 1, 1]),
};

const out = resolve(import.meta.dir, "../generated/shapes");
mkdirSync(out, { recursive: true });
for (const [name, mesh] of Object.entries(shapes)) {
  const bytes = glb(mesh);
  writeFileSync(join(out, `${name}.glb`), bytes);
  console.log(`[shapes] ${name}.glb: ${mesh.verts.length} wierzchołków, ${mesh.tris.length} trójkątów, ${(bytes.length / 1e6).toFixed(1)} MB`);
}
