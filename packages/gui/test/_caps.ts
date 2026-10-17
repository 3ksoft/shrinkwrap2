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
sw.setAdaptive(true); sw.setPull(Number(process.env.PULL ?? 0.1)); sw.setWrap(true); sw.setCollapse(true); sw.setSimplify(process.env.SIMPLIFY !== "0"); sw.setRepair(Number(process.env.ROUNDS ?? 8));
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
// Najbliższy punkt celu przez kubełki trójkątów celu (bok 2 h), pierścienie aż do pewnego minimum.
const tp = mesh.positions, ti = mesh.indices;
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
const nv = foil.positions.length / 3;
const nbr: Set<number>[] = Array.from({ length: nv }, () => new Set());
const fan: number[][] = Array.from({ length: nv }, () => []);
for (let t = 0; t < nt; t++) { const x = T(t); for (let k = 0; k < 3; k++) { nbr[x[k]!]!.add(x[(k + 1) % 3]!); nbr[x[(k + 1) % 3]!]!.add(x[k]!); fan[x[k]!]!.push(t); } }
const D = Array.from({ length: nv }, (_, v) => targetDist(P(v)));
const caps: string[] = [];
let count = 0, heldCaps = 0, settleable = 0;
for (let v = 0; v < nv; v++) {
  const ds = [...nbr[v]!].map((w) => D[w]!).sort((a, b) => a - b);
  const med = ds[ds.length >> 1]!;
  if (D[v]! - med < Number(process.env.CAP ?? 0.5)) continue;
  if (Math.max(...fan[v]!.map((t) => cover[t]!)) >= Number(process.env.FANCOVER ?? 1e9)) continue;
  count++;
  const held = verts[v]!.invMass === 0;
  const mobile = [...nbr[v]!].filter((w) => verts[w]!.invMass > 0).length;
  if (held) heldCaps++;
  if (held && 2 * mobile >= nbr[v]!.size) settleable++;
  const fanCover = Math.max(...fan[v]!.map((t) => cover[t]!));
  if (caps.length < 15) caps.push(`  v ${v}: d ${D[v]!.toFixed(2)} h, mediana sąsiadów ${med.toFixed(2)} h, ${held ? "bez masy" : "z masą"}, sąsiedzi z masą ${mobile}/${nbr[v]!.size}, max pokrycie wachlarza ${fanCover.toFixed(2)}`);
}
console.log(`${name} res ${res}: czapeczki (d − mediana sąsiadów ≥ ${process.env.CAP ?? 0.5} h) ${count}, bez masy ${heldCaps}, z tego settleHeld powinien ruszyć ${settleable}`);
console.log(caps.join("\n"));
{
  const lifted = [...Array(nv).keys()].filter((v) => D[v]! > Number(process.env.LIFTED ?? 0.4));
  const held = lifted.filter((v) => verts[v]!.invMass === 0);
  const ds = lifted.map((v) => D[v]!).sort((a, b) => a - b);
  console.log(`odstające (d > ${process.env.LIFTED ?? 0.4} h): ${lifted.length} z ${nv}, bez masy ${held.length}; d p50 ${ds[ds.length >> 1]?.toFixed(2)} max ${ds[ds.length - 1]?.toFixed(2)} h`);
}
process.exit(0);
