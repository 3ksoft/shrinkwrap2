// Płetwy folii: trójkąty z pokryciem 0 przy ostrym załamaniu (> 150°). Odległość ich wierzchołków od celu w h.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";
Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });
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
const name = process.argv[2] ?? "slanprops/7_boiler.glb";
const res = Number(process.argv[3] ?? 128);
const sw = await createEngine();
const file = resolve(import.meta.dir, "../public/models", name);
const mesh = parseModel(file, readFileSync(file).buffer as ArrayBuffer);
sw.loadTarget(mesh);
sw.setAdaptive(true); sw.setPull(Number(process.env.PULL ?? 0.1)); sw.setWrap(true); sw.setCollapse(true); sw.setSimplify(true); sw.setRepair(8);
sw.setAdaptTolerance(Number(process.env.TOL ?? 64)); sw.setVisibilityThreshold(Number(process.env.THRESHOLD ?? 0.01));
await sw.analyzeTarget();
const s = await sw.buildFoil(res);
const h = s.h;
const foil = await sw.readFoil();
const nt = foil.indices.length / 3;
const cover = ((await sw.resources.foilCover.readback({ dropIfBusy: false, count: nt })) as number[]).map((u) => new Float32Array(new Uint32Array([u]).buffer)[0]!);
const verts = (await sw.resources.verts.readback({ dropIfBusy: false, count: foil.positions.length / 3 })) as { invMass: number }[];
const P = (i: number): V => [foil.positions[3 * i]!, foil.positions[3 * i + 1]!, foil.positions[3 * i + 2]!];
const T = (t: number) => [foil.indices[3 * t]!, foil.indices[3 * t + 1]!, foil.indices[3 * t + 2]!];
const normal = (t: number) => { const p = T(t).map(P); const n = cross(sub(p[1]!, p[0]!), sub(p[2]!, p[0]!)); return mul(n, 1 / (len(n) || 1)); };
const et = new Map<string, number[]>();
for (let t = 0; t < nt; t++) { const x = T(t); for (let k = 0; k < 3; k++) { const a = x[k]!, b = x[(k + 1) % 3]!; const kk = a < b ? `${a},${b}` : `${b},${a}`; (et.get(kk) ?? et.set(kk, []).get(kk)!).push(t); } }
const fin = new Set<number>();
for (const l of et.values()) if (l.length === 2 && dot(normal(l[0]!), normal(l[1]!)) < Math.cos((Number(process.env.FOLD ?? 150) * Math.PI) / 180) && cover[l[0]!]! < Number(process.env.COVER ?? 1e-9) && cover[l[1]!]! < Number(process.env.COVER ?? 1e-9)) { fin.add(l[0]!); fin.add(l[1]!); }
const fv = new Set<number>(); for (const t of fin) for (const v of T(t)) fv.add(v);
// najbliższy punkt celu: siatka kubełków celu
const tp = mesh.positions, ti = mesh.indices;
const TT: V[][] = []; for (let i = 0; i < ti.length; i += 3) TT.push([0, 1, 2].map((k) => [tp[3 * ti[i + k]!]!, tp[3 * ti[i + k]! + 1]!, tp[3 * ti[i + k]! + 2]!] as V));
const dists: number[] = []; let held = 0;
for (const v of fv) {
  const p = P(v); let best = Infinity;
  for (const x of TT) { const lo = [0, 1, 2].map((k) => Math.min(x[0]![k]!, x[1]![k]!, x[2]![k]!)), hi = [0, 1, 2].map((k) => Math.max(x[0]![k]!, x[1]![k]!, x[2]![k]!));
    let dd = 0; for (let k = 0; k < 3; k++) { const g = Math.max(lo[k]! - p[k]!, 0, p[k]! - hi[k]!); dd += g * g; } if (dd >= best) continue;
    const q = closest(p, x[0]!, x[1]!, x[2]!); const d = dot(sub(p, q), sub(p, q)); if (d < best) best = d; }
  dists.push(Math.sqrt(best) / h); if (verts[v]!.invMass === 0) held++;
}
dists.sort((a, b) => a - b);
const q = (f: number) => dists[Math.floor(f * (dists.length - 1))]?.toFixed(2);
const area = [...fin].reduce((s2, t) => { const p = T(t).map(P); return s2 + 0.5 * len(cross(sub(p[1]!, p[0]!), sub(p[2]!, p[0]!))); }, 0);
console.log(`${name} res ${res} ${process.env.MUD ?? "flood"}: płetwy ${fin.size} trójkątów (pole ${(area / h / h).toFixed(0)} h²), ${fv.size} wierzchołków, bez masy ${held}; odległość od celu (h) p10 ${q(0.1)} p50 ${q(0.5)} p90 ${q(0.9)} max ${q(1)}`);
process.exit(0);
