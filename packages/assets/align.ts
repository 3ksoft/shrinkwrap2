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
 * 5. wypiekanie: odkształcona siatka z UV z pozycji przed odkształceniem rysuje obraz i głębię od nowa →
 *    `<model>_aligned.png`, `<model>_aligned_depth.bin`; `sheet.json` wskazuje na nie, oryginały w `alignedFrom`,
 * 6. barwa (bez `--silhouette`, `tone.ts`): niskie częstotliwości OKLab wypieczonego obrazu z tekstury celu w rzucie,
 *    brzeg w barwie wnętrza.
 *
 *   bun align.ts out/patrolman/patrolman.sheet.json out/patrolman/patrolman.glb [--silhouette]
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
export function refineByFlow(imageMask: Uint8Array, targetMask: Uint8Array, w: number, h: number, aligned: Aligned, rgba: Float32Array, W: number, H: number, rendered: Uint8Array, log: (round: number, a: Aligned, stats: FlowStats) => void, axis: number | null = null) {
  for (let round = 0; ; round++) {
    const { flow, stats } = opticalFlow(bakeRgba(aligned, w, h, rgba, W, H), rendered, w, h);
    log(round, aligned, stats);
    if (round === FLOW_ROUNDS) return aligned;
    aligned = alignMesh(imageMask, targetMask, w, h, { start: aligned, flow: regularizeFlow(flow, w, h, axis, FLOW_SIGMA) });
  }
}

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

  // Wnętrze: szwy, mankiety i pasek leżą na modelu gdzie indziej niż na obrazie, a sylwetka tego nie widzi. Tekstura
  // Trellisa powstała z tego obrazu, więc przepływ obrazu do niej w tym samym rzucie mówi, gdzie co leży na modelu.
  let rendered: Uint8Array | undefined;
  if (!silhouetteOnly && model.uvs && model.texture) {
    const ext = model.texture.mimeType.split("/")[1]!;
    const [tw, th] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", `${ext}:-`], { stdin: model.texture.bytes }).stdout.toString().split(" ").map(Number) as [number, number];
    const texture = new Uint8Array(Bun.spawnSync([MAGICK, `${ext}:-`, "-depth", "8", "rgb:-"], { stdin: model.texture.bytes }).stdout);
    const toward = Float32Array.from({ length: model.positions.length / 3 }, (_, i) =>
      -(model.positions[3 * i]! * view.forward[0] + model.positions[3 * i + 1]! * view.forward[1] + model.positions[3 * i + 2]! * view.forward[2]));
    rendered = renderTexture(targetPoints, toward, model.indices, model.uvs, texture, tw, th, w, h);
    const axis = symmetryAxis(targetMask, w, h);
    console.log(`oś symetrii sylwetki celu: kolumna ${axis?.toFixed(1) ?? "-"} z ${w}`);
    aligned = refineByFlow(imageMask, targetMask, w, h, aligned, rgba, W, H, rendered, (round, a, stats) => {
      if (round > 0) report(`po rundzie ${round} (${a.pulled} wierzchołków wnętrza)`, a, started);
      console.log(`${round < FLOW_ROUNDS ? "" : "reszta: "}${formatFlow(stats)}`);
      started = performance.now();
    }, axis);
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
