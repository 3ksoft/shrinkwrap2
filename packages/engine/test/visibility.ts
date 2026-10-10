// Widoczność celu z rzutów (przód +Z, tył −Z, boki ±X, cztery izometryczne z góry), każdy ze stożkiem tolerancji:
// promienie ważone cosinusem kąta do normalnej, znormalizowane do powierzchni zwróconej prosto do
// kamery; v = średnia po rzutach w skali modelu (najlepiej widoczny punkt = 1). CPU liczy oczekiwane v
// na trójkątach celu tym samym zestawem promieni:
// na powierzchniach wypukłych z samej normalnej, na ściance otworu rury z promieniami, które wychodzą
// przez wylot (geometria walca). Rozkład z GPU porównujemy z CPU odległością dystrybuant W1 ważoną polem.
import { CELL_GROUP, VIEW_CONE, VIS_HIST_AREA_SCALE, VIS_HIST_BINS, VIS_HIST_MAX, VIS_VIEW_RAYS, VIS_VIEWS, wideWorkgroups } from "../src/layout";
import { buildMud, cube, device, icosphere, p, probe, r, run, SAMPLES, tube, type Mesh, type Timing, type Vec3 } from "./common";

type V3 = readonly [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Te same promienie co `viewDirection` w WGSL: spirala Fibonacciego w czaszy wokół rzutu. */
const views = VIS_VIEWS.map((d) => {
  const up: V3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const c: V3 = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]];
  const l = Math.hypot(...c);
  const t: V3 = [c[0] / l, c[1] / l, c[2] / l];
  const b: V3 = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]];
  const dirs = Array.from({ length: VIS_VIEW_RAYS }, (_, k): V3 => {
    const z = 1 - ((k + 0.5) / VIS_VIEW_RAYS) * (1 - Math.cos(VIEW_CONE));
    const r = Math.sqrt(Math.max(1 - z * z, 0));
    const phi = k * 2.399963229728653;
    return [0, 1, 2].map((i) => t[i]! * r * Math.cos(phi) + b[i]! * r * Math.sin(phi) + d[i]! * z) as unknown as V3;
  });
  return { dirs, norm: dirs.reduce((sum, dir) => sum + dot(dir, d), 0) };
});

/** v przed skalą modelu (średnia po rzutach) z normalnej i testu ucieczki promienia (domyślnie: nic nie zasłania). */
function viewVisibility(n: V3, escapes: (dir: V3) => boolean = () => true) {
  let v = 0;
  for (const { dirs, norm } of views) {
    let seen = 0;
    for (const dir of dirs) {
      const c = dot(dir, n);
      if (c > 0 && escapes(dir)) seen += c;
    }
    v += seen / norm / views.length;
  }
  return v;
}

const TUBE = { outer: 0.5, inner: 0.25, length: 0.8 };

/** Punkt ściany otworu (rura wzdłuż Z): promień widzi go, gdy wychodzi przez wylot, zanim trafi ściankę. */
function boreVisibility(q: Vec3) {
  const theta = Math.atan2(q[1], q[0]);
  const n: V3 = [-Math.cos(theta), -Math.sin(theta), 0];
  const pxy = [TUBE.inner * Math.cos(theta), TUBE.inner * Math.sin(theta)];
  return viewVisibility(n, (d) => {
    const xy = d[0] * d[0] + d[1] * d[1];
    if (xy < 1e-12) return true;
    const t = (-2 * (pxy[0]! * d[0] + pxy[1]! * d[1])) / xy;
    return Math.abs(q[2] + t * d[2]) >= TUBE.length / 2;
  });
}

/** Normalna powierzchni wypukłej w środku trójkąta: sfera, sześcian, ścianka zewnętrzna i denka rury. */
const sphereNormal = (q: Vec3): V3 => {
  const l = Math.hypot(...q);
  return [q[0] / l, q[1] / l, q[2] / l];
};
const cubeNormal = (q: Vec3): V3 => {
  const k = [0, 1, 2].reduce((best, i) => (Math.abs(q[i]!) > Math.abs(q[best]!) ? i : best), 0);
  return [0, 1, 2].map((i) => (i === k ? Math.sign(q[i]!) : 0)) as unknown as V3;
};
const tubeOuter = (q: Vec3): number => {
  if (Math.abs(Math.abs(q[2]) - TUBE.length / 2) < 1e-6) return viewVisibility([0, 0, Math.sign(q[2])]);
  const l = Math.hypot(q[0], q[1]);
  return viewVisibility([q[0] / l, q[1] / l, 0]);
};

/**
 * Oczekiwany histogram ważony polem: v na trójkącie z funkcji kształtu w środku trójkąta, w skali modelu
 * (maksimum po trójkątach = 1), jak `bakeVisibility` dzieli przez maksimum po komórkach.
 */
function expectedHistogram(mesh: Mesh, visibility: (centre: Vec3) => number) {
  const bins = new Array(VIS_HIST_BINS).fill(0);
  const values: { v: number; area: number }[] = [];
  for (const [a, b, c] of mesh.tris) {
    const [pa, pb, pc] = [mesh.verts[a]!, mesh.verts[b]!, mesh.verts[c]!];
    const u = [0, 1, 2].map((k) => pb[k]! - pa[k]!);
    const w = [0, 1, 2].map((k) => pc[k]! - pa[k]!);
    const area = 0.5 * Math.hypot(u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!);
    const centre = [0, 1, 2].map((k) => (pa[k]! + pb[k]! + pc[k]!) / 3) as Vec3;
    values.push({ v: visibility(centre), area });
  }
  const top = Math.max(...values.map((x) => x.v));
  for (const { v, area } of values) bins[Math.min(Math.floor((v / top / VIS_HIST_MAX) * VIS_HIST_BINS), VIS_HIST_BINS - 1)] += area;
  return bins;
}

/** W1 między rozkładami (w jednostkach v), oba znormalizowane do pola. */
function wasserstein(a: number[], b: number[]) {
  const ta = a.reduce((x, y) => x + y, 0);
  const tb = b.reduce((x, y) => x + y, 0);
  let ca = 0;
  let cb = 0;
  let w = 0;
  for (let k = 0; k < a.length; k++) {
    ca += a[k]! / ta;
    cb += b[k]! / tb;
    w += Math.abs(ca - cb) * (VIS_HIST_MAX / a.length);
  }
  return w;
}

interface VisStats {
  cells: number;
  visibleCells: number;
  minVisible: number;
  maxVisible: number;
  sumVisible: number;
}

async function measure(timing: Timing, res: number, triCount: number) {
  const cells = Math.ceil(res / CELL_GROUP);
  await run(timing, [
    ["clearVisibility", (pass) => pass.run(p.clearVisibility, { items: 1 })],
    ["measureVisibility", (pass) => pass.run(p.measureVisibility, { workgroups: [cells, cells, cells] })],
    ["bakeVisibility", (pass) => pass.run(p.bakeVisibility, { workgroups: wideWorkgroups(triCount) })],
    ["clearVisHistogram", (pass) => pass.run(p.clearVisHistogram, { items: VIS_HIST_BINS })],
    ["histogramVisibility", (pass) => pass.run(p.histogramVisibility, { workgroups: wideWorkgroups(triCount) })],
  ]);
  const s = (await r.visStats.readback({ dropIfBusy: false })) as VisStats;
  const bins = (await r.visHistogram.readback({ dropIfBusy: false, count: VIS_HIST_BINS })) as number[];
  return { ...s, bins: bins.map((x) => x / VIS_HIST_AREA_SCALE) };
}

const tubeMesh = tube(TUBE.outer, TUBE.inner, TUBE.length);
// Środek trójkąta ścianki leży na cięciwie, bliżej osi niż promień otworu; denka mają z = ±L/2.
const onBore = (q: Vec3) => Math.hypot(q[0], q[1]) < (TUBE.inner + TUBE.outer) / 2 && Math.abs(q[2]) < TUBE.length / 2 - 1e-6;
// Tolerancja W1: 0.02 na kwantyzację v (1/kamery) i normalne z pola, plus pas przy krawędziach,
// gdzie \`bakeVisibility\` (maksimum z komórek do ~1.5 h) bierze v sąsiedniej powierzchni: pas
// 1.5 h wzdłuż krawędzi wylotów otworu, z różnicą v do 1.
const cases: { name: string; mesh: Mesh; visibility: (q: Vec3) => number; band: (h: number) => number }[] = [
  { name: "sphere r0.5", mesh: icosphere(0.5, 5), visibility: (q) => viewVisibility(sphereNormal(q)), band: () => 0 },
  // Krawędzie sześcianu: `bakeVisibility` bierze maksimum z komórek do ~1.5 h, więc pas przy 12 krawędziach
  // może dostać v sąsiedniej ściany (różnica do 1).
  { name: "cube a1", mesh: cube(1, 48), visibility: (q) => viewVisibility(cubeNormal(q)), band: (h) => (12 * 2 * 1.5 * h) / 6 },
  {
    name: "tube bore",
    mesh: tubeMesh,
    visibility: (q) => (onBore(q) ? boreVisibility(q) : tubeOuter(q)),
    band: (h) => (2 * 1.5 * h * 2 * Math.PI * (TUBE.inner + TUBE.outer) * 2) / expectedHistogram(tubeMesh, () => 1).reduce((a, b) => a + b, 0),
  },
];

const mean = (bins: number[]) => bins.reduce((a, b, k) => a + b * ((k + 0.5) / bins.length) * VIS_HIST_MAX, 0) / bins.reduce((a, b) => a + b, 0);
console.log("model          res  W1(v)  tolerance  mean GPU−CPU   v≥0.9 GPU  CPU     cells  measured   ms");
let failures = 0;
for (const { name, mesh, visibility, band } of cases) {
  const expected = expectedHistogram(mesh, visibility);
  const total = expected.reduce((a, b) => a + b, 0);
  const high = (bins: number[]) => bins.slice(Math.floor(0.9 * VIS_HIST_BINS)).reduce((a, b) => a + b, 0);
  for (const res of [64, 128]) {
    const timing: Timing = new Map();
    const { h } = await buildMud(timing, mesh, res, 0.05);
    const samples = [];
    for (let i = 0; i < SAMPLES; i++) samples.push(await measure(timing, res, mesh.tris.length));
    const s = samples[0]!;
    const same = samples.every((x) => x.bins.every((b, k) => b === s.bins[k]));
    const w1 = wasserstein(s.bins, expected);
    const tolerance = 0.02 + band(h);
    const covered = s.bins.reduce((a, b) => a + b, 0) / total;
    const ok = same && w1 <= tolerance && covered >= 0.98 && covered <= 1.001;
    if (!ok) failures++;
    const ms = probe ? (timing.get("measureVisibility") ?? 0) / SAMPLES / 1e6 : NaN;
    console.log(
      `${name.padEnd(13)} ${String(res).padStart(4)}  ${w1.toFixed(4)}  ${tolerance.toFixed(4)}     ${(mean(s.bins) - mean(expected)).toFixed(4).padStart(7)}      ` +
        `${(high(s.bins) / total).toFixed(3)}  ${(high(expected) / total).toFixed(3)}  ${String(s.cells).padStart(8)}  ${covered.toFixed(4)}  ${ms.toFixed(1).padStart(5)}` +
        (ok ? "" : "  FAIL"),
    );
  }
}
device.destroy();
if (failures > 0) {
  console.error(`${failures} case(s): visibility histogram differs from the analytic one, not repeatable, or not covering the target`);
  process.exit(1);
}
