// Loader PLY celu: binary_little_endian, wierzchołki z x/y/z i opcjonalnym red/green/blue,
// ściany jako lista indeksów (wielokąty rozkładane w wachlarz trójkątów).
// TRELLIS zapisuje tak surową siatkę z kolorami wierzchołków, w układzie Z-up. Loader obraca ją do
// Y-up jak GLB (glTF): (x, y, z) → (x, z, −y), sprawdzone na parach GLB/PLY tego samego modelu.
import { normalizeToUnitCube, type TargetMesh } from "./mesh";

const SIZE: Record<string, number> = {
  char: 1, int8: 1, uchar: 1, uint8: 1,
  short: 2, int16: 2, ushort: 2, uint16: 2,
  int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4,
  double: 8, float64: 8,
};

type Reader = (view: DataView, at: number) => number;
const READ: Record<string, Reader> = {
  char: (v, o) => v.getInt8(o), int8: (v, o) => v.getInt8(o),
  uchar: (v, o) => v.getUint8(o), uint8: (v, o) => v.getUint8(o),
  short: (v, o) => v.getInt16(o, true), int16: (v, o) => v.getInt16(o, true),
  ushort: (v, o) => v.getUint16(o, true), uint16: (v, o) => v.getUint16(o, true),
  int: (v, o) => v.getInt32(o, true), int32: (v, o) => v.getInt32(o, true),
  uint: (v, o) => v.getUint32(o, true), uint32: (v, o) => v.getUint32(o, true),
  float: (v, o) => v.getFloat32(o, true), float32: (v, o) => v.getFloat32(o, true),
  double: (v, o) => v.getFloat64(o, true), float64: (v, o) => v.getFloat64(o, true),
};

type Property = { name: string; type: string; list?: { count: string; item: string } };
type Element = { name: string; count: number; properties: Property[] };

export function parsePly(file: ArrayBuffer): TargetMesh {
  const bytes = new Uint8Array(file);
  const marker = new TextEncoder().encode("end_header\n");
  let headerEnd = -1;
  for (let i = 0; i + marker.length <= Math.min(bytes.length, 1 << 16); i++) {
    if (marker.every((b, k) => bytes[i + k] === b)) {
      headerEnd = i + marker.length;
      break;
    }
  }
  if (headerEnd < 0) throw new Error("PLY without end_header");
  const lines = new TextDecoder().decode(bytes.subarray(0, headerEnd)).split("\n").map((l) => l.trim());
  if (lines[0] !== "ply") throw new Error("not a PLY file");
  if (!lines.includes("format binary_little_endian 1.0")) throw new Error("only binary_little_endian PLY is supported");

  const elements: Element[] = [];
  for (const line of lines) {
    const words = line.split(/\s+/);
    if (words[0] === "element") elements.push({ name: words[1]!, count: Number(words[2]), properties: [] });
    if (words[0] === "property") {
      const element = elements.at(-1);
      if (!element) throw new Error("PLY: property before element");
      if (words[1] === "list") element.properties.push({ name: words[4]!, type: "list", list: { count: words[2]!, item: words[3]! } });
      else element.properties.push({ name: words[2]!, type: words[1]! });
    }
  }

  const view = new DataView(file);
  let offset = headerEnd;
  let positions: Float32Array | null = null;
  let colors: Uint32Array | undefined;
  let indices: Uint32Array | null = null;

  for (const element of elements) {
    if (element.name === "vertex") {
      if (element.properties.some((p) => p.list)) throw new Error("PLY: list property in vertices");
      const at: Record<string, { offset: number; read: Reader }> = {};
      let stride = 0;
      for (const p of element.properties) {
        const read = READ[p.type];
        if (!read) throw new Error(`PLY: unknown type ${p.type}`);
        at[p.name] = { offset: stride, read };
        stride += SIZE[p.type]!;
      }
      const [x, y, z] = [at.x, at.y, at.z];
      if (!x || !y || !z) throw new Error("PLY: vertices without x/y/z");
      const [r, g, b] = [at.red, at.green, at.blue];
      positions = new Float32Array(element.count * 3);
      if (r && g && b) colors = new Uint32Array(element.count);
      for (let i = 0; i < element.count; i++, offset += stride) {
        positions[3 * i] = x.read(view, offset + x.offset);
        positions[3 * i + 1] = y.read(view, offset + y.offset);
        positions[3 * i + 2] = z.read(view, offset + z.offset);
        if (colors) {
          colors[i] =
            (r!.read(view, offset + r!.offset) |
              (g!.read(view, offset + g!.offset) << 8) |
              (b!.read(view, offset + b!.offset) << 16) |
              (255 << 24)) >>> 0;
        }
      }
    } else if (element.name === "face") {
      const list = element.properties.find((p) => p.name === "vertex_indices" || p.name === "vertex_index");
      if (!list?.list || element.properties.length !== 1) throw new Error("PLY: faces must have a single index list");
      const readCount = READ[list.list.count]!;
      const countSize = SIZE[list.list.count]!;
      const readItem = READ[list.list.item]!;
      const itemSize = SIZE[list.list.item]!;
      // Miejsce na same trójkąty; wielokąty powiększają bufor.
      let out = new Uint32Array(element.count * 3);
      let length = 0;
      const fan: number[] = [];
      for (let f = 0; f < element.count; f++) {
        const n = readCount(view, offset);
        offset += countSize;
        fan.length = 0;
        for (let k = 0; k < n; k++, offset += itemSize) fan.push(readItem(view, offset));
        if (length + 3 * Math.max(0, n - 2) > out.length) {
          const grown = new Uint32Array(Math.max(out.length * 2, length + 3 * n));
          grown.set(out);
          out = grown;
        }
        for (let k = 1; k + 1 < n; k++) {
          out[length++] = fan[0]!;
          out[length++] = fan[k]!;
          out[length++] = fan[k + 1]!;
        }
      }
      indices = out.subarray(0, length);
    } else {
      if (element.properties.some((p) => p.list)) throw new Error(`PLY: unsupported element with a list: ${element.name}`);
      offset += element.count * element.properties.reduce((sum, p) => sum + SIZE[p.type]!, 0);
    }
  }
  if (!positions || !indices || indices.length === 0) throw new Error("PLY without vertices or faces");
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1]!;
    positions[i + 1] = positions[i + 2]!;
    positions[i + 2] = -y;
  }
  return { positions: normalizeToUnitCube(positions), indices, ...(colors ? { colors } : {}) };
}
