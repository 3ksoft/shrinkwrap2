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
 * 4. wypiekanie: odkształcona siatka z UV z pozycji przed odkształceniem rysuje obraz i głębię od nowa →
 *    `<model>_aligned.png`, `<model>_aligned_depth.bin`; `sheet.json` wskazuje na nie, oryginały w `alignedFrom`.
 *
 *   bun align.ts out/patrolman/patrolman.sheet.json out/patrolman/patrolman.glb
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseModel } from "../gui/src/mesh";
import { registerSheet, sheetPixel, type SheetSpec } from "../gui/src/sheet";
import { MAGICK } from "./alpha";
import { meshFromMask, type Mesh2d, type Vec2 } from "./mesh2d";

const WORK = 1024;
const SPACING = 6;
const ITERATIONS = 800;
const MATCH_EVERY = 10;
const PULL = 0.3;
const EDGE = 0.3;
const AREA = 0.3;
const REACH = 48;
const CELL = 8;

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
export function alignMesh(imageMask: Uint8Array, targetMask: Uint8Array, w: number, h: number) {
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
  const mesh: Mesh2d = meshFromMask(imageMask, w, h, SPACING, 0.75);
  const rest = mesh.points.map((p) => ({ ...p }));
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
  for (let it = 0; it < ITERATIONS; it++) {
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
  return { indices: mesh.indices, rest, x, flipped };
}

/**
 * Wypiekanie w siatce `ow`×`oh`: trójkąty odkształconej siatki (pozycje `x` w siatce pracy `w`×`h`), piksel bierze
 * dwuliniowo wartość źródła `sw`×`sh` w punkcie z pozycji przed odkształceniem; poza siatką `empty`.
 */
export function bake(aligned: ReturnType<typeof alignMesh>, w: number, h: number, source: Float32Array, sw: number, sh: number, channels: number, ow: number, oh: number, empty: number[]) {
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
  const [specPath, modelPath] = process.argv.slice(2);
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
  const started = performance.now();
  const aligned = alignMesh(imageMask, targetMask, w, h);
  const meshMask = new Uint8Array(w * h);
  rasterize(aligned.x, aligned.indices, w, h, meshMask);
  console.log(`po: ${formatCoverage(coverage(meshMask, targetMask))} · siatka ${aligned.x.length} wierzchołków, ${aligned.indices.length / 3} trójkątów, odwrócone ${aligned.flipped}, ${((performance.now() - started) / 1000).toFixed(1)} s`);

  // Nazwy od modelu: ten sam obraz wyrównuje się inaczej do każdego modelu (TRELLIS.2, Pixal3D).
  const stem = basename(specPath, ".sheet.json");
  const alignedImage = `${stem}_aligned.png`;
  const rgba = Float32Array.from(new Uint8Array(run(join(dir, sourceImage), "-depth", "8", "rgba:-")));
  const baked = bake(aligned, w, h, rgba, W, H, 4, W, H, [0, 0, 0, 0]);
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
