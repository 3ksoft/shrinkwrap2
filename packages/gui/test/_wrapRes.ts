// Jak ciasno owija folia przy różnych rozdzielczościach: ustawienia GUI (parametry w % rozmiaru modelu), dokładna
// odległość od celu na CPU (wierzchołki i środki trójkątów), w % rozmiaru modelu i w h. Mediana z N budów.
//
//   bun test/_wrapRes.ts slan/7_agent_f.glb 64,128,256          # EDGE=0 wyłącza offset na krawędź, N=3 budowy
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { normalizeToUnitCube, parseModel } from "../src/mesh";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const [model = "slan/7_agent_f.glb", resArg = "64,128,256"] = process.argv.slice(2);
const env = (k: string, d: string) => process.env[k] ?? d;
const runs = Number(env("N", "1"));
const pct = (p: number, r: number) => (p / 100) * (r - 8);

const file = resolve(import.meta.dir, "../public/models", model);
const mesh = parseModel(file, readFileSync(file).buffer as ArrayBuffer);
// ROT=1: cel obrócony o 0.4 rad wokół (1, 2, 3) jak w engine/test/crease.ts (granie na skos kratki), znów w [-1, 1]³.
if (env("ROT", "0") === "1") {
  const [x, y, z] = [1, 2, 3].map((c) => c / Math.hypot(1, 2, 3)) as [number, number, number];
  const c = Math.cos(0.4);
  const s = Math.sin(0.4);
  const t = 1 - c;
  const m = [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const v = [p[i]!, p[i + 1]!, p[i + 2]!];
    for (let k = 0; k < 3; k++) p[i + k] = m[k]![0]! * v[0]! + m[k]![1]! * v[1]! + m[k]![2]! * v[2]!;
  }
  mesh.positions = normalizeToUnitCube(p);
}
const sw = await createEngine();
sw.loadTarget(mesh);
sw.setMud(env("MUD", "views") as "flood" | "views");
sw.setNarrow(true);
sw.setAdaptive(env("ADAPTIVE", "1") === "1");
sw.setWrap(true);
sw.setPullEdge(env("EDGE", "1") === "1");
sw.setCrease(true);
sw.setRelax(true);
sw.setCollapse(true);
sw.setMap(env("MAP", "1") === "1");
sw.setMembrane(env("MEMBRANE", "1") === "1");
sw.setHold(env("HOLD", "0") === "1");
sw.setRepair(Number(env("REPAIR", "128")));
sw.setSimplify(env("SIMPLIFY", "1") === "1");
sw.setFlip(true);
sw.setFaceBias(0);
sw.setVisibilityThreshold(0);
sw.setCut(null);
await sw.analyzeTarget();

// Kubełki trójkątów celu do dokładnej odległości punkt–trójkąt.
const P = mesh.positions;
const I = mesh.indices;
const CELL = 0.02;
const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
const bins = new Map<string, number[]>();
for (let t = 0; t < I.length / 3; t++) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 3; k++) {
    const v = I[3 * t + k]!;
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, P[3 * v + a]!);
      hi[a] = Math.max(hi[a]!, P[3 * v + a]!);
    }
  }
  const l = lo.map((x) => Math.floor(x / CELL));
  const h = hi.map((x) => Math.floor(x / CELL));
  for (let x = l[0]!; x <= h[0]!; x++)
    for (let y = l[1]!; y <= h[1]!; y++)
      for (let z = l[2]!; z <= h[2]!; z++) {
        const k = key(x, y, z);
        let list = bins.get(k);
        if (!list) bins.set(k, (list = []));
        list.push(t);
      }
}

function closest(p: number[], a: number[], b: number[], c: number[]): number {
  const sub = (u: number[], v: number[]) => [u[0]! - v[0]!, u[1]! - v[1]!, u[2]! - v[2]!];
  const dot = (u: number[], v: number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  const at = (q: number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return at([a[0]! + v * ab[0]!, a[1]! + v * ab[1]!, a[2]! + v * ab[2]!]);
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return at([a[0]! + w * ac[0]!, a[1]! + w * ac[1]!, a[2]! + w * ac[2]!]);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at([b[0]! + w * (c[0]! - b[0]!), b[1]! + w * (c[1]! - b[1]!), b[2]! + w * (c[2]! - b[2]!)]);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return at([a[0]! + ab[0]! * v + ac[0]! * w, a[1]! + ab[1]! * v + ac[1]! * w, a[2]! + ab[2]! * v + ac[2]! * w]);
}

const vert = (i: number) => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!];
function distance(p: number[]): number {
  const g = p.map((x) => Math.floor(x / CELL));
  let best = Infinity;
  for (let ring = 0; ring < 40; ring++) {
    for (let x = -ring; x <= ring; x++)
      for (let y = -ring; y <= ring; y++)
        for (let z = -ring; z <= ring; z++) {
          if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== ring) continue;
          const list = bins.get(key(g[0]! + x, g[1]! + y, g[2]! + z));
          if (!list) continue;
          for (const t of list) best = Math.min(best, closest(p, vert(I[3 * t]!), vert(I[3 * t + 1]!), vert(I[3 * t + 2]!)));
        }
    if (best <= ring * CELL) break;
  }
  return best;
}

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};
const median = (xs: number[]) => quantile(xs, 0.5);

for (const res of resArg.split(",").map(Number)) {
  const h = 2 / (res - 8);
  sw.setPull(env("PULL", "0.02") === "off" ? null : pct(Number(env("PULL", "0.02")), res));
  sw.setAdaptTolerance(pct(Number(env("TOL", "0.1")), res));
  sw.setMinFeature(1);
  sw.setTunnel(0);
  sw.setCarveDepth(pct(25, res));
  sw.setSmooth(Math.round(pct(6, res)));
  const rows: number[][] = [];
  for (let run = 0; run < runs; run++) {
    const s = await sw.buildFoil(res);
    const foil = await sw.readFoil();
    const fp = foil.positions;
    const fi = foil.indices;
    const vd: number[] = [];
    for (let i = 0; i < fp.length / 3; i++) vd.push(distance([fp[3 * i]!, fp[3 * i + 1]!, fp[3 * i + 2]!]));
    const td: number[] = [];
    for (let t = 0; t < fi.length / 3; t++) {
      const c = [0, 1, 2].map((a) => (fp[3 * fi[3 * t]! + a]! + fp[3 * fi[3 * t + 1]! + a]! + fp[3 * fi[3 * t + 2]! + a]!) / 3);
      td.push(distance(c));
    }
    let edge = 0;
    for (let t = 0; t < fi.length / 3; t++) {
      const a = fi[3 * t]!;
      const b = fi[3 * t + 1]!;
      edge += Math.hypot(fp[3 * a]! - fp[3 * b]!, fp[3 * a + 1]! - fp[3 * b + 1]!, fp[3 * a + 2]! - fp[3 * b + 2]!);
    }
    edge /= fi.length / 3;
    rows.push([
      s.vertCount, median(vd), quantile(vd, 0.9), Math.max(...vd), median(td), quantile(td, 0.9), edge,
      s.check.intersections, s.check.flipped, s.check.needles, s.gap.mean * h, s.gap.max * h, s.gap.unreached, s.check.sharpFolds, s.repaired,
    ]);
  }
  if (env("HIST", "0") === "1") {
    // Rozkład odległości wierzchołków ostatniej budowy (w h) i wysokość (y) wierzchołków dalszych niż 0.1 h.
    const foil = await sw.readFoil();
    const fp = foil.positions;
    const edges = [0.05, 0.1, 0.2, 0.375, 0.5, 0.65, 0.75, 1, 1.5, 3, Infinity];
    const counts = edges.map(() => 0);
    const far: number[] = [];
    for (let i = 0; i < fp.length / 3; i++) {
      const d = distance([fp[3 * i]!, fp[3 * i + 1]!, fp[3 * i + 2]!]) / h;
      counts[edges.findIndex((e) => d < e)]!++;
      if (d > 0.1) far.push(fp[3 * i + 1]!);
    }
    console.log(`  dist/h histogram (<${edges.join(", <")}): ${counts.join(" ")}`);
    far.sort((a, b) => a - b);
    if (far.length) console.log(`  far (>0.1 h) y: p10 ${quantile(far, 0.1).toFixed(3)} med ${median(far).toFixed(3)} p90 ${quantile(far, 0.9).toFixed(3)}  (target y range ${Math.min(...Array.from(P).filter((_, k) => k % 3 === 1)).toFixed(3)}…${Math.max(...Array.from(P).filter((_, k) => k % 3 === 1)).toFixed(3)})`);
  }
  const m = rows[0]!.map((_, k) => median(rows.map((r) => r[k]!)));
  const p = (d: number) => `${((d / 2) * 100).toFixed(3)}% ${(d / h).toFixed(2)}h`;
  console.log(
    `res ${res}  V ${m[0]}  vert med ${p(m[1]!)}  p90 ${p(m[2]!)}  max ${p(m[3]!)} | tri centre med ${p(m[4]!)}  p90 ${p(m[5]!)}  | edge ${p(m[6]!)}  int ${m[7]} flip ${m[8]} needles ${m[9]} sharp ${m[13]} repaired ${m[14]} | gap mean ${p(m[10]!)} max ${p(m[11]!)} unreached ${m[12]}`,
  );
}
process.exit(0);
