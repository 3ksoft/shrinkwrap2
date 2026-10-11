// Model celu po wczytaniu, niezależnie od formatu pliku.
import { parseGlb } from "./glb";
import { parsePly } from "./ply";

export interface TargetMesh {
  /** Pozycje znormalizowane do [-1, 1]³. */
  positions: Float32Array;
  indices: Uint32Array;
  /** Kolor wierzchołka jako rgba8 w u32 (PLY). */
  colors?: Uint32Array;
  /** UV na wierzchołek i zakodowany obraz base color (GLB); oba albo żadne. */
  uvs?: Float32Array;
  texture?: { bytes: Uint8Array; mimeType: string };
}

/** Jedna skala dla wszystkich osi: skalowanie per oś zniekształciłoby kąty. */
export function normalizeToUnitCube(positions: Float32Array): Float32Array {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3]!, positions[i]!);
    hi[i % 3] = Math.max(hi[i % 3]!, positions[i]!);
  }
  const half = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2 || 1;
  const center = [0, 1, 2].map((k) => (lo[k]! + hi[k]!) / 2);
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i++) out[i] = (positions[i]! - center[i % 3]!) / half;
  return out;
}

export function parseModel(name: string, file: ArrayBuffer): TargetMesh {
  if (/\.ply$/i.test(name)) return parsePly(file);
  if (/\.glb$/i.test(name)) return parseGlb(file);
  throw new Error(`${name}: only .glb and .ply are supported`);
}

export async function loadModel(url: string): Promise<TargetMesh> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status}: ${url}`);
  return parseModel(url, await response.arrayBuffer());
}
