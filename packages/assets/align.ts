#!/usr/bin/env bun
/**
 * Wyrównanie obrazu rzutu do celu: obraz zgięty tak, żeby sylwetka postaci pokryła się z sylwetką modelu w rzucie
 * z `sheet.json` (ta sama rejestracja co GUI, `registerSheet`). Model Trellisa ma trochę inne proporcje niż obraz
 * (dłuższe palce, niższe podeszwy, obrys grubszy o 1–2 px na 1000), a jedna skala tego nie łapie.
 * 1. maski obrazu (alfa > 50 %) i celu (trójkąty modelu w rzucie) w siatce pracy WORK px na dłuższym boku,
 * 2. siatka trójkątów maski obrazu (`mesh2d.ts`, z salina) co SPACING px,
 * 3. odkształcenie (PBD Gauss–Seidel): wierzchołki brzegu ciągnięte do celu z dopasowania w obie strony (wierzchołek
 *    do najbliższego punktu brzegu celu i punkt brzegu celu do najbliższego wierzchołka brzegu; sama pierwsza strona
 *    nie wydłużała palców, bo czubek krótszego palca ma najbliższy brzeg celu z boku), krawędzie trzymają długość,
 *    trójkąty pole,
 * 4. wnętrze (bez `--silhouette`): szwy, mankiety i pasek leżą na modelu gdzie indziej niż na obrazie, a sylwetka tego
 *    nie widzi. Tekstura Trellisa powstała z tego obrazu, więc przepływ (`flow.py`, RAFT) obrazu wypieczonego z bieżącej
 *    siatki do tekstury celu w tym samym rzucie (`renderTexture`) mówi, gdzie co leży na modelu. FLOW_ROUNDS rund:
 *    przepływ uśredniony z odbiciem względem osi symetrii sylwetki celu i rozmyty (`regularizeFlow`), potem ten sam PBD
 *    z wierzchołkami wnętrza ciągniętymi do punktu z przepływu (tylko ważny), brzeg dalej do sylwetki,
 *    domyślnie razem z przepływem z głębi (`--flow=both`; `texture` albo `depth` samo jedno): głębia obrazu (Depth Pro)
 *    dopasowana płaszczyzną do głębi celu w rzucie, z obu sam szczegół (głębia minus rozmycie DEPTH_DETAIL), cieniowanie
 *    trzema światłami i ten sam `flow.py`; gdzie oba przepływy ważne, średnia (`combineFlows`); `--relief=base` zamiast
 *    szczegółu relief nad płaszczyzną bazową każdej głębi (`baseRelief`), `base-gray` ten relief w szarości bez cieniowania,

 * 5. wypiekanie: odkształcona siatka z UV z pozycji przed odkształceniem rysuje obraz i głębię od nowa →
 *    `<model>_aligned.png`, `<model>_aligned_depth.bin`; `sheet.json` wskazuje na nie, oryginały w `alignedFrom`,
 * 6. barwa (bez `--silhouette`, `tone.ts`): niskie częstotliwości OKLab wypieczonego obrazu z tekstury celu w rzucie,
 *    brzeg w barwie wnętrza.
 *
 *   bun align.ts out/patrolman/patrolman.sheet.json out/patrolman/patrolman.glb [--silhouette] [--flow=texture|depth|both] [--relief=detail|base|base-gray]
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseModel } from "../gui/src/mesh";
import { registerSheet, sheetPixel, type SheetSpec } from "../gui/src/sheet";
import { MAGICK } from "./alpha";
import { meshFromMask, type Mesh2d, type Vec2 } from "./mesh2d";
import { toneToTexture } from "./tone";

const WORK = 1024;
const SPACING = 6;
const ITERATIONS = 800;
const MATCH_EVERY = 10;
const PULL = 0.3;
const EDGE = 0.3;
const AREA = 0.3;
const REACH = 48;
const CELL = 8;
/** Drugi etap: przepływ obrazu do tekstury celu (`flow.py`) ciągnie wierzchołki wnętrza siatki. */
const FLOW_ITERATIONS = 400;
const FLOW_PULL = 0.3;
const FLOW_ROUNDS = 3;
/**
 * Rozmycie przepływu (px siatki pracy) i zasięg szukania osi symetrii (px), `regularizeFlow`. Sam przepływ wyginał proste
 * krawędzie (klamra paska) i rysy twarzy do rozmytej, krzywej tekstury Trellisa; z odbiciem i rozmyciem 6 px przepływ
 * resztkowy rośnie (agent_f mediana 1.2 → 2.0 px), bo obraz mniej goni błędy tekstury, a twarz i klamra trzymają kształt.
 */
const FLOW_SIGMA = 6;
const SYMMETRY_SEARCH = 30;
const FLOW_PROJECT = "~/Projects/laboratorium/ml-depth-pro";
/** Rozmycie głębi przed cieniowaniem w przepływie z głębi (px siatki pracy): Depth Pro ma prążki o okresie kilku pikseli. */
const DEPTH_SIGMA = 1.5;
/** Rozmycie odjęte od głębi przed cieniowaniem (px siatki pracy): przepływ z głębi ma się trzymać szczegółu, nie kształtu ciała. */
const DEPTH_DETAIL = 12;
/** Płaszczyzna bazowa reliefu (`baseRelief`): przedziały histogramu, rundy dopasowania i zasięg w MAD. */
const BASE_BINS = 256;
const BASE_ROUNDS = 3;
const BASE_MAD = 3;
/** Kwantyl dodatniego reliefu, którym wyrównuje się amplituda obrazu do celu, i biel szarości reliefu w jego krotności. */
const RELIEF_QUANTILE = 0.9;
const RELIEF_WHITE = 2;

/** Trójkąty pokrywające środki pikseli w masce `out` (`w`×`h`, wartość 1). */
export function rasterize(points: Vec2[], indices: ArrayLike<number>, w: number, h: number, out: Uint8Array) {
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [points[indices[t]!]!, points[indices[t + 1]!]!, points[indices[t + 2]!]!];
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(area) < 1e-12) continue;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), Math.min(w - 1, Math.ceil(Math.max(a.x, b.x, c.x)))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), Math.min(h - 1, Math.ceil(Math.max(a.y, b.y, c.y)))];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const wa = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area;
        const wb = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area;
        if (wa >= 0 && wb >= 0 && 1 - wa - wb >= 0) out[y * w + x] = 1;
      }
    }
  }
}

/** Pokrycie masek: udział pola celu poza maską i pola maski poza celem. */
export function coverage(mask: Uint8Array, target: Uint8Array) {
  let [both, onlyImage, onlyTarget] = [0, 0, 0];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] && target[i]) both++;
    else if (mask[i]) onlyImage++;
    else if (target[i]) onlyTarget++;
  }
  return { onlyTarget: onlyTarget / (both + onlyTarget), onlyImage: onlyImage / (both + onlyImage) };
}
export const formatCoverage = (c: ReturnType<typeof coverage>) => `sam cel ${(100 * c.onlyTarget).toFixed(1)} %, sam obraz ${(100 * c.onlyImage).toFixed(1)} %`;

/** Najbliższy punkt z `ids` w promieniu `reach` (kubełki CELL px); −1 bez punktu. */
function nearest(points: Vec2[], ids: number[]) {
  const cells = new Map<number, number[]>();
  for (const i of ids) {
    const k = Math.floor(points[i]!.y / CELL) * 4096 + Math.floor(points[i]!.x / CELL);
    let list = cells.get(k);
    if (!list) cells.set(k, (list = []));
    list.push(i);
  }
  return (p: Vec2, reach: number) => {
    let best = -1;
    let bestD = reach * reach;
    const r = Math.ceil(reach / CELL);
    const [cx, cy] = [Math.floor(p.x / CELL), Math.floor(p.y / CELL)];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        for (const i of cells.get((cy + dy) * 4096 + cx + dx) ?? []) {
          const d = (points[i]!.x - p.x) ** 2 + (points[i]!.y - p.y) ** 2;
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    }
    return best;
  };
}

/**
 * Siatka maski obrazu odkształcona do maski celu (obie `w`×`h`): pozycje przed (`rest`, UV wypiekania) i po (`x`),
 * liczba trójkątów odwróconych.
 */
/** Siatka obrazu: pozycje przed odkształceniem (`rest`) i po nim (`x`), w pikselach siatki pracy. */
export interface Aligned { indices: ArrayLike<number>; boundary: boolean[]; rest: Vec2[]; x: Vec2[]; flipped: number; pulled: number }

/**
 * Siatka maski obrazu odkształcona do celu. Z `refine` drugi etap: siatka z `start`, a wierzchołki wnętrza ciągnięte
 * dodatkowo do punktu z przepływu w ich pozycji (`flow`: float32 [3, h, w] z `flow.py`, tylko ważny).
 */
export function alignMesh(imageMask: Uint8Array, targetMask: Uint8Array, w: number, h: number, refine?: { start: Aligned; flow: Float32Array }): Aligned {
  // Brzeg celu: piksele maski z sąsiadem (4) spoza niej, punkt na granicy z nim (środek piksela przesunięty o pół
  // piksela ku sąsiadom spoza maski; ze środka siatka zostawała o piksel w środku).
  const targetEdge: Vec2[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!targetMask[y * w + x]) continue;
      const out = (dx: number, dy: number) => x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h || !targetMask[(y + dy) * w + x + dx];
      const [ox, oy] = [Number(out(1, 0)) - Number(out(-1, 0)), Number(out(0, 1)) - Number(out(0, -1))];
      if (out(1, 0) || out(-1, 0) || out(0, 1) || out(0, -1)) targetEdge.push({ x: x + 0.5 + 0.5 * ox, y: y + 0.5 + 0.5 * oy });
    }
  }
  const nearestTargetEdge = nearest(targetEdge, targetEdge.map((_, i) => i));
  const mesh: Mesh2d = refine ? { points: refine.start.x, indices: Array.from(refine.start.indices), boundary: refine.start.boundary } : meshFromMask(imageMask, w, h, SPACING, 0.75);
  const rest = (refine?.start.rest ?? mesh.points).map((p) => ({ ...p }));
  const x = mesh.points.map((p) => ({ ...p }));
  const edgeSet = new Map<string, [number, number]>();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    for (let s = 0; s < 3; s++) {
      const [a, b] = [mesh.indices[t + s]!, mesh.indices[t + ((s + 1) % 3)]!];
      edgeSet.set(a < b ? `${a},${b}` : `${b},${a}`, a < b ? [a, b] : [b, a]);
    }
  }
  const edges = [...edgeSet.values()].map(([a, b]) => ({ a, b, length: Math.hypot(rest[a]!.x - rest[b]!.x, rest[a]!.y - rest[b]!.y) }));
  const signedArea = (p: Vec2[], t: number) => {
    const [a, b, c] = [p[mesh.indices[t]!]!, p[mesh.indices[t + 1]!]!, p[mesh.indices[t + 2]!]!];
    return 0.5 * ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
  };
  const restArea = Array.from({ length: mesh.indices.length / 3 }, (_, k) => signedArea(rest, 3 * k));
  const boundaryIds = mesh.boundary.flatMap((b, i) => (b ? [i] : []));
  const goal = new Map<number, Vec2>();
  const inner = new Map<number, Vec2>();
  if (refine) {
    const plane = w * h;
    x.forEach((p, i) => {
      if (mesh.boundary[i]) return;
      const k = Math.min(h - 1, Math.max(0, Math.floor(p.y))) * w + Math.min(w - 1, Math.max(0, Math.floor(p.x)));
      if (refine.flow[2 * plane + k]! > 0.5) inner.set(i, { x: p.x + refine.flow[k]!, y: p.y + refine.flow[plane + k]! });
    });
  }
  for (let it = 0; it < (refine ? FLOW_ITERATIONS : ITERATIONS); it++) {
    if (it % MATCH_EVERY === 0) {
      // Dopasowanie w obie strony: cel wierzchołka brzegu to średnia jego najbliższego punktu brzegu celu i punktów
      // brzegu celu, dla których on jest najbliższy.
      const sums = new Map<number, { x: number; y: number; n: number }>();
      const add = (i: number, p: Vec2) => {
        const s = sums.get(i) ?? { x: 0, y: 0, n: 0 };
        s.x += p.x; s.y += p.y; s.n++;
        sums.set(i, s);
      };
      for (const i of boundaryIds) {
        const j = nearestTargetEdge(x[i]!, REACH);
        if (j >= 0) add(i, targetEdge[j]!);
      }
      const nearestBoundary = nearest(x, boundaryIds);
      for (const p of targetEdge) {
        const i = nearestBoundary(p, REACH);
        if (i >= 0) add(i, p);
      }
      goal.clear();
      for (const [i, s] of sums) goal.set(i, { x: s.x / s.n, y: s.y / s.n });
    }
    for (const [i, g] of goal) {
      x[i]!.x += PULL * (g.x - x[i]!.x);
      x[i]!.y += PULL * (g.y - x[i]!.y);
    }
    for (const [i, g] of inner) {
      x[i]!.x += FLOW_PULL * (g.x - x[i]!.x);
      x[i]!.y += FLOW_PULL * (g.y - x[i]!.y);
    }
    for (const e of edges) {
      const [pa, pb] = [x[e.a]!, x[e.b]!];
      const [dx, dy] = [pb.x - pa.x, pb.y - pa.y];
      const d = Math.hypot(dx, dy);
      if (d < 1e-9) continue;
      const k = (EDGE * 0.5 * (d - e.length)) / d;
      pa.x += k * dx; pa.y += k * dy;
      pb.x -= k * dx; pb.y -= k * dy;
    }
    for (let t = 0; t < mesh.indices.length; t += 3) {
      // Pole trójkąta: gradient pola po wierzchołku to połowa prostopadłej do przeciwległego boku.
      const ids = [mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!];
      const C = signedArea(x, t) - restArea[t / 3]!;
      const g = ids.map((_, s) => {
        const [p, q] = [x[ids[(s + 1) % 3]!]!, x[ids[(s + 2) % 3]!]!];
        return { x: 0.5 * (p.y - q.y), y: 0.5 * (q.x - p.x) };
      });
      const norm = g.reduce((acc, v) => acc + v.x * v.x + v.y * v.y, 0);
      if (norm < 1e-12) continue;
      const lambda = (-AREA * C) / norm;
      ids.forEach((id, s) => { x[id]!.x += lambda * g[s]!.x; x[id]!.y += lambda * g[s]!.y; });
    }
  }
  let flipped = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) if (signedArea(x, t) <= 0) flipped++;
  return { indices: mesh.indices, boundary: mesh.boundary, rest, x, flipped, pulled: inner.size };
}

/**
 * Tekstura celu w rzucie: trójkąty w pikselach siatki `w`×`h` (`points`, `toward`: głębia ku kamerze, bliższy
 * wygrywa), UV i tekstura RGB `tw`×`th` (najbliższy teksel) → RGBA, alfa 255 na celu.
 */
export function renderTexture(points: Vec2[], toward: ArrayLike<number>, indices: ArrayLike<number>, uvs: ArrayLike<number>, texture: Uint8Array, tw: number, th: number, w: number, h: number) {
  const out = new Uint8Array(w * h * 4);
  const depth = new Float32Array(w * h).fill(-Infinity);
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    const [a, b, c] = ids.map((i) => points[i]!) as [Vec2, Vec2, Vec2];
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(area) < 1e-12) continue;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), Math.min(w - 1, Math.ceil(Math.max(a.x, b.x, c.x)))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), Math.min(h - 1, Math.ceil(Math.max(a.y, b.y, c.y)))];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const wa = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area;
        const wb = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area;
        const wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const k = y * w + x;
        const z = wa * toward[ids[0]!]! + wb * toward[ids[1]!]! + wc * toward[ids[2]!]!;
        if (z <= depth[k]!) continue;
        depth[k] = z;
        const u = wa * uvs[2 * ids[0]!]! + wb * uvs[2 * ids[1]!]! + wc * uvs[2 * ids[2]!]!;
        const v = wa * uvs[2 * ids[0]! + 1]! + wb * uvs[2 * ids[1]! + 1]! + wc * uvs[2 * ids[2]! + 1]!;
        const texel = Math.min(th - 1, Math.max(0, Math.floor(v * th))) * tw + Math.min(tw - 1, Math.max(0, Math.floor(u * tw)));
        out.set([texture[3 * texel]!, texture[3 * texel + 1]!, texture[3 * texel + 2]!, 255], 4 * k);
      }
    }
  }
  return out;
}

/** Głębia celu w rzucie (`toward`, bliżej = więcej; bliższy wygrywa) w siatce `w`×`h`; poza celem NaN. */
export function renderDepth(points: Vec2[], toward: ArrayLike<number>, indices: ArrayLike<number>, w: number, h: number) {
  const depth = new Float32Array(w * h).fill(Number.NaN);
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    const [a, b, c] = ids.map((i) => points[i]!) as [Vec2, Vec2, Vec2];
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(area) < 1e-12) continue;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), Math.min(w - 1, Math.ceil(Math.max(a.x, b.x, c.x)))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), Math.min(h - 1, Math.ceil(Math.max(a.y, b.y, c.y)))];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const wa = ((b.x - px) * (c.y - py) - (b.y - py) * (c.x - px)) / area;
        const wb = ((c.x - px) * (a.y - py) - (c.y - py) * (a.x - px)) / area;
        const wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const k = y * w + x;
        const z = wa * toward[ids[0]!]! + wb * toward[ids[1]!]! + wc * toward[ids[2]!]!;
        if (!(z <= depth[k]!)) depth[k] = z;
      }
    }
  }
  return depth;
}

/** Rozmycie gaussem `sigma` px (trzy przebiegi pudełka) pola z NaN poza dziedziną: średnia ważona po ważnych. */
export function blurValid(values: Float32Array, w: number, h: number, sigma: number) {
  const plane = w * h;
  const r = Math.max(1, Math.round(sigma));
  let a = values.map((v) => (Number.isNaN(v) ? 0 : v));
  let c = values.map((v) => (Number.isNaN(v) ? 0 : 1));
  const box = (src: Float32Array) => {
    const tmp = new Float32Array(plane), dst = new Float32Array(plane);
    for (let y = 0; y < h; y++) { let acc = 0; for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))]!; for (let x = 0; x < w; x++) { tmp[y * w + x] = acc / (2 * r + 1); acc += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!; } }
    for (let x = 0; x < w; x++) { let acc = 0; for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!; for (let y = 0; y < h; y++) { dst[y * w + x] = acc / (2 * r + 1); acc += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!; } }
    return dst;
  };
  for (let p = 0; p < 3; p++) [a, c] = [box(a), box(c)];
  return values.map((v, k) => (Number.isNaN(v) || c[k]! < 1e-6 ? Number.NaN : a[k]! / c[k]!));
}

/**
 * Głębia obrazu `d` dopasowana do głębi celu `t` (oba NaN poza dziedziną, siatka `w`×`h`): t ≈ a · d + b + c · x + e · y,
 * najmniejsze kwadraty, potem jeszcze raz bez próbek dalej niż 3 · MAD (przesłaniacze, brzegi). Nachylenie usuwa
 * pochylenie głębi Depth Pro względem modelu, którego sama skala z przesunięciem nie łapała (cieniowanie obrazu wychodziło
 * w jednym odcieniu). Zwraca dopasowaną głębię obrazu i medianę |reszty|.
 */
export function fitDepth(d: Float32Array, t: Float32Array, w: number) {
  const ids: number[] = [];
  for (let k = 0; k < d.length; k++) if (!Number.isNaN(d[k]!) && !Number.isNaN(t[k]!)) ids.push(k);
  const row = (k: number) => [d[k]!, 1, (k % w) / w, Math.floor(k / w) / w];
  const solve = (use: number[]) => {
    const A = Array.from({ length: 4 }, () => new Float64Array(5));
    for (const k of use) {
      const r = row(k);
      for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) A[i]![j]! += r[i]! * r[j]!; A[i]![4]! += r[i]! * t[k]!; }
    }
    for (let i = 0; i < 4; i++) {
      let p = i;
      for (let r = i + 1; r < 4; r++) if (Math.abs(A[r]![i]!) > Math.abs(A[p]![i]!)) p = r;
      [A[i], A[p]] = [A[p]!, A[i]!];
      for (let r = 0; r < 4; r++) {
        if (r === i || Math.abs(A[i]![i]!) < 1e-30) continue;
        const f = A[r]![i]! / A[i]![i]!;
        for (let c = i; c < 5; c++) A[r]![c]! -= f * A[i]![c]!;
      }
    }
    return A.map((r, i) => r[4]! / (Math.abs(r[i]!) < 1e-30 ? 1 : r[i]!));
  };
  const apply = (p: number[], k: number) => row(k).reduce((s, v, i) => s + v * p[i]!, 0);
  let p = solve(ids);
  const mad = ids.map((k) => Math.abs(t[k]! - apply(p, k))).sort((x, y) => x - y)[ids.length >> 1] ?? 0;
  p = solve(ids.filter((k) => Math.abs(t[k]! - apply(p, k)) <= 3 * mad + 1e-9));
  const fitted = d.map((v, k) => (Number.isNaN(v) ? Number.NaN : apply(p, k)));
  const median = ids.map((k) => Math.abs(t[k]! - fitted[k]!)).sort((x, y) => x - y)[ids.length >> 1] ?? 0;
  return { fitted, median };
}

/** Szczegół głębi: głębia minus jej rozmycie DEPTH_DETAIL px (duży kształt ciała, w którym Depth Pro i Trellis się różnią). */
const detail = (depth: Float32Array, w: number, h: number) => {
  const coarse = blurValid(depth, w, h, DEPTH_DETAIL);
  return depth.map((v, k) => v - coarse[k]!);
};

/**
 * Cieniowanie głębi (w pikselach siatki, bliżej = więcej; NaN poza dziedziną) jako RGBA: normalne z różnic centralnych
 * (przy brzegu jednostronnych), w kanałach R, G, B światło z lewej góry, z prawej góry i z dołu, alfa 255 na dziedzinie.
 * Trzy światła zamiast jednego: RAFT dostaje relief we wszystkich kierunkach, a nie tylko w jednym.
 */
export function shadeDepth(depth: Float32Array, w: number, h: number) {
  const lights = [[-0.5, -0.5, 0.7], [0.5, -0.5, 0.7], [0, 0.6, 0.8]].map((l) => { const n = Math.hypot(l[0]!, l[1]!, l[2]!); return l.map((v) => v / n); });
  const out = new Uint8Array(w * h * 4);
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? Number.NaN : depth[y * w + x]!);
  const diff = (m: number, c: number, p: number) => (!Number.isNaN(m) && !Number.isNaN(p) ? (p - m) / 2 : !Number.isNaN(p) ? p - c : !Number.isNaN(m) ? c - m : 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = at(x, y);
      if (Number.isNaN(c)) continue;
      // Obraz ma y w dół, a głębia rośnie ku kamerze: normalna (−∂z/∂x, ∂z/∂y, 1) w układzie z y w górę na ekranie.
      const gx = diff(at(x - 1, y), c, at(x + 1, y));
      const gy = diff(at(x, y - 1), c, at(x, y + 1));
      const n = Math.hypot(gx, gy, 1);
      const normal = [-gx / n, gy / n, 1 / n];
      const k = 4 * (y * w + x);
      for (let ch = 0; ch < 3; ch++) out[k + ch] = Math.round(255 * Math.max(0, lights[ch]![0]! * normal[0]! - lights[ch]![1]! * normal[1]! + lights[ch]![2]! * normal[2]!));
      out[k + 3] = 255;
    }
  }
  return out;
}

/** Płaszczyzna a · x + c · y + b najmniejszymi kwadratami na pikselach `ids` (x, y w szerokościach siatki). */
function fitPlane(depth: Float32Array, w: number, ids: number[]) {
  const A = Array.from({ length: 3 }, () => new Float64Array(4));
  for (const k of ids) {
    const r = [(k % w) / w, Math.floor(k / w) / w, 1];
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i]![j]! += r[i]! * r[j]!; A[i]![3]! += r[i]! * depth[k]!; }
  }
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(A[r]![i]!) > Math.abs(A[p]![i]!)) p = r;
    [A[i], A[p]] = [A[p]!, A[i]!];
    for (let r = 0; r < 3; r++) {
      if (r === i || Math.abs(A[i]![i]!) < 1e-30) continue;
      const f = A[r]![i]! / A[i]![i]!;
      for (let c = i; c < 4; c++) A[r]![c]! -= f * A[i]![c]!;
    }
  }
  const [a, c, b] = A.map((r, i) => r[3]! / (Math.abs(r[i]!) < 1e-30 ? 1 : r[i]!)) as [number, number, number];
  return (k: number) => a * ((k % w) / w) + c * (Math.floor(k / w) / w) + b;
}

/**
 * Relief nad płaszczyzną bazową (bliżej = więcej, NaN poza dziedziną): płaszczyzna najliczniejszej warstwy głębi (szczyt
 * histogramu z BASE_BINS przedziałów między 1. a 99. percentylem), potem BASE_ROUNDS razy najmniejsze kwadraty na pikselach
 * do BASE_MAD · MAD od płaszczyzny (najmniej jeden przedział), relief max(0, głębia − płaszczyzna). Na przedmiocie bazą jest
 * front, a pod nią zostaje to, w czym Depth Pro i model się nie zgadzają (rama, nogi, korpus).
 */
export function baseRelief(depth: Float32Array, w: number) {
  const valid: number[] = [];
  for (let k = 0; k < depth.length; k++) if (!Number.isNaN(depth[k]!)) valid.push(k);
  const sorted = valid.map((k) => depth[k]!).sort((x, y) => x - y);
  const [lo, hi] = [sorted[Math.floor(0.01 * (sorted.length - 1))]!, sorted[Math.floor(0.99 * (sorted.length - 1))]!];
  const bin = Math.max(hi - lo, 1e-12) / BASE_BINS;
  const counts = new Uint32Array(BASE_BINS);
  for (const v of sorted) if (v >= lo && v <= hi) counts[Math.min(BASE_BINS - 1, Math.floor((v - lo) / bin))]!++;
  const peak = lo + (counts.indexOf(Math.max(...counts)) + 0.5) * bin;
  let ids = valid.filter((k) => Math.abs(depth[k]! - peak) <= 1.5 * bin);
  let plane = fitPlane(depth, w, ids);
  for (let round = 0; round < BASE_ROUNDS; round++) {
    const mad = ids.map((k) => Math.abs(depth[k]! - plane(k))).sort((x, y) => x - y)[ids.length >> 1] ?? 0;
    const reach = Math.max(BASE_MAD * mad, bin);
    ids = valid.filter((k) => Math.abs(depth[k]! - plane(k)) <= reach);
    plane = fitPlane(depth, w, ids);
  }
  return depth.map((v, k) => (Number.isNaN(v) ? Number.NaN : Math.max(0, v - plane(k))));
}

/** Kwantyl `q` dodatnich wartości (bez NaN). */
const positiveQuantile = (values: Float32Array, q: number) => {
  const s = Array.from(values).filter((v) => v > 0).sort((a, b) => a - b);
  return s[Math.floor(q * (s.length - 1))] ?? 0;
};

/** Relief jako szarość RGBA: 255 przy `top`, alfa 255 na dziedzinie. */
function grayRelief(relief: Float32Array, top: number) {
  const out = new Uint8Array(relief.length * 4);
  relief.forEach((v, k) => {
    if (Number.isNaN(v)) return;
    out.fill(Math.round(255 * Math.min(1, v / Math.max(top, 1e-12))), 4 * k, 4 * k + 3);
    out[4 * k + 3] = 255;
  });
  return out;
}

/**
 * Obraz głębi do RAFT: `detail` sam szczegół (głębia minus rozmycie DEPTH_DETAIL) po `fitDepth` w cieniowaniu, `base`
 * relief nad płaszczyzną bazową każdej głębi osobno (`baseRelief`) w cieniowaniu, `base-gray` ten relief jako szarość.
 */
export type ReliefMode = "detail" | "base" | "base-gray";

/**
 * Przepływ z głębi: głębia obrazu wypieczona z bieżącej siatki (`values`, `dw`×`dh`, uint16: bliżej więcej) do głębi celu
 * w rzucie (`target`, w pikselach siatki pracy), po rozmyciu DEPTH_SIGMA (prążki Depth Pro), jako para obrazów do `flow.py`
 * (`relief`, ReliefMode). Statystyki niezgodności: mediana |reszty| prostej `fitDepth` w pikselach.
 */
export function depthFlow(aligned: Aligned, w: number, h: number, values: Float32Array, dw: number, dh: number, target: Float32Array, relief: ReliefMode = "detail") {
  const baked = blurValid(bake(aligned, w, h, values, dw, dh, 1, w, h, [Number.NaN]), w, h, DEPTH_SIGMA);
  const goal = blurValid(target, w, h, DEPTH_SIGMA);
  const fit = fitDepth(baked, goal, w);
  if (relief !== "detail") {
    // Amplituda reliefu obrazu wyrównana do celu kwantylem RELIEF_QUANTILE, nie regresją: przesadzone przez Depth Pro
    // wypukłości (lampy sejfu ×2) przesuwają kwantyl mniej niż skalę z najmniejszych kwadratów.
    const [ri, rt] = [baseRelief(baked, w), baseRelief(goal, w)];
    const top = positiveQuantile(rt, RELIEF_QUANTILE);
    const gain = top / Math.max(positiveQuantile(ri, RELIEF_QUANTILE), 1e-12);
    const scaled = ri.map((v) => v * gain);
    const pair = relief === "base" ? [shadeDepth(scaled, w, h), shadeDepth(rt, w, h)] : [grayRelief(scaled, RELIEF_WHITE * top), grayRelief(rt, RELIEF_WHITE * top)];
    return { ...opticalFlow(pair[0]!, pair[1]!, w, h), mismatch: fit.median };
  }
  // Do przepływu sam szczegół (gogle, klapy, plakietka), z amplitudą obrazu wyrównaną do celu na wspólnej dziedzinie.
  const [di, dt] = [detail(fit.fitted, w, h), detail(goal, w, h)];
  let [si, st] = [0, 0];
  for (let k = 0; k < di.length; k++) if (!Number.isNaN(di[k]!) && !Number.isNaN(dt[k]!)) { si += di[k]! ** 2; st += dt[k]! ** 2; }
  const gain = Math.sqrt(st / Math.max(si, 1e-12));
  const result = opticalFlow(shadeDepth(di.map((v) => v * gain), w, h), shadeDepth(dt, w, h), w, h);
  return { ...result, mismatch: fit.median };
}

/** Średnia dwóch przepływów float32 [3, h, w] tam, gdzie oba ważne; gdzie jeden, ten jeden. */
export function combineFlows(a: Float32Array, b: Float32Array, plane: number) {
  const out = new Float32Array(3 * plane);
  for (let k = 0; k < plane; k++) {
    const [va, vb] = [a[2 * plane + k]! > 0.5, b[2 * plane + k]! > 0.5];
    const n = (va ? 1 : 0) + (vb ? 1 : 0);
    if (!n) continue;
    out[k] = ((va ? a[k]! : 0) + (vb ? b[k]! : 0)) / n;
    out[plane + k] = ((va ? a[plane + k]! : 0) + (vb ? b[plane + k]! : 0)) / n;
    out[2 * plane + k] = 1;
  }
  return out;
}

export interface FlowStats { valid: number; median: number; p95: number; scale: number }

/** `flow.py` na dwóch obrazach RGBA `w`×`h`: przepływ float32 [3, h, w] i jego statystyki. */
export function opticalFlow(image: Uint8Array, texture: Uint8Array, w: number, h: number) {
  const dir = mkdtempSync(join(tmpdir(), "align-"));
  const png = (name: string, data: Uint8Array) => {
    Bun.spawnSync([MAGICK, "-size", `${w}x${h}`, "-depth", "8", "rgba:-", join(dir, name)], { stdin: data });
    return join(dir, name);
  };
  const out = join(dir, "flow.bin");
  const proc = Bun.spawnSync(["uv", "run", "-q", "--project", FLOW_PROJECT.replace("~", homedir()), "python", join(import.meta.dir, "flow.py"), png("image.png", image), png("texture.png", texture), out]);
  if (proc.exitCode !== 0) throw new Error(`flow.py: ${proc.stderr.toString()}`);
  const flow = new Float32Array(readFileSync(out).buffer.slice(0));
  rmSync(dir, { recursive: true });
  return { flow, stats: JSON.parse(proc.stdout.toString().trim().split("\n").at(-1)!) as FlowStats };
}

/** Kolumna osi symetrii maski (`w`×`h`): największe pokrycie maski z jej odbiciem, co pół piksela w ±SYMMETRY_SEARCH od środka masy. */
export function symmetryAxis(mask: Uint8Array, w: number, h: number) {
  let [sx, n] = [0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { sx += x + 0.5; n++; }
  const center = sx / Math.max(n, 1);
  let [best, axis] = [-1, center];
  for (let a = Math.round(2 * (center - SYMMETRY_SEARCH)) / 2; a <= center + SYMMETRY_SEARCH; a += 0.5) {
    let score = 0;
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x++) {
        const m = Math.round(2 * a - x - 1);
        if (mask[y * w + x] && m >= 0 && m < w && mask[y * w + m]) score++;
      }
    }
    if (score > best) [best, axis] = [score, a];
  }
  return axis;
}

/**
 * Przepływ uśredniony z odbiciem względem osi symetrii (`axis`, kolumna): F(x) ← ½(F(x) + M F(x)), M F(x) = (−F_x, F_y) w
 * 2·axis − x. Postać i błąd Trellisa (mankiety, buty, pasek) są symetryczne, a szum RAFT nie: na osi składowa w bok
 * znika (twarz, klamra się nie wyginają), gdzie indziej szum spada, a gdzie przepływ jest ważny po jednej stronie, bierze
 * się z niej. Potem rozmycie gaussem `sigma` px ważone ważnością (trzy przebiegi pudełka).
 */
export function regularizeFlow(flow: Float32Array, w: number, h: number, axis: number | null, sigma: number) {
  const plane = w * h;
  const out = new Float32Array(3 * plane);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const own = flow[2 * plane + k]! > 0.5;
      let [dx, dy, wsum] = [own ? flow[k]! : 0, own ? flow[plane + k]! : 0, own ? 1 : 0];
      if (axis !== null) {
        const m = Math.round(2 * axis - x - 1);
        if (m >= 0 && m < w && flow[2 * plane + y * w + m]! > 0.5) {
          dx -= flow[y * w + m]!;
          dy += flow[plane + y * w + m]!;
          wsum++;
        }
      }
      if (wsum > 0) { out[k] = dx / wsum; out[plane + k] = dy / wsum; out[2 * plane + k] = 1; }
    }
  }
  if (sigma <= 0) return out;
  // Trzy przebiegi pudełka o promieniu r ≈ gauss σ = r (wariancja 3 · ((2r + 1)² − 1) / 12).
  const r = Math.max(1, Math.round(sigma));
  const box = (src: Float32Array) => {
    const tmp = new Float32Array(plane), dst = new Float32Array(plane);
    for (let y = 0; y < h; y++) { let acc = 0; for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))]!; for (let x = 0; x < w; x++) { tmp[y * w + x] = acc / (2 * r + 1); acc += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!; } }
    for (let x = 0; x < w; x++) { let acc = 0; for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!; for (let y = 0; y < h; y++) { dst[y * w + x] = acc / (2 * r + 1); acc += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!; } }
    return dst;
  };
  let [a, b, c] = [out.subarray(0, plane).map((v, k) => v * out[2 * plane + k]!), out.subarray(plane, 2 * plane).map((v, k) => v * out[2 * plane + k]!), out.slice(2 * plane)];
  for (let p = 0; p < 3; p++) [a, b, c] = [box(a), box(b), box(c)];
  const smooth = new Float32Array(3 * plane);
  for (let k = 0; k < plane; k++) {
    if (c[k]! < 0.2 || !out[2 * plane + k]) continue;
    smooth[k] = a[k]! / c[k]!;
    smooth[plane + k] = b[k]! / c[k]!;
    smooth[2 * plane + k] = 1;
  }
  return smooth;
}

/**
 * Rundy drugiego etapu: przepływ obrazu wypieczonego z bieżącej siatki (`rgba`, `W`×`H`) do tekstury celu w rzucie
 * (`rendered`, RGBA `w`×`h`), potem `alignMesh` z `refine`. `log` dostaje statystyki przepływu przed każdą
 * rundą i po ostatniej (runda FLOW_ROUNDS to przepływ resztkowy).
 */
export function refineByFlow(
  imageMask: Uint8Array,
  targetMask: Uint8Array,
  w: number,
  h: number,
  aligned: Aligned,
  rgba: Float32Array,
  W: number,
  H: number,
  rendered: Uint8Array,
  log: (round: number, a: Aligned, stats: FlowStats, depth?: DepthStats) => void,
  axis: number | null = null,
  depth?: (a: Aligned) => { flow: Float32Array; stats: FlowStats; mismatch: number },
  mode: FlowMode = "texture",
) {
  for (let round = 0; ; round++) {
    const texture = mode !== "depth" ? opticalFlow(bakeRgba(aligned, w, h, rgba, W, H), rendered, w, h) : undefined;
    const relief = mode !== "texture" && depth ? depth(aligned) : undefined;
    const flow = texture && relief ? combineFlows(texture.flow, relief.flow, w * h) : (texture ?? relief)!.flow;
    log(round, aligned, (texture ?? relief)!.stats, relief ? { ...relief.stats, mismatch: relief.mismatch } : undefined);
    if (round === FLOW_ROUNDS) return aligned;
    aligned = alignMesh(imageMask, targetMask, w, h, { start: aligned, flow: regularizeFlow(flow, w, h, axis, FLOW_SIGMA) });
  }
}

/** Źródło przepływu wnętrza: tekstura celu w rzucie, cieniowanie głębi celu i obrazu albo oba (średnia, gdzie oba ważne). */
export type FlowMode = "texture" | "depth" | "both";
export interface DepthStats extends FlowStats { mismatch: number }

/** Siatka wypieczona do RGBA 8 bit w siatce pracy. */
export const bakeRgba = (aligned: Aligned, w: number, h: number, rgba: Float32Array, W: number, H: number) =>
  Uint8Array.from(bake(aligned, w, h, rgba, W, H, 4, w, h, [0, 0, 0, 0]), (v) => Math.round(Math.min(Math.max(v, 0), 255)));
export const formatFlow = (s: FlowStats) => `przepływ do tekstury mediana ${s.median.toFixed(2)} px, p95 ${s.p95.toFixed(2)} px (ważny na ${(100 * s.valid).toFixed(0)} % obrazu${s.scale < 1 ? `, w ${s.scale} rozdzielczości` : ""})`;

/**
 * Wypiekanie w siatce `ow`×`oh`: trójkąty odkształconej siatki (pozycje `x` w siatce pracy `w`×`h`), piksel bierze
 * dwuliniowo wartość źródła `sw`×`sh` w punkcie z pozycji przed odkształceniem; poza siatką `empty`.
 */
export function bake(aligned: Aligned, w: number, h: number, source: Float32Array, sw: number, sh: number, channels: number, ow: number, oh: number, empty: number[]) {
  const { indices, rest, x } = aligned;
  const out = new Float32Array(ow * oh * channels);
  for (let i = 0; i < ow * oh; i++) for (let c = 0; c < channels; c++) out[i * channels + c] = empty[c]!;
  const [sx, sy] = [ow / w, oh / h];
  const [ux, uy] = [sw / w, sh / h];
  const sample = (u: number, v: number, c: number) => {
    const fx = Math.min(Math.max(u - 0.5, 0), sw - 1);
    const fy = Math.min(Math.max(v - 0.5, 0), sh - 1);
    const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
    const [x1, y1] = [Math.min(x0 + 1, sw - 1), Math.min(y0 + 1, sh - 1)];
    const [tx, ty] = [fx - x0, fy - y0];
    const at = (xx: number, yy: number) => source[(yy * sw + xx) * channels + c]!;
    return (1 - ty) * ((1 - tx) * at(x0, y0) + tx * at(x1, y0)) + ty * ((1 - tx) * at(x0, y1) + tx * at(x1, y1));
  };
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    const [a, b, c] = ids.map((i) => ({ x: x[i]!.x * sx, y: x[i]!.y * sy }));
    const [ra, rb, rc] = ids.map((i) => ({ x: rest[i]!.x * ux, y: rest[i]!.y * uy }));
    const area = (b!.x - a!.x) * (c!.y - a!.y) - (b!.y - a!.y) * (c!.x - a!.x);
    if (area <= 1e-12) continue;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(a!.x, b!.x, c!.x))), Math.min(ow - 1, Math.ceil(Math.max(a!.x, b!.x, c!.x)))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(a!.y, b!.y, c!.y))), Math.min(oh - 1, Math.ceil(Math.max(a!.y, b!.y, c!.y)))];
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const [qx, qy] = [px + 0.5, py + 0.5];
        const wa = ((b!.x - qx) * (c!.y - qy) - (b!.y - qy) * (c!.x - qx)) / area;
        const wb = ((c!.x - qx) * (a!.y - qy) - (c!.y - qy) * (a!.x - qx)) / area;
        const wc = 1 - wa - wb;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const [u, v] = [wa * ra!.x + wb * rb!.x + wc * rc!.x, wa * ra!.y + wb * rb!.y + wc * rc!.y];
        for (let ch = 0; ch < channels; ch++) out[(py * ow + px) * channels + ch] = sample(u, v, ch);
      }
    }
  }
  return out;
}

if (import.meta.main) {
  const [specPath, modelPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const silhouetteOnly = process.argv.includes("--silhouette");
  // Domyślnie oba przepływy (tekstura i głębia), bez głębi w sheet.json sama tekstura.
  const flowArg = process.argv.find((a) => a.startsWith("--flow="))?.slice(7) as FlowMode | undefined;
  if (flowArg && !["texture", "depth", "both"].includes(flowArg)) throw new Error("--flow=texture|depth|both");
  const flowMode: FlowMode = flowArg ?? "both";
  const relief = (process.argv.find((a) => a.startsWith("--relief="))?.slice(9) ?? "detail") as ReliefMode;
  if (!["detail", "base", "base-gray"].includes(relief)) throw new Error("--relief=detail|base|base-gray");
  if (!specPath || !modelPath) throw new Error("podaj sheet.json i model");
  const dir = dirname(specPath);
  const spec = JSON.parse(readFileSync(specPath, "utf8")) as SheetSpec & { alignedFrom?: { image: string; depth?: string } };
  const sourceImage = spec.alignedFrom?.image ?? spec.image;
  const sourceDepth = spec.alignedFrom?.depth ?? spec.depth?.file;
  const run = (...args: string[]) => {
    const proc = Bun.spawnSync([MAGICK, ...args]);
    if (proc.exitCode !== 0) throw new Error(`magick: ${proc.stderr.toString()}`);
    return proc.stdout;
  };
  const [W, H] = run("identify", "-format", "%w %h", join(dir, sourceImage)).toString().split(" ").map(Number) as [number, number];
  const [w, h] = W >= H ? [WORK, Math.round((WORK * H) / W)] : [Math.round((WORK * W) / H), WORK];
  const [kx, ky] = [w / W, h / H];
  const imageMask = new Uint8Array(run(join(dir, sourceImage), "-resize", `${w}x${h}!`, "-alpha", "extract", "-threshold", "50%", "-depth", "8", "gray:-")).map((v) => (v ? 1 : 0));
  const model = parseModel(modelPath, readFileSync(modelPath).buffer as ArrayBuffer);
  const view = registerSheet(model.positions, spec)[0]!;
  const targetPoints = Array.from({ length: model.positions.length / 3 }, (_, i): Vec2 => {
    const [px, py] = sheetPixel(view, model.positions[3 * i]!, model.positions[3 * i + 1]!, model.positions[3 * i + 2]!);
    return { x: px * kx, y: py * ky };
  });
  const targetMask = new Uint8Array(w * h);
  rasterize(targetPoints, model.indices, w, h, targetMask);
  console.log(`przed: ${formatCoverage(coverage(imageMask, targetMask))}`);
  const report = (label: string, a: Aligned, started: number) => {
    const meshMask = new Uint8Array(w * h);
    rasterize(a.x, a.indices, w, h, meshMask);
    console.log(`${label}: ${formatCoverage(coverage(meshMask, targetMask))} · siatka ${a.x.length} wierzchołków, ${a.indices.length / 3} trójkątów, odwrócone ${a.flipped}, ${((performance.now() - started) / 1000).toFixed(1)} s`);
  };
  let started = performance.now();
  let aligned = alignMesh(imageMask, targetMask, w, h);
  report("po sylwetce", aligned, started);
  const rgba = Float32Array.from(new Uint8Array(run(join(dir, sourceImage), "-depth", "8", "rgba:-")));

  // Głębia ku kamerze w jednostkach modelu (bliżej więcej).
  const toward = Float32Array.from({ length: model.positions.length / 3 }, (_, i) =>
    -(model.positions[3 * i]! * view.forward[0] + model.positions[3 * i + 1]! * view.forward[1] + model.positions[3 * i + 2]! * view.forward[2]));
  // Wnętrze: szwy, mankiety i pasek leżą na modelu gdzie indziej niż na obrazie, a sylwetka tego nie widzi. Tekstura
  // Trellisa powstała z tego obrazu, więc przepływ obrazu do niej w tym samym rzucie mówi, gdzie co leży na modelu.
  let rendered: Uint8Array | undefined;
  if (!silhouetteOnly && model.uvs && model.texture) {
    const ext = model.texture.mimeType.split("/")[1]!;
    const [tw, th] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", `${ext}:-`], { stdin: model.texture.bytes }).stdout.toString().split(" ").map(Number) as [number, number];
    const texture = new Uint8Array(Bun.spawnSync([MAGICK, `${ext}:-`, "-depth", "8", "rgb:-"], { stdin: model.texture.bytes }).stdout);
    rendered = renderTexture(targetPoints, toward, model.indices, model.uvs, texture, tw, th, w, h);
    // Przepływ z głębi (`--flow=depth|both`): głębia obrazu (Depth Pro albo Depth Anything z `sheet.json`) do głębi celu w
    // rzucie, obie w pikselach siatki pracy.
    let depthSource: ((a: Aligned) => ReturnType<typeof depthFlow>) | undefined;
    const mode: FlowMode = spec.depth && sourceDepth ? flowMode : flowArg ?? "texture";
    if (mode !== "texture" && spec.depth && sourceDepth) {
      const { width: dw, height: dh } = spec.depth;
      const values = Float32Array.from(new Uint16Array(readFileSync(join(dir, sourceDepth)).buffer));
      const pixels = view.scale * kx;
      const target = renderDepth(targetPoints, toward.map((v) => v * pixels), model.indices, w, h);
      depthSource = (a) => depthFlow(a, w, h, values, dw, dh, target, relief);
      console.log(`przepływ: ${mode}, głębia obrazu ${sourceDepth} (${dw}×${dh})`);
    } else if (mode !== "texture") throw new Error("--flow=depth|both wymaga głębi w sheet.json");
    const axis = symmetryAxis(targetMask, w, h);
    console.log(`oś symetrii sylwetki celu: kolumna ${axis?.toFixed(1) ?? "-"} z ${w}`);
    aligned = refineByFlow(imageMask, targetMask, w, h, aligned, rgba, W, H, rendered, (round, a, stats, depth) => {
      if (round > 0) report(`po rundzie ${round} (${a.pulled} wierzchołków wnętrza)`, a, started);
      const relief = depth ? ` · głębia: niezgodność mediana ${depth.mismatch.toFixed(2)} px, przepływ mediana ${depth.median.toFixed(2)} px, p95 ${depth.p95.toFixed(2)} px (ważny na ${(100 * depth.valid).toFixed(0)} %)` : "";
      console.log(`${round < FLOW_ROUNDS ? "" : "reszta: "}${mode === "depth" ? "" : formatFlow(stats)}${relief}`);
      started = performance.now();
    }, axis, depthSource, mode);
  }

  // Nazwy od modelu: ten sam obraz wyrównuje się inaczej do każdego modelu (TRELLIS.2, Pixal3D).
  const stem = basename(specPath, ".sheet.json");
  const alignedImage = `${stem}_aligned.png`;
  let baked = bake(aligned, w, h, rgba, W, H, 4, W, H, [0, 0, 0, 0]);
  if (rendered) {
    const tone = toneToTexture(baked, W, H, rendered, w, h);
    baked = tone.image;
    console.log(`barwa z tekstury: średnie przesunięcie OKLab ${tone.meanShift.toFixed(3)}`);
  }
  Bun.spawnSync([MAGICK, "-size", `${W}x${H}`, "-depth", "8", "rgba:-", join(dir, alignedImage)], { stdin: Uint8Array.from(baked, (v) => Math.round(Math.min(Math.max(v, 0), 255))) });
  let depth = spec.depth;
  if (spec.depth && sourceDepth) {
    const { width: dw, height: dh } = spec.depth;
    const values = Float32Array.from(new Uint16Array(readFileSync(join(dir, sourceDepth)).buffer));
    const alignedDepth = `${stem}_aligned_depth.bin`;
    writeFileSync(join(dir, alignedDepth), Uint16Array.from(bake(aligned, w, h, values, dw, dh, 1, dw, dh, [0]), (v) => Math.round(Math.min(Math.max(v, 0), 65535))));
    depth = { ...spec.depth, file: alignedDepth };
  }
  const { alignedFrom: _, ...plain } = spec;
  writeFileSync(specPath, `${JSON.stringify({ ...plain, image: alignedImage, ...(depth ? { depth } : {}), alignedFrom: { image: sourceImage, ...(sourceDepth ? { depth: sourceDepth } : {}) } }, null, 2)}\n`);
  console.log(`${specPath}: ${alignedImage}${depth ? `, ${depth.file}` : ""}`);
}
