#!/usr/bin/env bun
/**
 * Pomiar pozy rzutu z frontu (krok 0): rejestracja z `registerSheet` wobec przeglądu kątów (pitch × yaw, skala
 * i przesunięcie z obwiedni) i ICP płaskorzeźby obrazu (piksele maski z głębią Depth Pro na promieniu kamery) do celu.
 * Miary pozy: IoU sylwetek, reszta odpornej prostej głębi t ≈ a · v + b (w h przy res 64), W1 histogramów głębi po
 * normalizacji mediana / MAD (bez położenia), NCC modułu gradientu jasności tekstury celu i obrazu.
 *
 *   bun test/_typewriterPose.ts out/typewriter/typewriter.sheet.json out/typewriter/typewriter.glb [fov]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseModel } from "../../gui/src/mesh";
import { registerSheet, type SheetSpec } from "../../gui/src/sheet";
import { rasterize, renderDepth, renderTexture } from "../align";
import { MAGICK } from "../alpha";
import type { Vec2 } from "../mesh2d";

type V3 = [number, number, number];
const WORK = 512;
const H64 = 2 / 56;
const ERODE = 4;
const JUMP = 0.02;

const [specPath, modelPath, fovArg] = process.argv.slice(2);
if (!specPath || !modelPath) throw new Error("podaj sheet.json i model");
const dir = dirname(specPath);
const spec = JSON.parse(readFileSync(specPath, "utf8")) as SheetSpec;
const run = (...a: string[]) => Bun.spawnSync([MAGICK, ...a]).stdout;
const imagePath = join(dir, spec.image);
const [W, H] = run("identify", "-format", "%w %h", imagePath).toString().split(" ").map(Number) as [number, number];
const k = WORK / Math.max(W, H);
const [w, h] = [Math.round(W * k), Math.round(H * k)];
const mask = new Uint8Array(run(imagePath, "-resize", `${w}x${h}!`, "-alpha", "extract", "-threshold", "50%", "-depth", "8", "gray:-")).map((v) => (v ? 1 : 0));
const rgba = new Uint8Array(run(imagePath, "-resize", `${w}x${h}!`, "-depth", "8", "rgba:-"));
const model = parseModel(modelPath, readFileSync(modelPath).buffer as ArrayBuffer);
const P = model.positions;
const n = P.length / 3;
const ext = model.texture!.mimeType.split("/")[1]!;
const [tw, th] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", `${ext}:-`], { stdin: model.texture!.bytes }).stdout.toString().split(" ").map(Number) as [number, number];
const texture = new Uint8Array(Bun.spawnSync([MAGICK, `${ext}:-`, "-depth", "8", "rgb:-"], { stdin: model.texture!.bytes }).stdout);

// Głębia obrazu (bliżej więcej, liniowa w odległości) w siatce pracy: średnia z bloków.
const { width: dw, height: dh, file } = spec.depth!;
const raw = new Uint16Array(readFileSync(join(dir, file)).buffer);
const imageDepth = new Float32Array(w * h).fill(Number.NaN);
{
  const sum = new Float64Array(w * h), cnt = new Float64Array(w * h);
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const q = Math.min(h - 1, Math.floor((y * h) / dh)) * w + Math.min(w - 1, Math.floor((x * w) / dw));
    sum[q]! += raw[y * dw + x]! / 65535;
    cnt[q]! += 1;
  }
  for (let q = 0; q < w * h; q++) if (mask[q] && cnt[q]) imageDepth[q] = sum[q]! / cnt[q]!;
}

const erode = (m: Uint8Array, r: number) => {
  let cur = m;
  for (let i = 0; i < r; i++) {
    const next = new Uint8Array(cur.length);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const q = y * w + x;
      next[q] = cur[q]! & cur[q - 1]! & cur[q + 1]! & cur[q - w]! & cur[q + w]!;
    }
    cur = next;
  }
  return cur;
};
const maskIn = erode(mask, ERODE);
const lum = (c: Uint8Array, q: number) => 0.299 * c[4 * q]! + 0.587 * c[4 * q + 1]! + 0.114 * c[4 * q + 2]!;
const gradient = (c: Uint8Array) => {
  const g = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const q = y * w + x;
    const gx = lum(c, q - w + 1) + 2 * lum(c, q + 1) + lum(c, q + w + 1) - lum(c, q - w - 1) - 2 * lum(c, q - 1) - lum(c, q + w - 1);
    const gy = lum(c, q + w - 1) + 2 * lum(c, q + w) + lum(c, q + w + 1) - lum(c, q - w - 1) - 2 * lum(c, q - w) - lum(c, q - w + 1);
    g[q] = Math.hypot(gx, gy);
  }
  return g;
};
const imageGrad = gradient(rgba);

/**
 * Poza: kierunek do kamery c z yaw i pitch (pitch > 0: kamera wyżej), roll wokół osi, skala s (px siatki na jednostkę
 * modelu) i przesunięcie (tx, ty), opcjonalnie perspektywa z odległością D od środka modelu (jednostki modelu).
 */
interface Pose { yaw: number; pitch: number; roll: number; s: number; tx: number; ty: number; D: number }
const rad = Math.PI / 180;
const basis = (p: Pose) => {
  const c: V3 = [Math.sin(p.yaw * rad) * Math.cos(p.pitch * rad), Math.sin(p.pitch * rad), Math.cos(p.yaw * rad) * Math.cos(p.pitch * rad)];
  let r: V3 = [c[2], 0, -c[0]];
  const rl = Math.hypot(...r);
  r = [r[0] / rl, r[1] / rl, r[2] / rl];
  let u: V3 = [c[1] * r[2] - c[2] * r[1], c[2] * r[0] - c[0] * r[2], c[0] * r[1] - c[1] * r[0]];
  const [cr, sr] = [Math.cos(p.roll * rad), Math.sin(p.roll * rad)];
  [r, u] = [[cr * r[0] + sr * u[0], cr * r[1] + sr * u[1], cr * r[2] + sr * u[2]], [cr * u[0] - sr * r[0], cr * u[1] - sr * r[1], cr * u[2] - sr * r[2]]];
  return { r, u, c };
};
const dot = (a: ArrayLike<number>, i: number, b: V3) => a[i]! * b[0] + a[i + 1]! * b[1] + a[i + 2]! * b[2];
const project = (p: Pose) => {
  const { r, u, c } = basis(p);
  const pts: Vec2[] = new Array(n);
  const toward = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const z = dot(P, 3 * i, c);
    const f = p.D > 0 ? p.D / (p.D - z) : 1;
    pts[i] = { x: p.tx + p.s * f * dot(P, 3 * i, r), y: p.ty - p.s * f * dot(P, 3 * i, u) };
    toward[i] = z;
  }
  return { pts, toward };
};

/** Odporna prosta t ≈ a · v + b (3 rundy, próbki w 2.5 · 1.4826 · MAD). */
const robustLine = (v: number[], t: number[]) => {
  let use = v.map((_, i) => i);
  let [a, b, mad] = [0, 0, 0];
  for (let round = 0; round < 3; round++) {
    let [sv, st, svv, svt] = [0, 0, 0, 0];
    for (const i of use) { sv += v[i]!; st += t[i]!; svv += v[i]! * v[i]!; svt += v[i]! * t[i]!; }
    const m = use.length;
    a = (m * svt - sv * st) / (m * svv - sv * sv);
    b = (st - a * sv) / m;
    const res = v.map((x, i) => Math.abs(t[i]! - a * x - b));
    mad = 1.4826 * [...res].sort((x, y) => x - y)[res.length >> 1]!;
    use = use.filter((i) => res[i]! <= 2.5 * mad + 1e-9);
    if (round === 2) use = v.map((_, i) => i).filter((i) => res[i]! <= 2.5 * mad + 1e-9);
  }
  return { a, b, spread: mad, inliers: use.length / v.length };
};
const quantiles = (x: number[]) => {
  const s = [...x].sort((a, b) => a - b);
  const med = s[s.length >> 1]!;
  const mad = 1.4826 * s.map((v) => Math.abs(v - med)).sort((a, b) => a - b)[s.length >> 1]!;
  return Array.from({ length: 99 }, (_, i) => (s[Math.floor(((i + 1) / 100) * (s.length - 1))]! - med) / mad);
};
const imageQuantiles = quantiles([...imageDepth].filter((v, q) => maskIn[q] && !Number.isNaN(v)));

function score(p: Pose) {
  return scoreProjected(project(p));
}
function scoreProjected({ pts, toward }: { pts: Vec2[]; toward: Float32Array }) {
  const target = new Uint8Array(w * h);
  rasterize(pts, model.indices, w, h, target);
  let [both, any] = [0, 0];
  for (let q = 0; q < w * h; q++) { if (mask[q] && target[q]) both++; if (mask[q] || target[q]) any++; }
  const depth = renderDepth(pts, toward, model.indices, w, h);
  const targetIn = erode(target, ERODE);
  const [v, t, all]: number[][] = [[], [], []];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const q = y * w + x;
    if (!targetIn[q]) continue;
    const d = depth[q]!;
    if (Math.max(Math.abs(depth[q - 1]! - d), Math.abs(depth[q + 1]! - d), Math.abs(depth[q - w]! - d), Math.abs(depth[q + w]! - d)) > JUMP) continue;
    all.push(d);
    if (!maskIn[q]) continue;
    v.push(imageDepth[q]!);
    t.push(d);
  }
  const line = robustLine(v, t);
  const tq = quantiles(all);
  const w1 = tq.reduce((s, x, i) => s + Math.abs(x - imageQuantiles[i]!), 0) / tq.length;
  const tex = renderTexture(pts, toward, model.indices, model.uvs!, texture, tw, th, w, h);
  const g = gradient(tex);
  let [sa, sb, saa, sbb, sab, m] = [0, 0, 0, 0, 0, 0];
  for (let q = 0; q < w * h; q++) {
    if (!maskIn[q] || !targetIn[q]) continue;
    const [a, b] = [g[q]!, imageGrad[q]!];
    sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; m++;
  }
  const ncc = (sab - (sa * sb) / m) / Math.sqrt((saa - (sa * sa) / m) * (sbb - (sb * sb) / m));
  return { iou: both / any, depth: line.spread / H64, inliers: line.inliers, a: line.a, b: line.b, w1, ncc, target, depthMap: depth };
}

/** Skala i przesunięcie z obwiedni: najmniejsze kwadraty czterech brzegów sylwetki celu do brzegów maski obrazu. */
const bbox = (m: Uint8Array) => {
  let [x0, x1, y0, y1] = [w, -1, h, -1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return [x0, x1 + 1, y0, y1 + 1] as const;
};
const imageBox = bbox(mask);
function fitBox(p: Pose): Pose {
  let cur = { ...p };
  for (let it = 0; it < 3; it++) {
    const { pts } = project(cur);
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const q of pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const f = (imageBox[1] - imageBox[0] + imageBox[3] - imageBox[2]) / (x1 - x0 + y1 - y0);
    const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    cur = { ...cur, s: cur.s * f, tx: (imageBox[0] + imageBox[1]) / 2 + (cur.tx - cx) * f, ty: (imageBox[2] + imageBox[3]) / 2 + (cur.ty - cy) * f };
  }
  return cur;
}

const fmt = (label: string, p: Pose, s: ReturnType<typeof score>) =>
  `${label.padEnd(22)} yaw ${p.yaw.toFixed(1).padStart(5)} pitch ${p.pitch.toFixed(1).padStart(5)} roll ${p.roll.toFixed(1).padStart(5)} s ${p.s.toFixed(1)} D ${p.D.toFixed(1)} │ IoU ${(100 * s.iou).toFixed(2)} % · głębia ${s.depth.toFixed(2)} h (in ${(100 * s.inliers).toFixed(0)} %) · W1 ${s.w1.toFixed(3)} · NCC ${s.ncc.toFixed(3)}`;

// Rejestracja dziś (`registerSheet`, ortograficznie, front +Z).
const view = registerSheet(P, spec)[0]!;
const start: Pose = { yaw: 0, pitch: 0, roll: 0, s: view.scale * k, tx: (view.pixel[0] - view.plane[0] * view.scale) * k, ty: (view.pixel[1] + view.plane[1] * view.scale) * k, D: 0 };
const s0 = score(start);
if (process.env.DUMP) writeFileSync(join(process.env.DUMP, "registerSheet.gray"), s0.target.map((v) => v * 255));
console.log(fmt("registerSheet", start, s0));
{
  const tb = bbox(s0.target);
  console.log(`  obwiednia celu ${tb.join(", ")} · obrazu ${imageBox.join(", ")} (px siatki ${w}×${h}); boki ${((tb[1] - tb[0]) / (tb[3] - tb[2])).toFixed(3)} wobec ${((imageBox[1] - imageBox[0]) / (imageBox[3] - imageBox[2])).toFixed(3)}`);
}
const boxed = fitBox(start);
console.log(fmt("obwiednia (4 brzegi)", boxed, score(boxed)));

// Przegląd kątów: skala i przesunięcie z obwiedni dla każdej pary.
if (!process.env.NO_SWEEP) {
  const rows: { p: Pose; s: ReturnType<typeof score> }[] = [];
  const PITCH = Array.from({ length: 21 }, (_, i) => -10 + 2.5 * i);
  const YAW = Array.from({ length: 9 }, (_, i) => -8 + 2 * i);
  for (const pitch of PITCH) for (const yaw of YAW) {
    const p = fitBox({ ...start, yaw, pitch });
    rows.push({ p, s: score(p) });
  }
  const table = (name: string, get: (s: ReturnType<typeof score>) => number, better: 1 | -1) => {
    console.log(`\n${name} (wiersze pitch, kolumny yaw ${YAW.join(" ")})`);
    for (const pitch of PITCH) console.log(`${String(pitch).padStart(4)} │ ${YAW.map((yaw) => get(rows.find((r) => r.p.pitch === pitch && r.p.yaw === yaw)!.s).toFixed(3).padStart(6)).join(" ")}`);
    const best = rows.reduce((a, b) => (better * get(b.s) > better * get(a.s) ? b : a));
    console.log(`najlepsze: pitch ${best.p.pitch} yaw ${best.p.yaw}`);
  };
  table("IoU", (s) => s.iou, 1);
  table("głębia, rozrzut w h", (s) => s.depth, -1);
  table("W1 histogramów", (s) => s.w1, -1);
  table("NCC gradientu", (s) => s.ncc, 1);
}

// ICP płaskorzeźby: piksele wnętrza maski na promieniu kamery, głębokość z prostej a · v + b. Najbliższy widoczny
// wierzchołek celu (kubełki), odrzucanie par dalej niż 2.5 · 1.4826 · MAD, podobieństwo Umeyamy, poza z nowej bazy.
function icp(p0: Pose, rounds: number, label: string) {
  let p = { ...p0 };
  const cell = 0.02;
  for (let round = 0; round < rounds; round++) {
    const sc = score(p);
    const { r, u, c } = basis(p);
    const { pts, toward } = project(p);
    // Widoczne wierzchołki celu: głębokość równa mapie głębi w ich pikselu.
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const q = Math.floor(pts[i]!.y) * w + Math.floor(pts[i]!.x);
      if (!(sc.depthMap[q]! - toward[i]! < 0.01)) continue;
      const key = (Math.floor(P[3 * i]! / cell) + 512) * 1048576 + (Math.floor(P[3 * i + 1]! / cell) + 512) * 1024 + Math.floor(P[3 * i + 2]! / cell) + 512;
      let list = grid.get(key);
      if (!list) grid.set(key, (list = []));
      list.push(i);
    }
    const src: V3[] = [];
    const dst: V3[] = [];
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const q = y * w + x;
      if (!maskIn[q] || Number.isNaN(imageDepth[q]!)) continue;
      const z = sc.a * imageDepth[q]! + sc.b;
      const f = p.D > 0 ? (p.D - z) / p.D : 1;
      const [X, Y] = [((x + 0.5 - p.tx) / p.s) * f, ((p.ty - y - 0.5) / p.s) * f];
      const a: V3 = [X * r[0] + Y * u[0] + z * c[0], X * r[1] + Y * u[1] + z * c[1], X * r[2] + Y * u[2] + z * c[2]];
      let best = -1;
      let bestD = Infinity;
      const [gx, gy, gz] = a.map((v) => Math.floor(v / cell) + 512) as V3;
      for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        for (const i of grid.get((gx + dx) * 1048576 + (gy + dy) * 1024 + gz + dz) ?? []) {
          const d = (P[3 * i]! - a[0]) ** 2 + (P[3 * i + 1]! - a[1]) ** 2 + (P[3 * i + 2]! - a[2]) ** 2;
          if (d < bestD) { bestD = d; best = i; }
        }
      }
      if (best < 0) continue;
      src.push(a);
      dst.push([P[3 * best]!, P[3 * best + 1]!, P[3 * best + 2]!]);
    }
    const dist = src.map((a, i) => Math.hypot(a[0] - dst[i]![0], a[1] - dst[i]![1], a[2] - dst[i]![2]));
    const med = [...dist].sort((x, y) => x - y)[dist.length >> 1]!;
    const keep = dist.map((d) => d <= 2.5 * 1.4826 * med);
    const T = umeyama(src.filter((_, i) => keep[i]), dst.filter((_, i) => keep[i]));
    // Nowa poza: baza obrócona przez R, skala obrazu przez s_T, przesunięcie t rozłożone na osie nowej bazy.
    const rot = (v: V3): V3 => [T.R[0]! * v[0] + T.R[1]! * v[1] + T.R[2]! * v[2], T.R[3]! * v[0] + T.R[4]! * v[1] + T.R[5]! * v[2], T.R[6]! * v[0] + T.R[7]! * v[1] + T.R[8]! * v[2]];
    const [r2, u2, c2] = [rot(r), rot(u), rot(c)];
    const s2 = p.s / T.s;
    const pitch = Math.asin(Math.max(-1, Math.min(1, c2[1]))) / rad;
    const yaw = Math.atan2(c2[0], c2[2]) / rad;
    const ref = basis({ ...p, yaw, pitch, roll: 0 });
    const roll = Math.atan2(r2[0] * ref.u[0] + r2[1] * ref.u[1] + r2[2] * ref.u[2], r2[0] * ref.r[0] + r2[1] * ref.r[1] + r2[2] * ref.r[2]) / rad;
    const tr = T.t[0] * r2[0] + T.t[1] * r2[1] + T.t[2] * r2[2];
    const tu = T.t[0] * u2[0] + T.t[1] * u2[1] + T.t[2] * u2[2];
    p = { ...p, yaw, pitch, roll, s: s2, tx: p.tx - tr * s2, ty: p.ty + tu * s2, D: p.D * T.s };
    if (round === rounds - 1 || round % 5 === 0) console.log(`  ICP ${round}: mediana odległości ${(med / H64).toFixed(2)} h, par ${keep.filter(Boolean).length}/${src.length}, skala ${T.s.toFixed(4)}`);
  }
  console.log(fmt(label, p, score(p)));
  return p;
}

/** Podobieństwo dst ≈ s · R · src + t (Umeyama 1991), SVD 3×3 przez Jacobiego na Σᵀ Σ. */
function umeyama(src: V3[], dst: V3[]) {
  const m = src.length;
  const ms = [0, 0, 0], md = [0, 0, 0];
  for (let i = 0; i < m; i++) for (let j = 0; j < 3; j++) { ms[j]! += src[i]![j]! / m; md[j]! += dst[i]![j]! / m; }
  const S = new Array(9).fill(0);
  let vs = 0;
  for (let i = 0; i < m; i++) {
    const a = [src[i]![0] - ms[0]!, src[i]![1] - ms[1]!, src[i]![2] - ms[2]!];
    const b = [dst[i]![0] - md[0]!, dst[i]![1] - md[1]!, dst[i]![2] - md[2]!];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[3 * r + c] += (b[r]! * a[c]!) / m;
    vs += (a[0]! ** 2 + a[1]! ** 2 + a[2]! ** 2) / m;
  }
  const { U, sigma, V } = svd3(S);
  const det = det3(U) * det3(V);
  const d = [1, 1, det < 0 ? -1 : 1];
  const R = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let j = 0; j < 3; j++) R[3 * r + c] += U[3 * r + j]! * d[j]! * V[3 * c + j]!;
  const s = (sigma[0]! * d[0]! + sigma[1]! * d[1]! + sigma[2]! * d[2]!) / vs;
  const t: V3 = [0, 0, 0];
  for (let r = 0; r < 3; r++) t[r] = md[r]! - s * (R[3 * r]! * ms[0]! + R[3 * r + 1]! * ms[1]! + R[3 * r + 2]! * ms[2]!);
  return { R, s, t };
}
const det3 = (M: number[]) => M[0]! * (M[4]! * M[8]! - M[5]! * M[7]!) - M[1]! * (M[3]! * M[8]! - M[5]! * M[6]!) + M[2]! * (M[3]! * M[7]! - M[4]! * M[6]!);
function svd3(A: number[]) {
  // AᵀA = V Σ² Vᵀ (Jacobi), U = A V Σ⁻¹ z ortonormalizacją.
  const B = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let j = 0; j < 3; j++) B[3 * r + c] += A[3 * j + r]! * A[3 * j + c]!;
  const V = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 50; sweep++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
    if (Math.abs(B[3 * p + q]!) < 1e-15) continue;
    const theta = (B[3 * q + q]! - B[3 * p + p]!) / (2 * B[3 * p + q]!);
    const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
    const [cs, sn] = [1 / Math.sqrt(t * t + 1), t / Math.sqrt(t * t + 1)];
    for (let k2 = 0; k2 < 3; k2++) {
      const [bp, bq] = [B[3 * k2 + p]!, B[3 * k2 + q]!];
      B[3 * k2 + p] = cs * bp - sn * bq; B[3 * k2 + q] = sn * bp + cs * bq;
    }
    for (let k2 = 0; k2 < 3; k2++) {
      const [bp, bq] = [B[3 * p + k2]!, B[3 * q + k2]!];
      B[3 * p + k2] = cs * bp - sn * bq; B[3 * q + k2] = sn * bp + cs * bq;
    }
    for (let k2 = 0; k2 < 3; k2++) {
      const [vp, vq] = [V[3 * k2 + p]!, V[3 * k2 + q]!];
      V[3 * k2 + p] = cs * vp - sn * vq; V[3 * k2 + q] = sn * vp + cs * vq;
    }
  }
  const order = [0, 1, 2].sort((a, b) => B[4 * b]! - B[4 * a]!);
  const sigma = order.map((i) => Math.sqrt(Math.max(0, B[4 * i]!)));
  const Vs = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) Vs[3 * r + c] = V[3 * r + order[c]!]!;
  const U = new Array(9).fill(0);
  for (let c = 0; c < 3; c++) {
    const col = [0, 1, 2].map((r) => A[3 * r]! * Vs[c]! + A[3 * r + 1]! * Vs[3 + c]! + A[3 * r + 2]! * Vs[6 + c]!);
    for (let j = 0; j < c; j++) {
      const d = col[0]! * U[j]! + col[1]! * U[3 + j]! + col[2]! * U[6 + j]!;
      for (let r = 0; r < 3; r++) col[r]! -= d * U[3 * r + j]!;
    }
    let l = Math.hypot(...col);
    if (l < 1e-12) {
      const a = [U[1]! * U[5]! - U[2]! * U[4]!, U[2]! * U[3]! - U[0]! * U[5]!, U[0]! * U[4]! - U[1]! * U[3]!];
      for (let r = 0; r < 3; r++) col[r] = a[r]!;
      l = Math.hypot(...col);
    }
    for (let r = 0; r < 3; r++) U[3 * r + c] = col[r]! / l;
  }
  return { U, sigma, V: Vs };
}

const ROUNDS = Number(process.env.ICP ?? 20);
console.log("\nICP ortograficznie, start z registerSheet");
icp(start, ROUNDS, "ICP orto");
const fov = Number(fovArg ?? 0);
if (fov > 0) {
  // Perspektywa: ogniskowa z kąta na szerokość obrazu, odległość D = ogniskowa / skala.
  const focal = W / 2 / Math.tan((fov * rad) / 2);
  console.log(`\nICP z perspektywą ${fov}°, start z registerSheet`);
  icp({ ...start, D: (focal * k) / start.s }, ROUNDS, "ICP perspektywa");
}

// ICP metryczny: płaskorzeźba z samej głębi Depth Pro (metrycznej, odległość NEAR–FAR z percentyli 1–99 % w
// `depth-pro.py`) i kąta widzenia, w układzie kamery (X w prawo, Y w górę, kamera patrzy w −Z jak front). Szukane
// podobieństwo p_świat = s · R · p_kamera + t do widocznych wierzchołków celu; start: R = I, skala z szerokości.
const NEAR = Number(process.env.NEAR ?? 1.43);
const FAR = Number(process.env.FAR ?? 1.95);
if (fov > 0) {
  const focal = W / 2 / Math.tan((fov * rad) / 2);
  const cloud: V3[] = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const q = y * w + x;
    if (!maskIn[q] || Number.isNaN(imageDepth[q]!)) continue;
    const d = FAR - imageDepth[q]! * (FAR - NEAR);
    const [X, Y] = [((x + 0.5) / k - W / 2) * (d / focal), -((y + 0.5) / k - H / 2) * (d / focal)];
    cloud.push([X, Y, -d]);
  }
  const mean = (a: V3[]) => a.reduce((m, v) => [m[0] + v[0] / a.length, m[1] + v[1] / a.length, m[2] + v[2] / a.length] as V3, [0, 0, 0] as V3);
  const apply = (T: { R: number[]; s: number; t: V3 }, v: V3): V3 => [0, 1, 2].map((r) => T.s * (T.R[3 * r]! * v[0] + T.R[3 * r + 1]! * v[1] + T.R[3 * r + 2]! * v[2]) + T.t[r]!) as V3;
  // Rzut celu kamerą T: piksel siatki pracy i głębokość ku kamerze w jednostkach modelu.
  const pinhole = (T: { R: number[]; s: number; t: V3 }) => {
    const pts: Vec2[] = new Array(n);
    const toward = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = [P[3 * i]! - T.t[0], P[3 * i + 1]! - T.t[1], P[3 * i + 2]! - T.t[2]];
      const X = (T.R[0]! * d[0]! + T.R[3]! * d[1]! + T.R[6]! * d[2]!) / T.s;
      const Y = (T.R[1]! * d[0]! + T.R[4]! * d[1]! + T.R[7]! * d[2]!) / T.s;
      const Z = (T.R[2]! * d[0]! + T.R[5]! * d[1]! + T.R[8]! * d[2]!) / T.s;
      pts[i] = { x: (W / 2 + (focal * X) / -Z) * k, y: (H / 2 - (focal * Y) / -Z) * k };
      toward[i] = Z * T.s;
    }
    return { pts, toward };
  };
  const angles = (T: { R: number[] }) => {
    const c: V3 = [T.R[2]!, T.R[5]!, T.R[8]!];
    const pitch = Math.asin(Math.max(-1, Math.min(1, c[1]))) / rad;
    const yaw = Math.atan2(c[0], c[2]) / rad;
    const ref = basis({ yaw, pitch, roll: 0, s: 1, tx: 0, ty: 0, D: 0 });
    const r: V3 = [T.R[0]!, T.R[3]!, T.R[6]!];
    const roll = Math.atan2(r[0] * ref.u[0] + r[1] * ref.u[1] + r[2] * ref.u[2], r[0] * ref.r[0] + r[1] * ref.r[1] + r[2] * ref.r[2]) / rad;
    return { yaw, pitch, roll };
  };
  const report = (label: string, T: { R: number[]; s: number; t: V3 }) => {
    const a = angles(T);
    const sc = scoreProjected(pinhole(T));
    const camDist = Math.hypot(...T.t);
    console.log(`${label.padEnd(22)} yaw ${a.yaw.toFixed(1).padStart(5)} pitch ${a.pitch.toFixed(1).padStart(5)} roll ${a.roll.toFixed(1).padStart(5)} kamera ${camDist.toFixed(2)} │ IoU ${(100 * sc.iou).toFixed(2)} % · głębia ${sc.depth.toFixed(2)} h (in ${(100 * sc.inliers).toFixed(0)} %, a ${sc.a.toFixed(2)}) · W1 ${sc.w1.toFixed(3)} · NCC ${sc.ncc.toFixed(3)}`);
  };
  for (const startPitch of (process.env.STARTS ?? "0,15,30").split(",").map(Number)) {
    // Start: kamera obrócona o pitch, skala z szerokości chmury do szerokości celu, środki na siebie.
    const b = basis({ yaw: 0, pitch: startPitch, roll: 0, s: 1, tx: 0, ty: 0, D: 0 });
    let T = { R: [b.r[0], b.u[0], b.c[0], b.r[1], b.u[1], b.c[1], b.r[2], b.u[2], b.c[2]], s: 1, t: [0, 0, 0] as V3 };
    let [xMin, xMax] = [Infinity, -Infinity];
    for (const v of cloud) [xMin, xMax] = [Math.min(xMin, v[0]), Math.max(xMax, v[0])];
    let [mMin, mMax] = [Infinity, -Infinity];
    for (let i = 0; i < n; i++) [mMin, mMax] = [Math.min(mMin, P[3 * i]!), Math.max(mMax, P[3 * i]!)];
    T.s = (mMax - mMin) / (xMax - xMin);
    const cm = mean(cloud.map((v) => apply({ ...T, t: [0, 0, 0] }, v)));
    T.t = [-cm[0], -cm[1], -cm[2]];
    console.log(`\nICP metryczny ${fov}°, start pitch ${startPitch}°`);
    report("start", T);
    const cell = 0.02;
    for (let round = 0; round < ROUNDS; round++) {
      // Widoczne wierzchołki z bieżącej kamery.
      const proj = pinhole(T);
      const depthMap = renderDepth(proj.pts, proj.toward, model.indices, w, h);
      const grid = new Map<number, number[]>();
      for (let i = 0; i < n; i++) {
        const q = Math.floor(proj.pts[i]!.y) * w + Math.floor(proj.pts[i]!.x);
        if (!(depthMap[q]! - proj.toward[i]! < 0.01)) continue;
        const key = (Math.floor(P[3 * i]! / cell) + 512) * 1048576 + (Math.floor(P[3 * i + 1]! / cell) + 512) * 1024 + Math.floor(P[3 * i + 2]! / cell) + 512;
        let list = grid.get(key);
        if (!list) grid.set(key, (list = []));
        list.push(i);
      }
      const src: V3[] = [], dst: V3[] = [];
      for (const v of cloud) {
        const a = apply(T, v);
        const [gx, gy, gz] = a.map((x) => Math.floor(x / cell) + 512) as V3;
        let best = -1, bestD = Infinity;
        for (let dz = -3; dz <= 3; dz++) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          for (const i of grid.get((gx + dx) * 1048576 + (gy + dy) * 1024 + gz + dz) ?? []) {
            const d = (P[3 * i]! - a[0]) ** 2 + (P[3 * i + 1]! - a[1]) ** 2 + (P[3 * i + 2]! - a[2]) ** 2;
            if (d < bestD) { bestD = d; best = i; }
          }
        }
        if (best < 0) continue;
        src.push(v);
        dst.push([P[3 * best]!, P[3 * best + 1]!, P[3 * best + 2]!]);
      }
      const dist = src.map((v, i) => { const a = apply(T, v); return Math.hypot(a[0] - dst[i]![0], a[1] - dst[i]![1], a[2] - dst[i]![2]); });
      const med = [...dist].sort((x, y) => x - y)[dist.length >> 1]!;
      const keep = dist.map((d) => d <= 2.5 * 1.4826 * med);
      const U = umeyama(src.filter((_, i) => keep[i]), dst.filter((_, i) => keep[i]));
      T = { R: U.R, s: U.s, t: U.t };
      if (round % 5 === 0 || round === ROUNDS - 1) console.log(`  ICP ${round}: mediana ${(med / H64).toFixed(2)} h, par ${keep.filter(Boolean).length}/${cloud.length}`);
    }
    report(`ICP metryczny`, T);
  }
}

// Spadek po IoU od pozy z przeglądu (REFINE="pitch,yaw"): yaw, pitch, roll, skala, przesunięcie, z perspektywą lub bez.
if (process.env.REFINE) {
  const [pitch0, yaw0] = process.env.REFINE.split(",").map(Number) as [number, number];
  const descend = (p0: Pose, label: string) => {
    let best = fitBox(p0);
    let bestIou = score(best).iou;
    const keys = ["yaw", "pitch", "roll", "s", "tx", "ty"] as const;
    const steps = { yaw: 2, pitch: 2, roll: 1, s: best.s * 0.02, tx: 4, ty: 4 };
    for (let round = 0; round < 4; round++) {
      let improved = true;
      while (improved) {
        improved = false;
        for (const key of keys) for (const sign of [-1, 1]) {
          const p = { ...best, [key]: best[key] + (sign * steps[key]) / 2 ** round };
          const iou = score(p).iou;
          if (iou > bestIou) [best, bestIou, improved] = [p, iou, true];
        }
      }
    }
    const sc = score(best);
    console.log(fmt(label, best, sc));
    if (process.env.DUMP) writeFileSync(join(process.env.DUMP, `${label.replace(/[^a-z0-9]/gi, "_")}.gray`), sc.target.map((v) => v * 255));
  };
  descend({ ...start, pitch: pitch0, yaw: yaw0 }, "spadek IoU orto");
  if (fov > 0) {
    const focal = W / 2 / Math.tan((fov * rad) / 2);
    const p = fitBox({ ...start, pitch: pitch0, yaw: yaw0 });
    descend({ ...p, D: (focal * k) / p.s }, `spadek IoU ${fov}°`);
  }
}
