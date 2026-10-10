// Zakopanie celu pod folią, mierzone od strony celu: dla komórek przecinających cel odległość do
// najbliższego powietrza + d − s. Na kształtach owiniętych ciasno prawdziwe zakopanie to 0. Dla
// dwóch sklejonych sfer punkt celu na osi leży pod rowkiem, a najbliższa folia to okrąg przecięcia
// kul offsetu o promieniu r_c = √(ρ² − D²/4), więc zakopanie wynosi √(r_c² + g²/4) − s.
import { buildMud, device, measureBurial, median, probe, SAMPLES, shapes, type Case, type Timing } from "./common";

const SPHERE_R = 0.3;

function creaseBurial(gap: number, skin: number) {
  const rho = SPHERE_R + skin;
  const d = 2 * SPHERE_R + gap;
  if (d >= 2 * rho) return 0;
  const rc = Math.sqrt(rho * rho - (d * d) / 4);
  return Math.hypot(rc, gap / 2) - skin;
}

// Pomiar idzie od punktu celu rzutowanego z komórki do najbliższego środka komórki powietrza, który
// leży za folią o (0, ~0.9 h]. Stąd okno [prawda − h, prawda + 2 h]. Naprawa błotka może tylko
// podnieść folię, więc zakopanie z naprawą ≥ bez naprawy.
const cases: [Case, (skin: number) => number][] = [
  [shapes.sphere, () => 0],
  [shapes.cube, () => 0],
  [shapes.apart, () => 0],
  [shapes.merged, (skin) => creaseBurial(skin, skin)],
];
const timings: string[] = [];
let failures = 0;
console.log("model            res  skin/h  burial/h  expect/h   cells  unreached   bez naprawy");
for (const [{ name, mesh: shape }, expect] of cases) {
  for (const res of [64, 128]) {
    for (const skin of [0.02, 0.05]) {
      const timing: Timing = new Map();
      const { h } = await buildMud(timing, shape(skin), res, skin);
      const samples = [];
      for (let i = 0; i < SAMPLES; i++) samples.push(await measureBurial(timing, res));
      const burial = median(samples.map((s) => s.maxBurial));
      const { cells, unreached } = samples[0]!;
      const truth = expect(skin);
      // Naprawa zapycha rowek ponad sumę kul, więc z analityką porównujemy błotko bez naprawy.
      await buildMud(timing, shape(skin), res, skin, { repair: false });
      const plain = [];
      for (let i = 0; i < SAMPLES; i++) plain.push(await measureBurial(timing, res));
      const unrepaired = median(plain.map((s) => s.maxBurial));
      const ok = unreached === 0 && unrepaired >= truth - h && unrepaired <= truth + 2 * h && burial >= unrepaired;
      if (!ok) failures++;
      console.log(
        `${name.padEnd(15).slice(0, 15)} ${String(res).padStart(4)} ${(skin / h).toFixed(2).padStart(6)} ` +
          `${(burial / h).toFixed(2).padStart(9)} ${(truth / h).toFixed(2).padStart(9)} ${String(cells).padStart(7)} ${String(unreached).padStart(10)} ${(unrepaired / h).toFixed(2).padStart(12)}` +
          (ok ? "" : "  FAIL"),
      );
      const ms = ["seedNearAir", "jumpFlood", "measureBurial"].map((k) => (timing.get(k) ?? 0) / (2 * SAMPLES) / 1e6);
      timings.push(`${name.padEnd(15).slice(0, 15)} ${String(res).padStart(4)} ${ms.map((x) => x.toFixed(3).padStart(9)).join(" ")}`);
    }
  }
}
if (probe) {
  console.log(`\nGPU ms per measurement (mean of ${SAMPLES}): seedNearAir, jumpFlood (8 passes), measureBurial`);
  for (const line of timings) console.log(line);
}
device.destroy();
if (failures > 0) {
  console.error(`${failures} case(s): unrepaired burial outside [truth − h, truth + 2h], repair lowering burial, or unreached target cells`);
  process.exit(1);
}
