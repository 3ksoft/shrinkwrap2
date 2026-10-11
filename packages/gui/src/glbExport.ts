// GLB 2.0 folii z teksturą: jedna siatka, jeden materiał z osadzonym PNG base color. Z
// `shrinkrwap/packages/app/src/geometry/glbExport.ts` okrojone do pozycji, normalnych, UV i koloru.
import type { AtlasMesh } from "./atlas";

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const align4 = (n: number) => (n + 3) & ~3;

export function encodeGlb(mesh: AtlasMesh, png: Uint8Array, name: string): Uint8Array {
  const parts: Uint8Array[] = [];
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = [];
  let length = 0;
  const add = (data: ArrayBufferView, target?: number) => {
    length = align4(length);
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, ...(target === undefined ? {} : { target }) });
    parts.push(bytes);
    length += bytes.byteLength;
    return bufferViews.length - 1;
  };
  const views = {
    positions: add(mesh.positions, 34962),
    normals: add(mesh.normals, 34962),
    uvs: add(mesh.uvs, 34962),
    indices: add(mesh.indices, 34963),
    image: add(png),
  };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, mesh.positions[i + k]!);
      max[k] = Math.max(max[k]!, mesh.positions[i + k]!);
    }
  }
  const count = mesh.positions.length / 3;
  const gltf = {
    asset: { version: "2.0", generator: "shrinkwrap" },
    scene: 0,
    scenes: [{ name: "Scene", nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0, mode: 4 }] }],
    materials: [{ name: `${name}-baked`, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 } }],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: views.image, mimeType: "image/png", name: `${name}-baseColor` }],
    accessors: [
      { bufferView: views.positions, componentType: 5126, count, type: "VEC3", min, max },
      { bufferView: views.normals, componentType: 5126, count, type: "VEC3" },
      { bufferView: views.uvs, componentType: 5126, count, type: "VEC2" },
      { bufferView: views.indices, componentType: 5125, count: mesh.indices.length, type: "SCALAR" },
    ],
    bufferViews,
    buffers: [{ byteLength: align4(length) }],
  };
  const text = new TextEncoder().encode(JSON.stringify(gltf));
  const json = new Uint8Array(align4(text.length)).fill(0x20);
  json.set(text);
  const bin = new Uint8Array(align4(length));
  let offset = 0;
  for (const [i, part] of parts.entries()) {
    offset = bufferViews[i]!.byteOffset;
    bin.set(part, offset);
  }
  const total = 12 + 8 + json.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, json.length, true);
  view.setUint32(16, JSON_CHUNK, true);
  out.set(json, 20);
  view.setUint32(20 + json.length, bin.length, true);
  view.setUint32(24 + json.length, BIN_CHUNK, true);
  out.set(bin, 28 + json.length);
  return out;
}
