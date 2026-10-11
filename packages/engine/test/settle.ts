// Wierzchołki bez masy wśród owiniętych sąsiadów (`settleHeld`): idą w stronę najbliższego punktu celu na medianę
// odległości sąsiadów z masą. Sfera (wielościan) po owijaniu: wierzchołki z masą na offsecie (wrap.ts). Wybrane
// wierzchołki (bez wspólnych sąsiadów) dostają masę 0 i są podniesione o LIFT · h od najbliższego punktu celu (dokładnie,
// na CPU tylko do pomiaru); po przebiegu mają wrócić na swoje miejsce: odległość od celu jak mediana sąsiadów (do ugięcia
// cięciw) i bez ruchu w bok. Najbliższy punkt w przebiegu (`nearestTargetPoint`) bierze tylko trójkąty najbliższe środkom
// ośmiu komórek wokół punktu, więc kierunek odchodzi od dokładnej normalnej: w bok do 0.35 h przy res 64 i 0.1 h przy
// 128 w pojedynczych wierzchołkach; miara to p95 po wierzchołkach, mediana z trzech budów.
// Kontrola: wierzchołek z masą 0 i większością sąsiadów bez masy zostaje.
import { LIMITS, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, device, p, r, run, shapes, wrapPasses, type PassBody, type Timing } from "./common";

const SKIN = 1e-9;
const LIFT = 1.5;
const R = 0.5;
type Vert = { pos: [number, number, number]; invMass: number; prevPos: [number, number, number]; iterPos: [number, number, number] } & Record<string, unknown>;
/** Najbliższy punkt trójkąta (Ericson). */
function closest(p: number[], a: number[], b: number[], c: number[]): number[] {
  const sub = (u: number[], v: number[]) => u.map((x, i) => x - v[i]!);
  const dot = (u: number[], v: number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return a.map((x, i) => x + v * ab[i]!); }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return a.map((x, i) => x + w * ac[i]!); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return b.map((x, i) => x + w * (c[i]! - x)); }
  const den = 1 / (va + vb + vc);
  const v = vb * den, w = vc * den;
  return a.map((x, i) => x + ab[i]! * v + ac[i]! * w);
}

let failures = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failures++;
};

const runs = new Map<number, { radial: number; side: number; maxRadial: number; maxSide: number; lifted: number }[]>();
for (const res of [64, 64, 64, 128, 128, 128]) {
  const timing: Timing = new Map();
  const mesh = shapes.sphere.mesh();
  const { h } = await buildMud(timing, mesh, res, SKIN);
  const nearest = (p: number[]) => {
    let best: number[] = p;
    let bd = Infinity;
    for (const t of mesh.tris) {
      const q = closest(p, mesh.verts[t[0]]!, mesh.verts[t[1]]!, mesh.verts[t[2]]!);
      const d = (p[0]! - q[0]!) ** 2 + (p[1]! - q[1]!) ** 2 + (p[2]! - q[2]!) ** 2;
      if (d < bd) [bd, best] = [d, q];
    }
    return best;
  };
  device.queue.writeBuffer(r.targetVisibility.gpu, 0, new Float32Array(mesh.tris.length).fill(1));
  await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
  await buildSurface(timing, res);
  await run(timing, wrapPasses());
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; triCount: number };
  const verts = (await r.verts.readback({ dropIfBusy: false, count: counts.vertCount })) as Vert[];
  const tris = (await r.tris.readback({ dropIfBusy: false, count: counts.triCount })) as { a: number; b: number; c: number }[];
  const sets = Array.from({ length: verts.length }, () => new Set<number>());
  for (const t of tris) for (const [a, b] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as const) { sets[a]!.add(b); sets[b]!.add(a); }
  const nb = sets.map((x) => [...x]);
  // Wierzchołki co 37., bez wspólnych sąsiadów z już wybranymi (sąsiedzi zostają ruchomi).
  const taken = new Set<number>();
  const lifted: number[] = [];
  for (let i = 0; i < verts.length; i += 37) {
    if ([i, ...nb[i]!].some((j) => taken.has(j) || nb[j]!.some((k) => taken.has(k)))) continue;
    lifted.push(i);
    taken.add(i);
  }
  // Kontrola: wierzchołek z całym otoczeniem bez masy (pierwszy niewybrany daleko od wybranych).
  const control = verts.findIndex((_, i) => !taken.has(i) && [i, ...nb[i]!].every((j) => nb[j]!.every((k) => !taken.has(k)) && !taken.has(j)));
  const radius = (v: Vert) => Math.hypot(...v.pos);
  const before = verts.map((v) => [...v.pos] as [number, number, number]);
  for (const i of lifted) {
    const v = verts[i]!;
    const q = nearest(v.pos);
    const d = Math.hypot(v.pos[0] - q[0]!, v.pos[1] - q[1]!, v.pos[2] - q[2]!);
    v.pos = v.pos.map((x, k) => x + ((x - q[k]!) / d) * LIFT * h) as [number, number, number];
    v.invMass = 0;
  }
  for (const i of [control, ...nb[control]!]) verts[i]!.invMass = 0;
  const cv = verts[control]!;
  const ck = (radius(cv) + LIFT * h) / radius(cv);
  cv.pos = cv.pos.map((x) => x * ck) as [number, number, number];
  // Bufor ma LIMITS.MAX_VERTS rekordów: zapis tylko bieżących, rekord po rekordzie.
  const stride = r.verts.compiledInfo.physicalStride;
  const staging = new DataView(new ArrayBuffer(stride * verts.length));
  verts.forEach((v, k) => r.verts.encodeInto(v, staging, k * stride));
  device.queue.writeBuffer(r.verts.gpu, 0, staging.buffer);
  const passes: [string, PassBody][] = [
    ["settleHeld", (pass) => pass.run(p.settleHeld, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
    ["commitRelax", (pass) => pass.run(p.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) })],
  ];
  await run(timing, passes);
  const after = (await r.verts.readback({ dropIfBusy: false, count: counts.vertCount })) as Vert[];
  const dist = (p: number[]) => { const q = nearest(p); return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!); };
  const radial = lifted.map((i) => {
    const ds = nb[i]!.map((j) => dist(after[j]!.pos)).sort((a, b) => a - b);
    return (dist(after[i]!.pos) - ds[ds.length >> 1]!) / h;
  });
  // Ruch w bok: odległość od miejsca przed podniesieniem bez składowej wzdłuż kierunku podniesienia, w h.
  const side = lifted.map((i) => {
    const [a, b] = [before[i]!, after[i]!.pos];
    const q = nearest(a);
    const n = a.map((x, k) => x - q[k]!);
    const l = Math.hypot(...n);
    const m = b.map((x, k) => x - a[k]!);
    const along = (m[0]! * n[0]! + m[1]! * n[1]! + m[2]! * n[2]!) / l;
    return Math.sqrt(Math.max(0, m[0]! ** 2 + m[1]! ** 2 + m[2]! ** 2 - along * along)) / h;
  });
  const p95 = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(0.95 * (v.length - 1))]!;
  (runs.get(res) ?? runs.set(res, []).get(res)!).push({ radial: p95(radial.map(Math.abs)), side: p95(side), maxRadial: Math.max(...radial.map(Math.abs)), maxSide: Math.max(...side), lifted: lifted.length });
  const stay = Math.abs(radius(after[control]!) - radius(cv)) / h;
  check(stay < 1e-4, `res ${res}: kontrola z sąsiadami bez masy zostaje (ruch ${stay.toFixed(5)} h)`);
}
const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
for (const [res, all] of runs) {
  const [radial, side] = [med(all.map((x) => x.radial)), med(all.map((x) => x.side))];
  check(all.every((x) => x.lifted > 20) && radial < 0.05 && side < 0.2, `res ${res} (mediana z ${all.length}): p95 odległości od mediany sąsiadów ${radial.toFixed(4)} h, p95 w bok ${side.toFixed(4)} h (największe: ${all.map((x) => x.maxRadial.toFixed(3) + "/" + x.maxSide.toFixed(3)).join(", ")})`);
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
