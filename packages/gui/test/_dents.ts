// Wklęśnięcia i czapeczki w wyeksportowanej folii: wysokość wierzchołka nad płaszczyzną pierścienia sąsiadów (w h,
// ujemna = wklęśnięcie względem normalnej na zewnątrz) i odległość od celu wierzchołka i mediany sąsiadów.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseModel } from "../src/mesh";
type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));
function closest(p: V, a: V, b: V, c: V): V {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, mul(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, mul(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, mul(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  return add(a, add(mul(ab, vb * den), mul(ac, vc * den)));
}
const [foilFile, targetName, resArg, focusArg] = process.argv.slice(2) as [string, string, string, string | undefined];
const res = Number(resArg);
const h = (2 + 2e-9) / (res - 8);
const tfile = resolve(import.meta.dir, "../public/models", targetName);
const target = parseModel(tfile, readFileSync(tfile).buffer as ArrayBuffer);
const verts: V[] = [], tris: number[][] = [];
for (const line of readFileSync(foilFile, "utf8").split("\n")) {
  const w = line.trim().split(/\s+/);
  if (w[0] === "v") verts.push([+w[1]!, +w[2]!, +w[3]!]);
  if (w[0] === "f") tris.push(w.slice(1).map((s) => parseInt(s) - 1));
}
const tp = target.positions, ti = target.indices;
const TT: V[][] = []; for (let i = 0; i < ti.length; i += 3) TT.push([0, 1, 2].map((k) => [tp[3 * ti[i + k]!]!, tp[3 * ti[i + k]! + 1]!, tp[3 * ti[i + k]! + 2]!] as V));
const B = 2 * h, lo: V = [-1.2, -1.2, -1.2];
const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
const bins = new Map<string, number[]>();
TT.forEach((x, i) => { const a = [0, 1, 2].map((k) => Math.floor((Math.min(x[0]![k]!, x[1]![k]!, x[2]![k]!) - lo[k]!) / B)), b = [0, 1, 2].map((k) => Math.floor((Math.max(x[0]![k]!, x[1]![k]!, x[2]![k]!) - lo[k]!) / B)); for (let X = a[0]!; X <= b[0]!; X++) for (let Y = a[1]!; Y <= b[1]!; Y++) for (let Z = a[2]!; Z <= b[2]!; Z++) (bins.get(key(X, Y, Z)) ?? bins.set(key(X, Y, Z), []).get(key(X, Y, Z))!).push(i); });
const targetDist = (p: V) => {
  const c = [0, 1, 2].map((k) => Math.floor((p[k]! - lo[k]!) / B));
  let best = Infinity;
  for (let r = 0; r < 40; r++) {
    if (Math.sqrt(best) < (r - 1) * B) break;
    for (let X = c[0]! - r; X <= c[0]! + r; X++) for (let Y = c[1]! - r; Y <= c[1]! + r; Y++) for (let Z = c[2]! - r; Z <= c[2]! + r; Z++) {
      if (Math.max(Math.abs(X - c[0]!), Math.abs(Y - c[1]!), Math.abs(Z - c[2]!)) !== r) continue;
      for (const i of bins.get(key(X, Y, Z)) ?? []) { const x = TT[i]!; const q = closest(p, x[0]!, x[1]!, x[2]!); const d = dot(sub(p, q), sub(p, q)); if (d < best) best = d; }
    }
  }
  return Math.sqrt(best) / h;
};
const nv = verts.length;
const fan: number[][] = Array.from({ length: nv }, () => []);
const nbr: Set<number>[] = Array.from({ length: nv }, () => new Set());
tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { fan[t[k]!]!.push(i); nbr[t[k]!]!.add(t[(k + 1) % 3]!); nbr[t[(k + 1) % 3]!]!.add(t[k]!); } });
const triN = (t: number) => { const p = tris[t]!.map((i) => verts[i]!); return cross(sub(p[1]!, p[0]!), sub(p[2]!, p[0]!)); };
// Wysokość nad płaszczyzną pierścienia: środek sąsiadów, normalna = suma normalnych (z polem) wachlarza.
const height = (v: number) => {
  const ring = [...nbr[v]!];
  const c = mul(ring.reduce((s, w) => add(s, verts[w]!), [0, 0, 0] as V), 1 / ring.length);
  const n = fan[v]!.reduce((s, t) => add(s, triN(t)), [0, 0, 0] as V);
  return dot(sub(verts[v]!, c), mul(n, 1 / (len(n) || 1))) / h;
};
const rows = Array.from({ length: nv }, (_, v) => ({ v, hgt: height(v) }));
const describe = (v: number) => {
  const d = targetDist(verts[v]!);
  const ds = [...nbr[v]!].map((w) => targetDist(verts[w]!)).sort((a, b) => a - b);
  let worst = 1; for (const t of fan[v]!) for (const u of fan[v]!) if (u > t) worst = Math.min(worst, dot(triN(t), triN(u)) / (len(triN(t)) * len(triN(u)) || 1));
  return `v ${v}: wysokość nad pierścieniem ${height(v).toFixed(2)} h, odległość od celu ${d.toFixed(2)} h, sąsiedzi ${ds.map((x) => x.toFixed(2)).join(" ")} h, stopień ${nbr[v]!.size}, najostrzejsze załamanie w wachlarzu ${(Math.acos(Math.max(-1, Math.min(1, worst))) * 180 / Math.PI).toFixed(0)}°`;
};
if (focusArg) console.log(describe(Number(focusArg)));
rows.sort((a, b) => a.hgt - b.hgt);
const thr = Number(process.env.DENT ?? 0.5);
console.log(`wklęśnięcia (wysokość < −${thr} h): ${rows.filter((r) => r.hgt < -thr).length}; czapeczki (> ${thr} h): ${rows.filter((r) => r.hgt > thr).length}; wierzchołków ${nv}`);
for (const r of rows.slice(0, 8)) console.log("  " + describe(r.v));
console.log("największe czapeczki:");
for (const r of rows.slice(-5).reverse()) console.log("  " + describe(r.v));
