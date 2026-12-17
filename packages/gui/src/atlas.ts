// Atlas UV folii do eksportu z teksturą (xatlas-wasm), z `shrinkrwap/packages/app/src/geometry/uvAtlas.ts`: pierwszy
// przebieg tnie siatkę na wyspy, `mergeSmallCharts` dokleja drobne wyspy do sąsiadów, drugi (`addUvMesh`) tylko pakuje
// gotowe wyspy w jeden atlas. Działa na siatce odczytanej z GPU do eksportu (`readFoil`), jak OBJ. Trójkąt i atlasu to
// trójkąt i folii (xatlas zachowuje kolejność w obu przebiegach, zdegenerowanych nie odrzucamy): wypiekanie bierze po
// tym indeksie zgodę głębi trójkąta (`sheetTriAccept`).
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

/**
 * Wyspy mniejsze od tego dokleja `mergeSmallCharts`. Na foliach z issues/ jeden przebieg dawał 88–187 wysp, z czego
 * 35–50 % poniżej 10 trójkątów: każda dokłada szew i przy mipmapach łapie kolor sąsiadów.
 */
const MIN_CHART_FACES = 10;
/** Dopuszczalne rozciągnięcie doklejonego trójkąta: anizotropia i zmiana pola. */
const MAX_MERGE_STRETCH = 2;
const MERGE_ROUNDS = 3;

let modulePromise: Promise<XAtlasModule> | null = null;
const xatlasModule = () => (modulePromise ??= import("xatlas-wasm").then(({ default: create }) => create()));

/** Atlas folii o boku najwyżej `resolution` tekseli; normalne wierzchołków z siatki przed rozcięciem. `stage` dostaje nazwę etapu przed jego startem. */
export async function unwrapFoil(mesh: FoilMesh, resolution: number, stage: (label: string) => void = () => {}): Promise<AtlasMesh> {
  const normals = vertexNormals(mesh);
  const module = await xatlasModule();
  stage("charts");
  const charting = computeCharting(module, mesh);
  stage(`merging ${charting.trisOf.size} charts`);
  mergeSmallCharts(charting, mesh.positions);
  const { uvs: chartUvs, indices: chartIndices, source } = chartedUvMesh(charting);
  const atlas = module.createAtlas();
  try {
    stage(`packing ${charting.trisOf.size} charts`);
    const error = atlas.addUvMesh({ uvs: chartUvs, indices: chartIndices });
    if (error !== module.AddMeshError.Success) throw new Error(`xatlas: ${module.addMeshErrorString(error)}`);
    atlas.computeCharts();
    packDensest(atlas, resolution, uvMeshArea(chartUvs, chartIndices), stage);
    const out = atlas.getMesh(0);
    if (!(atlas.width > 0 && atlas.height > 0)) throw new Error("xatlas zwrócił pusty atlas");
    const n = out.vertexCount;
    const positions = new Float32Array(3 * n);
    const outNormals = new Float32Array(3 * n);
    const uvs = new Float32Array(2 * n);
    out.vertices.forEach((v, i) => {
      const s = source[v.xref]!;
      positions.set(mesh.positions.subarray(3 * s, 3 * s + 3), 3 * i);
      outNormals.set(normals.subarray(3 * s, 3 * s + 3), 3 * i);
      uvs[2 * i] = v.uv[0] / atlas.width;
      uvs[2 * i + 1] = v.uv[1] / atlas.height;
    });
    return { positions, normals: outNormals, uvs, indices: new Uint32Array(out.indices), width: atlas.width, height: atlas.height };
  } finally {
    atlas.destroy();
  }
}

/** `unwrapFoil` w osobnym wątku (`atlasWorker.ts`): strona zostaje responsywna, etapy przychodzą przez `stage`. */
export function unwrapFoilInWorker(mesh: FoilMesh, resolution: number, stage: (label: string) => void = () => {}): Promise<AtlasMesh> {
  const worker = new Worker(new URL("./atlasWorker.ts", import.meta.url), { type: "module" });
  return new Promise<AtlasMesh>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<{ stage: string } | { atlas: AtlasMesh } | { error: string }>) => {
      if ("stage" in data) return stage(data.stage);
      worker.terminate();
      if ("atlas" in data) resolve(data.atlas);
      else reject(new Error(data.error));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "UV atlas worker failed"));
    };
    worker.postMessage({ mesh, resolution });
  });
}

/** Wyspy pierwszego przebiegu: UV każdej wyspy w jednej skali \`texelsPerUnit\`. */
interface Charting {
  /** Wierzchołek folii na narożnik trójkąta. */
  corners: Uint32Array;
  chartOf: Int32Array;
  trisOf: Map<number, number[]>;
  /** Wyspa → wierzchołek folii → UV. Wyspa ma jedno UV na wierzchołek. */
  uvOf: Map<number, Map<number, [number, number]>>;
  texelsPerUnit: number;
}

function computeCharting(module: XAtlasModule, mesh: FoilMesh): Charting {
  const atlas = module.createAtlas();
  try {
    const error = atlas.addMesh({ positions: mesh.positions, indices: mesh.indices });
    if (error !== module.AddMeshError.Success) throw new Error(`xatlas: ${module.addMeshErrorString(error)}`);
    atlas.computeCharts({ fixWinding: true, maxIterations: 2 });
    // UV wysp są dopiero po pakowaniu. Bez limitu rozdzielczości xatlas nie skaluje wysp, więc mają jedną gęstość; bez
    // wyrównania do tekseli, bo drugi przebieg utrwaliłby odkształcenie.
    atlas.packCharts({ resolution: 0, texelsPerUnit: 2048 / Math.sqrt(Math.max(area(mesh), 1e-12)), padding: 0, bilinear: false, blockAlign: false, rotateCharts: false, rotateChartsToAxis: false });
    const out = atlas.getMesh(0);
    const triCount = out.indices.length / 3;
    const corners = new Uint32Array(out.indices.length);
    const chartOf = new Int32Array(triCount);
    const trisOf = new Map<number, number[]>();
    const uvOf = new Map<number, Map<number, [number, number]>>();
    for (let t = 0; t < triCount; t++) {
      const chart = out.vertices[out.indices[3 * t]!]!.chartIndex;
      chartOf[t] = chart;
      getOrInsert(trisOf, chart, () => []).push(t);
      const uvs = getOrInsert(uvOf, chart, () => new Map());
      for (let k = 0; k < 3; k++) {
        const vertex = out.vertices[out.indices[3 * t + k]!]!;
        corners[3 * t + k] = vertex.xref;
        uvs.set(vertex.xref, [vertex.uv[0], vertex.uv[1]]);
      }
    }
    return { corners, chartOf, trisOf, uvOf, texelsPerUnit: atlas.texelsPerUnit };
  } finally {
    atlas.destroy();
  }
}

/**
 * Dokleja wyspy poniżej MIN_CHART_FACES trójkątów do sąsiada, z którym dzielą najwięcej krawędzi. Trójkąty rozkłada się
 * po kolei przez wspólną krawędź w układzie UV sąsiada (podobieństwo, więc kształt zostaje); trzeci wierzchołek bierze
 * istniejące UV, jeśli sąsiad je ma. Doklejenie przepada, gdy któryś trójkąt się odwraca, rozciąga ponad
 * MAX_MERGE_STRETCH albo nachodzi na wyspę.
 */
function mergeSmallCharts(charting: Charting, positions: Float32Array): void {
  const { corners, chartOf, trisOf, uvOf, texelsPerUnit } = charting;
  const vertexCount = positions.length / 3;
  const edgeKey = (a: number, b: number) => (a < b ? a * vertexCount + b : b * vertexCount + a);
  const edgeTris = new Map<number, number[]>();
  for (let t = 0; t < chartOf.length; t++) {
    for (let k = 0; k < 3; k++) getOrInsert(edgeTris, edgeKey(corners[3 * t + k]!, corners[3 * t + ((k + 1) % 3)]!), () => []).push(t);
  }
  const triUv = (t: number, uvAt: (v: number) => [number, number] | undefined) => {
    const out: number[] = [];
    for (let k = 0; k < 3; k++) {
      const uv = uvAt(corners[3 * t + k]!);
      if (!uv) return null;
      out.push(uv[0], uv[1]);
    }
    return out;
  };
  const winding = new Map<number, number>();
  for (const [chart, tris] of trisOf) {
    const uvs = uvOf.get(chart)!;
    let sum = 0;
    for (const t of tris) sum += cross2(triUv(t, (v) => uvs.get(v))!);
    winding.set(chart, Math.sign(sum) || 1);
  }

  const attach = (src: number, dst: number) => {
    const dstUv = uvOf.get(dst)!;
    const added = new Map<number, [number, number]>();
    const uvAt = (v: number) => added.get(v) ?? dstUv.get(v);
    const sign = winding.get(dst)!;
    const pending = new Set(trisOf.get(src)!);
    const placed: number[] = [];
    const isPlaced = new Set<number>();
    while (pending.size > 0) {
      let progress = false;
      for (const t of pending) {
        for (let k = 0; k < 3; k++) {
          const [a, b, c] = [corners[3 * t + k]!, corners[3 * t + ((k + 1) % 3)]!, corners[3 * t + ((k + 2) % 3)]!];
          const hinge = edgeTris.get(edgeKey(a, b))!.some((u) => u !== t && (chartOf[u] === dst || isPlaced.has(u)));
          const [ua, ub] = [uvAt(a), uvAt(b)];
          if (!hinge || !ua || !ub) continue;
          if (!uvAt(c)) added.set(c, unfold(positions, a, b, c, ua, ub, sign));
          placed.push(t);
          isPlaced.add(t);
          pending.delete(t);
          progress = true;
          break;
        }
      }
      if (!progress) return null;
    }
    const placedUv = placed.map((t) => triUv(t, uvAt)!);
    for (let i = 0; i < placed.length; i++) {
      const uv = placedUv[i]!;
      const signed = cross2(uv);
      if (Math.sign(signed) !== sign || Math.abs(signed) < 1e-6) return null;
      const { anisotropy, areaScale } = stretch(positions, corners, placed[i]!, uv, texelsPerUnit);
      if (anisotropy > MAX_MERGE_STRETCH || areaScale > MAX_MERGE_STRETCH || areaScale < 1 / MAX_MERGE_STRETCH) return null;
    }
    const existing = trisOf.get(dst)!.map((t) => shrinkTriangle(triUv(t, uvAt)!));
    const fresh = placedUv.map(shrinkTriangle);
    for (let i = 0; i < fresh.length; i++) {
      for (const other of existing) if (trianglesOverlap(fresh[i]!, other)) return null;
      for (let j = i + 1; j < fresh.length; j++) if (trianglesOverlap(fresh[i]!, fresh[j]!)) return null;
    }
    return added;
  };

  for (let round = 0; round < MERGE_ROUNDS; round++) {
    let merged = 0;
    const bySize = [...trisOf.keys()].sort((a, b) => trisOf.get(a)!.length - trisOf.get(b)!.length);
    for (const src of bySize) {
      const tris = trisOf.get(src);
      if (!tris || tris.length >= MIN_CHART_FACES) continue;
      const shared = new Map<number, number>();
      for (const t of tris) {
        for (let k = 0; k < 3; k++) {
          for (const u of edgeTris.get(edgeKey(corners[3 * t + k]!, corners[3 * t + ((k + 1) % 3)]!))!) {
            const chart = chartOf[u]!;
            if (chart !== src) shared.set(chart, (shared.get(chart) ?? 0) + 1);
          }
        }
      }
      const candidates = [...shared].sort((a, b) => b[1] - a[1] || trisOf.get(b[0])!.length - trisOf.get(a[0])!.length);
      for (const [dst] of candidates) {
        const added = attach(src, dst);
        if (!added) continue;
        const dstUv = uvOf.get(dst)!;
        for (const [v, uv] of added) dstUv.set(v, uv);
        for (const t of tris) chartOf[t] = dst;
        trisOf.get(dst)!.push(...tris);
        trisOf.delete(src);
        uvOf.delete(src);
        merged++;
        break;
      }
    }
    if (!merged) break;
  }
}

/** Siatka UV po scaleniu: wierzchołek na parę (wierzchołek folii, wyspa), trójkąty w kolejności folii. */
function chartedUvMesh({ corners, chartOf, uvOf }: Charting) {
  const vertexOf = new Map<string, number>();
  const uvs: number[] = [];
  const source: number[] = [];
  const indices = new Uint32Array(corners.length);
  for (let corner = 0; corner < corners.length; corner++) {
    const v = corners[corner]!;
    const chart = chartOf[Math.floor(corner / 3)]!;
    const key = `${chart}:${v}`;
    let out = vertexOf.get(key);
    if (out === undefined) {
      out = source.length;
      vertexOf.set(key, out);
      const uv = uvOf.get(chart)!.get(v)!;
      uvs.push(uv[0], uv[1]);
      source.push(v);
    }
    indices[corner] = out;
  }
  return { uvs: Float32Array.from(uvs), indices, source: Uint32Array.from(source) };
}

/** UV wierzchołka \`c\` trójkąta (a, b, c) rozłożonego przez krawędź a–b, której UV już są; \`sign\` to skrętność wyspy. */
function unfold(positions: Float32Array, a: number, b: number, c: number, ua: [number, number], ub: [number, number], sign: number): [number, number] {
  const ab = [0, 1, 2].map((i) => positions[3 * b + i]! - positions[3 * a + i]!);
  const ac = [0, 1, 2].map((i) => positions[3 * c + i]! - positions[3 * a + i]!);
  const ab2 = ab[0]! * ab[0]! + ab[1]! * ab[1]! + ab[2]! * ab[2]!;
  const along = (ab[0]! * ac[0]! + ab[1]! * ac[1]! + ab[2]! * ac[2]!) / ab2;
  const across = Math.hypot(ab[1]! * ac[2]! - ab[2]! * ac[1]!, ab[2]! * ac[0]! - ab[0]! * ac[2]!, ab[0]! * ac[1]! - ab[1]! * ac[0]!) / ab2;
  const [ex, ey] = [ub[0] - ua[0], ub[1] - ua[1]];
  return [ua[0] + along * ex - sign * across * ey, ua[1] + along * ey + sign * across * ex];
}

/** Wartości osobliwe odwzorowania 3D → UV w jednostkach gęstości atlasu. */
function stretch(positions: Float32Array, corners: Uint32Array, t: number, uv: number[], texelsPerUnit: number) {
  const [a, b, c] = [corners[3 * t]!, corners[3 * t + 1]!, corners[3 * t + 2]!];
  const e1 = [0, 1, 2].map((i) => positions[3 * b + i]! - positions[3 * a + i]!);
  const e2 = [0, 1, 2].map((i) => positions[3 * c + i]! - positions[3 * a + i]!);
  const l1 = Math.hypot(e1[0]!, e1[1]!, e1[2]!);
  const q2x = (e1[0]! * e2[0]! + e1[1]! * e2[1]! + e1[2]! * e2[2]!) / l1;
  const q2y = Math.hypot(e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!) / l1;
  const [u1x, u1y, u2x, u2y] = [uv[2]! - uv[0]!, uv[3]! - uv[1]!, uv[4]! - uv[0]!, uv[5]! - uv[1]!];
  // J · [(l1, 0) (q2x, q2y)] = [u1 u2]
  const [j00, j10] = [u1x / l1, u1y / l1];
  const [j01, j11] = [(u2x - j00 * q2x) / q2y, (u2y - j10 * q2x) / q2y];
  const [e, f, g] = [j00 * j00 + j10 * j10, j00 * j01 + j10 * j11, j01 * j01 + j11 * j11];
  const disc = Math.sqrt(Math.max(0, ((e - g) / 2) ** 2 + f * f));
  const s1 = Math.sqrt((e + g) / 2 + disc) / texelsPerUnit;
  const s2 = Math.sqrt(Math.max(1e-30, (e + g) / 2 - disc)) / texelsPerUnit;
  return { anisotropy: s1 / s2, areaScale: s1 * s2 };
}

const cross2 = (t: number[]) => (t[2]! - t[0]!) * (t[5]! - t[1]!) - (t[3]! - t[1]!) * (t[4]! - t[0]!);

/** Trójkąt ściągnięty minimalnie do środka: sąsiedzi przez krawędź albo wierzchołek nie liczą się jako nakładka. */
function shrinkTriangle(t: number[]): number[] {
  const [cx, cy] = [(t[0]! + t[2]! + t[4]!) / 3, (t[1]! + t[3]! + t[5]!) / 3];
  const k = 1 - 1e-3;
  return [0, 1, 2].flatMap((i) => [cx + (t[2 * i]! - cx) * k, cy + (t[2 * i + 1]! - cy) * k]);
}

/** Test osi rozdzielającej dwóch trójkątów 2D. */
function trianglesOverlap(a: number[], b: number[]): boolean {
  for (const t of [a, b]) {
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      const [nx, ny] = [t[2 * i + 1]! - t[2 * j + 1]!, t[2 * j]! - t[2 * i]!];
      let [aMin, aMax, bMin, bMax] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let k = 0; k < 3; k++) {
        const pa = a[2 * k]! * nx + a[2 * k + 1]! * ny;
        const pb = b[2 * k]! * nx + b[2 * k + 1]! * ny;
        [aMin, aMax, bMin, bMax] = [Math.min(aMin, pa), Math.max(aMax, pa), Math.min(bMin, pb), Math.max(bMax, pb)];
      }
      if (aMax <= bMin || bMax <= aMin) return false;
    }
  }
  return true;
}

function getOrInsert<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, (value = create()));
  return value;
}

function uvMeshArea(uvs: Float32Array, indices: Uint32Array) {
  let sum = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [2 * indices[t]!, 2 * indices[t + 1]!, 2 * indices[t + 2]!];
    sum += Math.abs((uvs[b]! - uvs[a]!) * (uvs[c + 1]! - uvs[a + 1]!) - (uvs[b + 1]! - uvs[a + 1]!) * (uvs[c]! - uvs[a]!)) / 2;
  }
  return sum;
}

/**
 * Największe `texelsPerUnit`, przy którym wszystkie wyspy mieszczą się w jednym atlasie. Packer nie jest monotoniczny,
 * więc bisekcja kończy na ostatniej wartości, która faktycznie się zmieściła.
 */
function packDensest(atlas: XAtlas, resolution: number, chartArea: number, stage: (label: string) => void) {
  let packs = 0;
  const fits = (texelsPerUnit: number) => {
    stage(`packing, try ${++packs}`);
    atlas.packCharts({ resolution, texelsPerUnit, padding: 2, bilinear: true, blockAlign: false, rotateCharts: true, rotateChartsToAxis: true });
    return atlas.atlasCount <= 1;
  };
  let high = resolution / Math.sqrt(Math.max(chartArea, 1e-12));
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
