// Pionowa płaszczyzna symetrii celu (zawiera oś Y). Bałwan z nosem ma dokładnie jedną: x = 0.
// Obracamy go wokół Y o α i przesuwamy, więc oczekiwana normalna to (cos θ, 0, sin θ) z θ = −α
// (mod π), a przesunięcie płaszczyzny to n·shift. Dopasowanie to średnia ważona polem odległość
// odbić od celu: ma podłogę ~0.33 h (zawyżenie trójliniowej odległości przy powierzchni) i rośnie
// z udziałem pola, które się nie odbija. Trzy kule różnych rozmiarów w układzie nierównobocznym nie
// mają żadnej płaszczyzny symetrii i mają dać co najmniej 2× gorsze dopasowanie niż bałwan.
import { SYM_LEVELS, SYM_OFFSETS, SYM_THETAS, UNIFORM_STRIDE } from "../src/layout";
import { buildMud, device, icosphere, median, p, probe, r, run, SAMPLES, type Mesh, type Timing, type Vec3 } from "./common";

function balls(alpha: number, shift: Vec3, scalene: boolean): Mesh {
  const parts: [number, Vec3][] = scalene
    ? [
        [0.35, [0, 0, 0]],
        [0.25, [0.6, 0, 0.1]],
        [0.15, [0.1, 0.2, 0.55]],
      ]
    : [
        [0.4, [0, 0, 0]],
        [0.25, [0, 0.6, 0]],
        [0.1, [0, 0.6, 0.3]],
      ];
  const verts: Vec3[] = [];
  const tris: [number, number, number][] = [];
  for (const [radius, centre] of parts) {
    const ball = icosphere(radius, 4);
    const base = verts.length;
    for (const v of ball.verts) {
      const [x, y, z] = [v[0] + centre[0], v[1] + centre[1], v[2] + centre[2]];
      verts.push([x * Math.cos(alpha) + z * Math.sin(alpha) + shift[0], y + shift[1], -x * Math.sin(alpha) + z * Math.cos(alpha) + shift[2]]);
    }
    for (const [a, b, c] of ball.tris) tris.push([a + base, b + base, c + base]);
  }
  return { verts, tris };
}

interface SymResult {
  theta: number;
  offset: number;
  score: number;
}

async function symmetry(timing: Timing): Promise<SymResult> {
  await run(timing, [
    ["clearSymmetry", (pass) => pass.run(p.clearSymmetry, { items: 1 })],
    ...SYM_LEVELS.flatMap((_, k): [string, Parameters<typeof run>[1][number][1]][] => [
      ["symmetryScore", (pass) => pass.run(p.symmetryScore, { workgroups: [SYM_THETAS * SYM_OFFSETS] }, { dynamicOffsets: { symPass: k * UNIFORM_STRIDE } })],
      ["symmetryBest", (pass) => pass.run(p.symmetryBest, { workgroups: [1] }, { dynamicOffsets: { symPass: k * UNIFORM_STRIDE } })],
    ]),
  ]);
  return (await r.symResult.readback({ dropIfBusy: false })) as SymResult;
}

/** Różnica kątów płaszczyzn: normalne n i −n to ta sama płaszczyzna, więc modulo π. */
const angleGap = (a: number, b: number) => {
  const d = (((a - b) % Math.PI) + Math.PI) % Math.PI;
  return Math.min(d, Math.PI - d);
};

const SHIFT: Vec3 = [0.05, 0, -0.03];
console.log("case                     res     θ found   θ true    Δθ°    offset   true     Δo/h   misfit/h   ms");
let failures = 0;
const deg = (x: number) => (x * 180) / Math.PI;
for (const alphaDeg of [0, 37, 101]) {
  const alpha = (alphaDeg * Math.PI) / 180;
  const symmetric = new Map<number, number>();
  for (const scalene of [false, true]) {
    for (const res of [96, 128]) {
      const timing: Timing = new Map();
      const { h } = await buildMud(timing, balls(alpha, SHIFT, scalene), res, 0.05);
      const samples: SymResult[] = [];
      for (let i = 0; i < SAMPLES; i++) samples.push(await symmetry(timing));
      const s = samples[0]!;
      const same = samples.every((x) => x.theta === s.theta && x.offset === s.offset);
      const truth = (((-alpha % Math.PI) + Math.PI) % Math.PI);
      // Normalna znalezionej płaszczyzny może być przeciwna do oczekiwanej: wtedy przesunięcie zmienia znak.
      const n: Vec3 = [Math.cos(s.theta), 0, Math.sin(s.theta)];
      const expectedOffset = n[0] * SHIFT[0] + n[2] * SHIFT[2];
      const dTheta = deg(angleGap(s.theta, truth));
      const dOffset = Math.abs(s.offset - expectedOffset) / h;
      const misfit = s.score / h;
      // Bałwan: płaszczyzna do 0.5° i 0.25 h. Trzy kule: dopasowanie co najmniej 2× gorsze.
      if (!scalene) symmetric.set(res, misfit);
      const ok = same && (scalene ? misfit > 2 * symmetric.get(res)! : dTheta <= 0.5 && dOffset <= 0.25);
      if (!ok) failures++;
      const ms = probe ? median([(timing.get("symmetryScore") ?? 0) / SAMPLES / 1e6]) : NaN;
      console.log(
        `${`${scalene ? "3 balls" : "snowman"} α=${alphaDeg}°`.padEnd(22)} ${String(res).padStart(5)}  ${deg(s.theta).toFixed(2).padStart(8)} ${deg(truth).toFixed(2).padStart(8)} ${dTheta.toFixed(3).padStart(6)}` +
          `  ${s.offset.toFixed(4).padStart(7)} ${expectedOffset.toFixed(4).padStart(7)} ${dOffset.toFixed(3).padStart(7)} ${misfit.toFixed(3).padStart(9)} ${ms.toFixed(1).padStart(5)}` +
          (ok ? "" : "  FAIL"),
      );
    }
  }
}
device.destroy();
if (failures > 0) {
  console.error(`${failures} case(s): symmetry plane off, not repeatable, or shape without symmetry fitting too well`);
  process.exit(1);
}
