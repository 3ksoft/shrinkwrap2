// Loader GLB celu: pozycje i indeksy scalone ze wszystkich prymitywów, do tego UV
// i bajty tekstury base color pierwszego materiału, który ją ma (dekoduje przeglądarka).
// Transformacje węzłów są stosowane, bo część eksportów niesie obrót Y-up/Z-up
// w węźle zamiast w wierzchołkach. Wynik jest znormalizowany jednolicie do [-1, 1]³.
import { normalizeToUnitCube, type TargetMesh } from "./mesh";

type Accessor = {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: "SCALAR" | "VEC2" | "VEC3" | "VEC4";
};
type BufferView = { byteOffset?: number; byteLength: number; byteStride?: number };

const COMPONENT_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export function parseGlb(file: ArrayBuffer): TargetMesh {
  const view = new DataView(file);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) {
    throw new Error("expected GLB 2.0");
  }
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error("GLB without a JSON chunk");
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonLength)));
  const binHeader = (20 + jsonLength + 3) & ~3;
  if (view.getUint32(binHeader + 4, true) !== 0x004e4942) throw new Error("GLB without a BIN chunk");
  const bin = binHeader + 8;

  const positions: number[] = [];
  const indices: number[] = [];
  // UV zostają tylko wtedy, gdy ma je każdy prymityw: inaczej indeksy by się rozjechały.
  let uvs: number[] | null = [];
  let texture: TargetMesh["texture"];
  for (const { mesh, matrix } of walkNodes(gltf)) {
    for (const primitive of gltf.meshes?.[mesh]?.primitives ?? []) {
      if (primitive.mode !== undefined && primitive.mode !== 4) continue;
      const posAcc = gltf.accessors?.[primitive.attributes?.POSITION] as Accessor | undefined;
      if (!posAcc) continue;
      const base = positions.length / 3;
      const pos = readAccessor(file, bin, gltf.bufferViews, posAcc);
      for (let i = 0; i < posAcc.count; i++) {
        const x = pos[i * 3]!;
        const y = pos[i * 3 + 1]!;
        const z = pos[i * 3 + 2]!;
        positions.push(
          matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!,
          matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!,
          matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!,
        );
      }
      const uvAcc = gltf.accessors?.[primitive.attributes?.TEXCOORD_0] as Accessor | undefined;
      if (uvs && uvAcc?.componentType === 5126 && uvAcc.count === posAcc.count) {
        const uv = readAccessor(file, bin, gltf.bufferViews, uvAcc);
        for (let i = 0; i < uv.length; i++) uvs.push(uv[i]!);
      } else {
        uvs = null;
      }
      texture ??= readBaseColor(file, bin, gltf, primitive.material);
      if (primitive.indices !== undefined) {
        const idxAcc = gltf.accessors[primitive.indices] as Accessor;
        const idx = readAccessor(file, bin, gltf.bufferViews, idxAcc);
        for (let i = 0; i < idxAcc.count; i++) indices.push(base + idx[i]!);
      } else {
        for (let i = 0; i < posAcc.count; i++) indices.push(base + i);
      }
    }
  }
  if (positions.length === 0) throw new Error("GLB without triangle geometry");
  return {
    positions: normalizeToUnitCube(new Float32Array(positions)),
    indices: new Uint32Array(indices),
    ...(uvs && texture ? { uvs: new Float32Array(uvs), texture } : {}),
  };
}

/** Bajty obrazu base color. TRELLIS zapisuje go przez EXT_texture_webp, bez `source`. */
function readBaseColor(file: ArrayBuffer, bin: number, gltf: any, material: number | undefined): TargetMesh["texture"] {
  const info = material !== undefined ? gltf.materials?.[material]?.pbrMetallicRoughness?.baseColorTexture : undefined;
  const texture = info?.index !== undefined ? gltf.textures?.[info.index] : undefined;
  const imageIndex = texture?.extensions?.EXT_texture_webp?.source ?? texture?.source;
  const image = imageIndex !== undefined ? gltf.images?.[imageIndex] : undefined;
  if (image?.bufferView === undefined) return undefined;
  const view = gltf.bufferViews[image.bufferView] as BufferView;
  const start = bin + (view.byteOffset ?? 0);
  return { bytes: new Uint8Array(file.slice(start, start + view.byteLength)), mimeType: image.mimeType ?? "image/webp" };
}

function* walkNodes(gltf: any): Generator<{ mesh: number; matrix: Float32Array }> {
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  const roots: number[] = scene?.nodes ?? gltf.nodes?.map((_: unknown, i: number) => i) ?? [];
  const stack: { node: number; parent: Float32Array }[] = roots.map((node) => ({ node, parent: identity() }));
  while (stack.length) {
    const { node, parent } = stack.pop()!;
    const def = gltf.nodes?.[node];
    if (!def) continue;
    const world = multiply(parent, localMatrix(def));
    if (def.mesh !== undefined) yield { mesh: def.mesh, matrix: world };
    for (const child of def.children ?? []) stack.push({ node: child, parent: world });
  }
  if (!gltf.nodes?.length) {
    for (let m = 0; m < (gltf.meshes?.length ?? 0); m++) yield { mesh: m, matrix: identity() };
  }
}

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function localMatrix(node: any): Float32Array {
  if (node.matrix) return new Float32Array(node.matrix);
  const m = identity();
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const x2 = qx + qx;
  const y2 = qy + qy;
  const z2 = qz + qz;
  const xx = qx * x2;
  const xy = qx * y2;
  const xz = qx * z2;
  const yy = qy * y2;
  const yz = qy * z2;
  const zz = qz * z2;
  const wx = qw * x2;
  const wy = qw * y2;
  const wz = qw * z2;
  m[0] = (1 - (yy + zz)) * sx;
  m[1] = (xy + wz) * sx;
  m[2] = (xz - wy) * sx;
  m[4] = (xy - wz) * sy;
  m[5] = (1 - (xx + zz)) * sy;
  m[6] = (yz + wx) * sy;
  m[8] = (xz + wy) * sz;
  m[9] = (yz - wx) * sz;
  m[10] = (1 - (xx + yy)) * sz;
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  return m;
}

/** Column-major, jak w gltf i WGSL. */
function multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

function readAccessor(
  file: ArrayBuffer,
  bin: number,
  bufferViews: BufferView[],
  accessor: Accessor,
): Float32Array | Uint32Array {
  const components = TYPE_COMPONENTS[accessor.type]!;
  const compSize = COMPONENT_SIZE[accessor.componentType]!;
  const isFloat = accessor.componentType === 5126;
  const out = isFloat ? new Float32Array(accessor.count * components) : new Uint32Array(accessor.count * components);
  if (accessor.bufferView === undefined) return out;
  const source = bufferViews[accessor.bufferView]!;
  const offset = bin + (source.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = source.byteStride ?? components * compSize;
  const data = new DataView(file);
  for (let i = 0; i < accessor.count; i++) {
    for (let c = 0; c < components; c++) {
      const at = offset + i * stride + c * compSize;
      out[i * components + c] = isFloat
        ? data.getFloat32(at, true)
        : compSize === 4
          ? data.getUint32(at, true)
          : compSize === 2
            ? data.getUint16(at, true)
            : data.getUint8(at);
    }
  }
  return out;
}
