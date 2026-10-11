// Atlas UV folii do eksportu z teksturą (xatlas-wasm), z `shrinkrwap/packages/app/src/geometry/uvAtlas.ts` okrojone do
// jednego przebiegu: cięcie na wyspy i gęste pakowanie w jeden atlas. Działa na siatce odczytanej z GPU do eksportu
// (`readFoil`), jak OBJ.
import type { XAtlas, XAtlasModule } from "xatlas-wasm";
import { vertexNormals, type FoilMesh } from "./obj";

/** Siatka eksportu: wierzchołki rozcięte na szwach atlasu, UV w [0, 1] z (0, 0) w lewym górnym rogu (glTF). */
export interface AtlasMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  width: number;
  height: number;
}

let modulePromise: Promise<XAtlasModule> | null = null;
const xatlasModule = () => (modulePromise ??= import("xatlas-wasm").then(({ default: create }) => create()));

/** Atlas folii o boku najwyżej `resolution` tekseli; normalne wierzchołków z siatki przed rozcięciem. */
export async function unwrapFoil(mesh: FoilMesh, resolution: number): Promise<AtlasMesh> {
  const normals = vertexNormals(mesh);
  const module = await xatlasModule();
  const atlas = module.createAtlas();
  try {
    const error = atlas.addMesh({ positions: mesh.positions, indices: mesh.indices });
    if (error !== module.AddMeshError.Success) throw new Error(`xatlas: ${module.addMeshErrorString(error)}`);
    atlas.computeCharts({ fixWinding: true });
    packDensest(atlas, resolution, area(mesh));
    const out = atlas.getMesh(0);
    if (!(atlas.width > 0 && atlas.height > 0)) throw new Error("xatlas zwrócił pusty atlas");
    const n = out.vertexCount;
    const positions = new Float32Array(3 * n);
    const outNormals = new Float32Array(3 * n);
    const uvs = new Float32Array(2 * n);
    out.vertices.forEach((v, i) => {
      positions.set(mesh.positions.subarray(3 * v.xref, 3 * v.xref + 3), 3 * i);
      outNormals.set(normals.subarray(3 * v.xref, 3 * v.xref + 3), 3 * i);
      uvs[2 * i] = v.uv[0] / atlas.width;
      uvs[2 * i + 1] = v.uv[1] / atlas.height;
    });
    return { positions, normals: outNormals, uvs, indices: new Uint32Array(out.indices), width: atlas.width, height: atlas.height };
  } finally {
    atlas.destroy();
  }
}

/**
 * Największe `texelsPerUnit`, przy którym wszystkie wyspy mieszczą się w jednym atlasie. Packer nie jest monotoniczny,
 * więc bisekcja kończy na ostatniej wartości, która faktycznie się zmieściła.
 */
function packDensest(atlas: XAtlas, resolution: number, meshArea: number) {
  const fits = (texelsPerUnit: number) => {
    atlas.packCharts({ resolution, texelsPerUnit, padding: 2, bilinear: true, blockAlign: false, rotateCharts: true, rotateChartsToAxis: true });
    return atlas.atlasCount <= 1;
  };
  let high = resolution / Math.sqrt(Math.max(meshArea, 1e-12));
  let low = high * 0.8;
  for (let attempt = 0; !fits(low); attempt++) {
    if (attempt >= 20) throw new Error(`xatlas utworzył ${atlas.atlasCount} atlasów, eksport obsługuje jeden`);
    high = low;
    low *= 0.9;
  }
  let fitted = low;
  for (let step = 0; step < 6; step++) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = fitted = mid;
    else high = mid;
  }
  if (!fits(fitted)) throw new Error("xatlas: atlas nie mieści się po bisekcji");
}

function area({ positions: p, indices: ix }: FoilMesh) {
  let sum = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [3 * ix[t]!, 3 * ix[t + 1]!, 3 * ix[t + 2]!];
    const u = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
    const w = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    sum += 0.5 * Math.hypot(u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!);
  }
  return sum;
}

/**
 * Dylatacja wysp atlasu (RGBA, alfa 255 na wyspie): PADDING rund, w których pusty teksel bierze średnią wypełnionych
 * sąsiadów (4). Filtrowanie i mipmapy na brzegu wyspy czytają wtedy kolor wyspy, nie tło.
 */
export function padAtlas(rgba: Uint8Array, width: number, height: number, rounds = 8): Uint8Array {
  let src = rgba.slice();
  for (let round = 0; round < rounds; round++) {
    const dst = src.slice();
    let grown = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const k = y * width + x;
        if (src[4 * k + 3]) continue;
        const sum = [0, 0, 0];
        let n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const [qx, qy] = [x + dx, y + dy];
          if (qx < 0 || qy < 0 || qx >= width || qy >= height) continue;
          const q = qy * width + qx;
          if (!src[4 * q + 3]) continue;
          for (let c = 0; c < 3; c++) sum[c]! += src[4 * q + c]!;
          n++;
        }
        if (!n) continue;
        dst.set([Math.round(sum[0]! / n), Math.round(sum[1]! / n), Math.round(sum[2]! / n), 255], 4 * k);
        grown++;
      }
    }
    src = dst;
    if (!grown) break;
  }
  return src;
}
