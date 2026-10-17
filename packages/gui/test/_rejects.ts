// Dlaczego naprawa nie zwija krawędzi trójkątów, które zostają oznaczone: warunki `proposeRepair` na CPU.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";
Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });
type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));
const quality = (a: V, b: V, c: V) => { const s = dot(sub(b, a), sub(b, a)) + dot(sub(c, b), sub(c, b)) + dot(sub(a, c), sub(a, c)); return s > 0 ? (2 * Math.sqrt(3) * len(cross(sub(b, a), sub(c, a)))) / s : 0; };

const name = process.argv[2] ?? "7_boiler.glb";
const rounds = Number(process.argv[3] ?? 3);
const sw = await createEngine();
const file = resolve(import.meta.dir, "../public/models", name);
const mesh = parseModel(file, readFileSync(file).buffer as ArrayBuffer);
sw.loadTarget(mesh);
sw.setAdaptive(true); sw.setPull(0.1); sw.setWrap(true); sw.setCollapse(true); sw.setSimplify(true); sw.setRepair(rounds);
sw.setAdaptTolerance(Number(process.env.TOL ?? 64)); sw.setVisibilityThreshold(0.01);
await sw.analyzeTarget();
const s = await sw.buildFoil(256);
const h = s.h;
const foil = await sw.readFoil();
const nt = foil.indices.length / 3;
const check = (await sw.resources.foilCheck.readback({ dropIfBusy: false, count: nt })) as number[];
const coverBits = (await sw.resources.foilCover.readback({ dropIfBusy: false, count: nt })) as number[];
const cover = coverBits.map((u) => new Float32Array(new Uint32Array([u]).buffer)[0]!);
const P = (i: number): V => [foil.positions[3 * i]!, foil.positions[3 * i + 1]!, foil.positions[3 * i + 2]!];
const T = (t: number) => [foil.indices[3 * t]!, foil.indices[3 * t + 1]!, foil.indices[3 * t + 2]!];
const nbr = new Map<number, Set<number>>();
const edgeTris = new Map<string, number[]>();
const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
const vertTris = new Map<number, number[]>();
for (let t = 0; t < nt; t++) {
  const x = T(t);
  for (let k = 0; k < 3; k++) {
    const a = x[k]!, b = x[(k + 1) % 3]!;
    (nbr.get(a) ?? nbr.set(a, new Set()).get(a)!).add(b);
    (nbr.get(b) ?? nbr.set(b, new Set()).get(b)!).add(a);
    const kk = key(a, b); (edgeTris.get(kk) ?? edgeTris.set(kk, []).get(kk)!).push(t);
    (vertTris.get(a) ?? vertTris.set(a, []).get(a)!).push(t);
  }
}
const fanQuality = (v: number, t0: number, t1: number, m: V) => {
  let worst = 1;
  for (const t of vertTris.get(v)!) {
    if (t === t0 || t === t1) continue;
    const p = T(t).map((i) => (i === v ? m : P(i)));
    worst = Math.min(worst, quality(p[0]!, p[1]!, p[2]!));
  }
  return worst;
};
const reasons = new Map<string, number>();
const bump = (r: string) => reasons.set(r, (reasons.get(r) ?? 0) + 1);
const flaggedTris = [...Array(nt).keys()].filter((t) => check[t]! & Number(process.env.FLAGS ?? 1));
for (const t of flaggedTris) { const p = T(t).map(P); const area = 0.5 * len(cross(sub(p[1]!, p[0]!), sub(p[2]!, p[0]!))); console.log(`  tri ${t} flags ${check[t]} cover ${cover[t]!.toFixed(2)} area ${(area / h / h).toFixed(2)} h² q ${quality(p[0]!, p[1]!, p[2]!).toFixed(3)} deg ${T(t).map((v) => nbr.get(v)!.size).join("/")}`); }
const seen = new Set<string>();
const triOk = new Map<number, boolean>();
const lens: number[] = [];
for (const t of flaggedTris) {
  const x = T(t);
  let any = false;
  for (let k = 0; k < 3; k++) {
    const a = x[k]!, b = x[(k + 1) % 3]!;
    const kk = key(a, b);
    if (seen.has(kk)) continue;
    seen.add(kk);
    const [t0, t1] = edgeTris.get(kk)!;
    const l = len(sub(P(a), P(b))) / h;
    lens.push(l);
    if (l >= 16) { bump("długość ≥ 16 h"); continue; }
    const c = T(t0!).find((i) => i !== a && i !== b)!, d = T(t1!).find((i) => i !== a && i !== b)!;
    if (c !== d && Math.min(nbr.get(c)!.size, nbr.get(d)!.size) === 4 && nbr.get(a)!.size + nbr.get(b)!.size >= 7) bump("  (w tym min stopień c/d = 4)");
    if (c !== d && Math.min(nbr.get(c)!.size, nbr.get(d)!.size) === 3) bump("  (w tym min stopień c/d = 3)");
    if (c === d || nbr.get(c)!.size < 5 || nbr.get(d)!.size < 5 || nbr.get(a)!.size + nbr.get(b)!.size < 7) { bump("stopnie c/d < 5"); continue; }
    if ([...nbr.get(a)!].some((y) => y !== b && y !== c && y !== d && nbr.get(b)!.has(y))) { bump("warunek łącza"); continue; }
    const pts: V[] = [mul(add(P(a), P(b)), 0.5), P(a), P(b)];
    const q = Math.max(...pts.map((m) => Math.min(fanQuality(a, t0!, t1!, m), fanQuality(b, t0!, t1!, m))));
    const before = Math.min(fanQuality(a, t0!, t1!, P(a)), fanQuality(b, t0!, t1!, P(b)));
    if (q < 0 || q < Math.min(0.02, before)) { bump("jakość wachlarza gorsza"); continue; }
    bump("kandydat OK"); any = true;
  }
  triOk.set(t, any);
}
function add(a: V, b: V): V { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function mul(a: V, s: number): V { return [a[0] * s, a[1] * s, a[2] * s]; }
const trisWithCandidate = [...triOk.values()].filter(Boolean).length;
console.log(`${name} rounds ${rounds}: int ${s.check.intersections} needles ${s.check.needles} flipped ${s.check.flipped}; oznaczone (1|2) ${flaggedTris.length}, z co najmniej jednym kandydatem ${trisWithCandidate}`);
console.log([...reasons.entries()].map(([r, n]) => `  ${r}: ${n}`).join("\n"));
lens.sort((x, y) => x - y);
console.log(`  długości krawędzi (h): p10 ${lens[Math.floor(0.1 * lens.length)]?.toFixed(2)} p50 ${lens[lens.length >> 1]?.toFixed(2)} p90 ${lens[Math.floor(0.9 * lens.length)]?.toFixed(2)}`);
process.exit(0);
