// Odchyłka cięciw folii od poziomu skin. Część 1: folia to icosfera o promieniu R + skin + δ
// wgrana wprost do buforów, cel to sfera R, więc odchyłkę w każdej próbce zna CPU (|p| − R − skin).
// CPU liczy ją dwa razy: analitycznie i tą samą interpolacją trójliniową z dokładnych odległości
// w środkach komórek. GPU ma się zgadzać z tą drugą ciasno (implementacja), a różnica obu CPU
// to błąd samego pola.
// Część 2: to samo na siatce z Surface Nets, bez wyniku analitycznego, jako punkt wyjścia remeshu.
import {
  buildMud,
  buildSurface,
  device,
  icosphere,
  measureChord,
  median,
  p,
  r,
  run,
  SAMPLES,
  shapes,
  type ChordStats,
  type Mesh,
  type Timing,
  uploadFoil,
} from "./common";

const KINDS = ["vertex", "edge", "face"] as const;

/** Odległość od sfery minus skin: dokładnie albo trójliniowo z wartości w środkach komórek kratki. */
const exact = (radius: number, skin: number) => (q: number[]) => Math.hypot(q[0]!, q[1]!, q[2]!) - radius - skin;
const trilinear = (radius: number, skin: number, origin: number, h: number) => (q: number[]) => {
  const u = q.map((x) => (x - origin) / h - 0.5);
  const base = u.map(Math.floor);
  let d = 0;
  for (let k = 0; k < 8; k++) {
    const o = [k & 1, (k >> 1) & 1, (k >> 2) & 1];
    const c = base.map((b, n) => origin + (b + o[n]! + 0.5) * h);
    const w = u.map((x, n) => (o[n] ? x - base[n]! : 1 - (x - base[n]!)));
    d += w[0]! * w[1]! * w[2]! * Math.abs(Math.hypot(c[0]!, c[1]!, c[2]!) - radius);
  }
  return d - skin;
};

/** Te same próbki co `measureChord`: siatka barycentryczna co 1/6, podział na narożniki, boki i wnętrze. */
function expectedChord(foil: Mesh, offset: (q: number[]) => number): ChordStats {
  const deficit = [0, 0, 0];
  const excess = [0, 0, 0];
  for (const [ia, ib, ic] of foil.tris) {
    const [a, b, c] = [foil.verts[ia]!, foil.verts[ib]!, foil.verts[ic]!];
    for (let i = 0; i <= 6; i++) {
      for (let j = 0; j <= 6 - i; j++) {
        const k = 6 - i - j;
        const q = [0, 1, 2].map((n) => (i * a[n]! + j * b[n]! + k * c[n]!) / 6);
        const e = offset(q);
        const kind = 2 - (Number(i === 0) + Number(j === 0) + Number(k === 0));
        deficit[kind] = Math.max(deficit[kind]!, -e);
        excess[kind] = Math.max(excess[kind]!, e);
      }
    }
  }
  return {
    vertexDeficit: deficit[0]!,
    vertexExcess: excess[0]!,
    edgeDeficit: deficit[1]!,
    edgeExcess: excess[1]!,
    faceDeficit: deficit[2]!,
    faceExcess: excess[2]!,
  };
}

const fields = KINDS.flatMap((k) => [`${k}Deficit`, `${k}Excess`]) as (keyof ChordStats)[];
const medianStats = (xs: ChordStats[]) =>
  Object.fromEntries(fields.map((f) => [f, median(xs.map((x) => x[f]))])) as unknown as ChordStats;
const row = (s: ChordStats, h: number) => fields.map((f) => (s[f] / h).toFixed(3).padStart(7)).join(" ");
const header = fields.map((f) => f.replace("Deficit", "↓").replace("Excess", "↑").padStart(7)).join(" ");

const RADIUS = 0.5;
const SKIN = 0.05;
// GPU kontra ta sama interpolacja na CPU: różnią się tylko wpisanym wielościanem celu (~0.002 h) i f32.
const TOLERANCE = 0.005;
const target = icosphere(RADIUS, 6);
let failures = 0;

console.log(`część 1: folia = icosfera R + skin + δ, cel = sfera R = ${RADIUS}, skin = ${SKIN}; wartości w h`);
console.log(`res  level      δ        ${header}   GPU−tri  tri−exact (max|Δ|/h)`);
for (const res of [64, 128]) {
  const timing: Timing = new Map();
  const { h, origin } = await buildMud(timing, target, res, SKIN);
  for (const level of [1, 2, 3, 4]) {
    for (const delta of [0, 0.01]) {
      const foil = icosphere(RADIUS + SKIN + delta, level);
      await uploadFoil(timing, foil);
      const samples: ChordStats[] = [];
      for (let i = 0; i < SAMPLES; i++) samples.push(await measureChord(timing));
      const measured = medianStats(samples);
      const expected = expectedChord(foil, exact(RADIUS, SKIN));
      const interpolated = expectedChord(foil, trilinear(RADIUS, SKIN, origin, h));
      const gap = (x: ChordStats, y: ChordStats) => Math.max(...fields.map((f) => Math.abs(x[f] - y[f]))) / h;
      const worst = gap(measured, interpolated);
      const field = gap(interpolated, expected);
      const ok = worst <= TOLERANCE;
      if (!ok) failures++;
      const lead = `${String(res).padStart(3)} ${String(level).padStart(6)} ${delta.toFixed(3).padStart(6)}`;
      console.log(`${lead} GPU ${row(measured, h)}   ${worst.toFixed(4)}   ${field.toFixed(4)}${ok ? "" : "  FAIL"}`);
      console.log(`${" ".repeat(lead.length)} tri ${row(interpolated, h)}`);
      console.log(`${" ".repeat(lead.length)} exa ${row(expected, h)}`);
    }
  }
}

console.log(`\nczęść 2: siatka z Surface Nets; wartości w h`);
console.log(`model            res  skin/h  ${header}`);
for (const { name, mesh: shape } of [shapes.sphere, shapes.cube, shapes.merged]) {
  for (const res of [64, 128]) {
    for (const skin of [0.02, 0.05]) {
      const timing: Timing = new Map();
      const { h } = await buildMud(timing, shape(skin), res, skin);
      await buildSurface(timing, res);
      const samples: ChordStats[] = [];
      for (let i = 0; i < SAMPLES; i++) samples.push(await measureChord(timing));
      console.log(`${name.padEnd(15).slice(0, 15)} ${String(res).padStart(4)} ${(skin / h).toFixed(2).padStart(6)}  ${row(medianStats(samples), h)}`);
    }
  }
}

device.destroy();
if (failures > 0) {
  console.error(`${failures} case(s) differ from the CPU trilinear chord deviation by more than ${TOLERANCE} h`);
  process.exit(1);
}
