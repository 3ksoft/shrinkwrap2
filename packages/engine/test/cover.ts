// Pokrycie folii (`measureCover`, `finalizeCover`): pole widocznego celu, którego najbliższym trójkątem folii
// jest dany trójkąt, do pola tego trójkąta. Cel to icosfera R, folia to ta sama siatka przeskalowana do R + s:
// każdy trójkąt folii ma pod sobą swój trójkąt celu, więc pokrycie wynosi (R / (R + s))² — dokładnie w sumie
// po folii i do ułamka procenta na każdej ścianie.
// CPU liczy to samo dokładnie: te same próbki (środki n² trójkątów podziału, bok ≤ COVER_STEP · h), najbliższa
// ściana spośród wszystkich w pobliżu. GPU bierze kandydata z ośmiu komórek i schodzi po sąsiednich ścianach.
// Wariant z widocznością: cel o z < 0 zakryty (v = 0), więc folia pod nim ma pokrycie 0. Rzadka folia (L2)
// nad gęstym celem (L4): pokrycie różne na ścianach, zgodność z CPU i Σ pokrycie · pole folii = pole celu.
// Płaszczyzna: dwa duże trójkąty celu pod drobną folią, pokrycie 1 — próbek musi starczyć na każdy trójkąt folii.
// Drobna folia (L5 przy res 64): trójkąty mniejsze od komórki kratki, które bez zejścia nie byłyby nigdy najbliższe.
import { COVER_HIST_BINS, COVER_MAX_DIV, COVER_STEP, CELL_GROUP, LIMITS, wideWorkgroups } from "../src/layout";
import { buildMud, device, icosphere, p, r, run, uploadFoil, type Mesh, type Timing, type Vec3 } from "./common";

type V = readonly [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const area = (a: V, b: V, c: V) => 0.5 * Math.sqrt(dot(cross(sub(b, a), sub(c, a)), cross(sub(b, a), sub(c, a))));
const f32 = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;

/** Najbliższy punkt trójkąta (Ericson, Real-Time Collision Detection 5.1.5). */
function closest(p: V, a: V, b: V, c: V): V {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]; }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]; }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

/** Podział jak w `measureCover`: n² trójkątów o boku najwyżej COVER_STEP · h, środki we wsp. barycentrycznych. */
function samples(a: V, b: V, c: V, h: number): V[] {
  const longest = Math.max(Math.hypot(...sub(a, b)), Math.hypot(...sub(b, c)), Math.hypot(...sub(c, a)));
  const n = Math.min(Math.max(Math.ceil(longest / (COVER_STEP * h)), 1), COVER_MAX_DIV);
  const out: V[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) out.push([(i + 1 / 3) / n, (j + 1 / 3) / n, (n - 1 - i - j + 1 / 3) / n]);
  for (let i = 0; i + 1 < n; i++) for (let j = 0; j + 1 < n - i; j++) out.push([(i + 2 / 3) / n, (j + 2 / 3) / n, (n - 2 - i - j + 2 / 3) / n]);
  return out;
}

/** Najbliższa ściana folii dokładnie: ściany w kratce o boku najdłuższej krawędzi, szukanie w 27 komórkach. */
function expected(target: Mesh, foil: Mesh, visible: (t: number) => boolean, h: number) {
  const cover = new Array(foil.tris.length).fill(0);
  const faces = foil.tris.map((t) => t.map((k) => foil.verts[k]!) as unknown as [V, V, V]);
  const size = Math.max(...faces.flatMap(([a, b, c]) => [Math.hypot(...sub(a, b)), Math.hypot(...sub(b, c)), Math.hypot(...sub(c, a))]));
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const grid = new Map<string, number[]>();
  faces.forEach((face, f) => {
    const lo = [0, 1, 2].map((m) => Math.floor(Math.min(...face.map((v) => v[m]!)) / size));
    const hi = [0, 1, 2].map((m) => Math.floor(Math.max(...face.map((v) => v[m]!)) / size));
    for (let x = lo[0]!; x <= hi[0]!; x++) for (let y = lo[1]!; y <= hi[1]!; y++) for (let z = lo[2]!; z <= hi[2]!; z++) {
      const list = grid.get(key(x, y, z)) ?? [];
      list.push(f);
      grid.set(key(x, y, z), list);
    }
  });
  target.tris.forEach((t, ti) => {
    if (!visible(ti)) return;
    const [a, b, c] = t.map((k) => target.verts[k]!) as unknown as [V, V, V];
    const points = samples(a, b, c, h);
    const share = area(a, b, c) / points.length;
    for (const w of points) {
      const q: V = [0, 1, 2].map((m) => w[0] * a[m]! + w[1] * b[m]! + w[2] * c[m]!) as unknown as V;
      const cell = q.map((x) => Math.floor(x / size));
      let best = Infinity, nearest = -1;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const f of grid.get(key(cell[0]! + dx, cell[1]! + dy, cell[2]! + dz)) ?? []) {
          const [fa, fb, fc] = faces[f]!;
          const d = sub(q, closest(q, fa, fb, fc));
          if (dot(d, d) < best) [best, nearest] = [dot(d, d), f];
        }
      }
      if (nearest >= 0) cover[nearest] += share;
    }
  });
  return cover.map((x, f) => x / area(...faces[f]!));
}

async function measure(timing: Timing, res: number, targetTris: number, foilTris: number) {
  const cells = Math.ceil(res / CELL_GROUP);
  await run(timing, [
    ["clearGap", (pass) => pass.run(p.clearGap, { workgroups: [cells, cells, cells] })],
    ["splatFoil", (pass) => pass.run(p.splatFoil, { indirectBuffer: r.triDispatch })],
    ["splatFoilNearest", (pass) => pass.run(p.splatFoilNearest, { indirectBuffer: r.triDispatch })],
    ["clearCover", (pass) => pass.run(p.clearCover, { workgroups: wideWorkgroups(foilTris) })],
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["linkTriangles", (pass) => pass.run(p.linkTriangles, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["measureCover", (pass) => pass.run(p.measureCover, { workgroups: wideWorkgroups(targetTris) })],
    ["finalizeCover", (pass) => pass.run(p.finalizeCover, { indirectBuffer: r.triDispatch })],
  ]);
  const ratio = ((await r.foilCover.readback({ dropIfBusy: false, count: foilTris })) as number[]).map(f32);
  const hist = (await r.coverHistogram.readback({ dropIfBusy: false, count: COVER_HIST_BINS })) as number[];
  return { ratio, hist };
}

const R = 0.5;
const S = 0.02;
const scaled = (m: Mesh): Mesh => ({ verts: m.verts.map((v) => v.map((x) => (x * (R + S)) / R) as unknown as Vec3), tris: m.tris });
const shell = (R / (R + S)) ** 2;
const centroidZ = (m: Mesh, t: number) => m.tris[t]!.reduce((z, k) => z + m.verts[k]![2], 0) / 3;

/** Kwadrat [−0.4, 0.4]² na wysokości z, siatka n × n komórek po dwa trójkąty, normalne w +z. */
function square(n: number, z: number): Mesh {
  const verts: Vec3[] = [];
  const tris: [number, number, number][] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) verts.push([-0.4 + (0.8 * i) / n, -0.4 + (0.8 * j) / n, z]);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * (n + 1) + i;
      tris.push([k, k + 1, k + n + 2], [k, k + n + 2, k + n + 1]);
    }
  }
  return { verts, tris };
}

interface Case {
  name: string;
  target: Mesh;
  foil: Mesh;
  visible: (t: number) => boolean;
  /** Ściany folii z pokryciem znanym wzorem i ten wzór; tolerancja względna na każdą ścianę. */
  analytic?: { faces: (f: number) => boolean; want: number; tolerance: number };
  /** Ściany folii, które mają mieć pokrycie dokładnie 0. */
  empty?: (f: number) => boolean;
  /** Rozdzielczości; porównanie z CPU tylko tam, gdzie liczy się w rozsądnym czasie. */
  res?: number[];
  cpu?: boolean;
}

const same = icosphere(R, 3);
const fine = icosphere(R, 5);
const cases: Case[] = [
  // Każda ściana folii ma pod sobą swoją ścianę celu przeskalowaną o R / (R + s).
  { name: "ta sama siatka", target: same, foil: scaled(same), visible: () => true, analytic: { faces: () => true, want: shell, tolerance: 0.01 } },
  {
    name: "ta sama, z < 0 zakryty",
    target: same,
    foil: scaled(same),
    visible: (t) => centroidZ(same, t) >= 0,
    analytic: { faces: (f) => centroidZ(same, f) > 0.05, want: shell, tolerance: 0.01 },
    empty: (f) => centroidZ(same, f) < -0.05,
  },
  // Rzadka folia nad gęstym celem: pokrycie różne na ścianach, tylko zgodność z CPU i suma.
  { name: "cel L4, folia L2", target: icosphere(R, 4), foil: icosphere(R + S, 2), visible: () => true },
  // Dwa duże trójkąty celu pod drobną płaską folią: rzut pionowy, pokrycie 1. 16 próbek na trójkąt folii
  // (podział boku celu ograniczony do COVER_MAX_DIV).
  // Trójkąty folii mniejsze od komórki (L5 przy res 64): komórka pamięta jeden, resztę znajduje zejście po
  // sąsiadach. Bez zejścia część ścian dostawała 0, a sąsiednie podwójne pole.
  { name: "drobna folia L5", target: fine, foil: scaled(fine), visible: () => true, analytic: { faces: () => true, want: shell, tolerance: 0.01 }, res: [64], cpu: false },
  { name: "płaszczyzna, duży cel", target: square(1, 0), foil: square(16, S), visible: () => true, analytic: { faces: () => true, want: 1, tolerance: 0.01 } },
];

let failures = 0;
console.log(`pokrycie sfery R ${R} pod folią na R + ${S}: (R/(R+s))² = ${shell.toFixed(4)}; płaszczyzny: 1`);
console.log("wariant                    res   Σ GPU     Σ CPU     mediana  min      max      różne od CPU (max)    histogram");
for (const { name, target, foil, visible, analytic, empty, res: resolutions = [64, 128], cpu: compare = true } of cases) {
  const foilArea = foil.tris.map((t) => area(...(t.map((k) => foil.verts[k]!) as unknown as [V, V, V])));
  const visibleArea = target.tris.reduce((s, t, k) => s + (visible(k) ? area(...(t.map((i) => target.verts[i]!) as unknown as [V, V, V])) : 0), 0);
  const total = (x: number[]) => x.reduce((s, v, f) => s + v * foilArea[f]!, 0);
  for (const res of resolutions) {
    const timing: Timing = new Map();
    const { h } = await buildMud(timing, target, res, S);
    device.queue.writeBuffer(r.targetVisibility.gpu, 0, new Float32Array(target.tris.map((_, t) => (visible(t) ? 1 : 0))));
    await uploadFoil(timing, foil);
    const { ratio, hist } = await measure(timing, res, target.tris.length, foil.tris.length);
    const cpu = compare ? expected(target, foil, visible, h) : ratio;
    const judged = ratio.filter((_, f) => analytic?.faces(f) ?? true);
    const sorted = [...judged].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1]!;
    const scale = analytic?.want ?? shell;
    const differ = ratio.filter((x, f) => Math.abs(x - cpu[f]!) > 1e-3 * scale).length;
    const worst = Math.max(...ratio.map((x, f) => Math.abs(x - cpu[f]!))) / scale;
    const histArea = hist.reduce((a, b) => a + b, 0) / (1 << 24);
    // Σ pokrycie · pole folii = pole widocznego celu (każda próbka w pasie trafia do jakiejś ściany).
    const ok =
      // Udział próbki w stałym przecinku (pole / n² · 2^28): przy drobnych próbkach zaokrąglenie ~10⁻⁴.
      Math.abs(total(ratio) - visibleArea) < 1e-3 * visibleArea &&
      Math.abs(total(cpu) - visibleArea) < (compare ? 1e-6 : 1e-3 * visibleArea) &&
      // Prawie remisy przy krawędzi dwóch ścian f32 na GPU i f64 na CPU rozstrzygają różnie.
      worst <= 0.01 &&
      Math.abs(histArea - foilArea.reduce((a, b) => a + b, 0)) < 1e-4 &&
      (!analytic || (Math.abs(median - analytic.want) < 0.01 * analytic.want && judged.every((x) => Math.abs(x - analytic.want) <= analytic.tolerance * analytic.want))) &&
      (!empty || ratio.every((x, f) => !empty(f) || x === 0));
    if (!ok) failures++;
    console.log(
      `${name.padEnd(26)} ${String(res).padStart(4)}  ${total(ratio).toFixed(5)}  ${total(cpu).toFixed(5)}  ${median.toFixed(4)}   ${Math.min(...judged).toFixed(4)}   ${Math.max(...judged).toFixed(4)}   ` +
        `${String(differ).padStart(4)} / ${String(foil.tris.length).padEnd(5)} (${(100 * worst).toFixed(2)} %)  ${hist.map((x) => (x ? "#" : ".")).join("")}` + (ok ? "" : "  FAIL"),
    );
  }
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
