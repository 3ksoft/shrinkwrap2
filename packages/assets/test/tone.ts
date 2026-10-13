// Barwa obrazu z tekstury celu (`toneToTexture`) na dysku o znanym wyniku, obraz 2048², siatka pracy 512².
// Obraz w OKLab: barwa bazowa, cieniowanie liniowe w L (jaśniej u góry, ±SHADE na promieniu) i szachownica ±DETAIL w L
// o boku 4 px (detal poniżej siatki pracy). Brzeg: alfa maleje liniowo przez EDGE px, a barwa jest mieszaniną postaci
// z szarym tłem w proporcji alfy (jak wycinek BiRefNetu). Tekstura: jednolita barwa innego tonu na dysku.
// Oczekiwane: niskie częstotliwości wyniku (średnia w pełnym okresie szachownicy) w r < 0.8 R równe teksturze (gradient znika),
// amplituda szachownicy bez zmian, a piksele brzegu kryjące w GUI (alfa 0.6–0.98) w barwie tekstury zamiast szarości.
import { fromLab, OPAQUE, toLab, toneToTexture } from "../tone";

const W = 2048;
const w = 512;
const R = 700;
const EDGE = 24;
const SHADE = 0.12;
const DETAIL = 0.04;
const BASE: [number, number, number] = [0.55, 0.02, 0.06];
const TARGET: [number, number, number] = [0.62, 0.05, 0.03];
const GRAY = 128;

const image = new Float32Array(W * W * 4);
const checker = (x: number, y: number) => ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 1 : -1);
for (let y = 0; y < W; y++) {
  for (let x = 0; x < W; x++) {
    const [dx, dy] = [x + 0.5 - W / 2, y + 0.5 - W / 2];
    const alpha = Math.min(1, Math.max(0, (R + EDGE / 2 - Math.hypot(dx, dy)) / EDGE));
    const i = 4 * (y * W + x);
    const rgb = fromLab(BASE[0] - (SHADE * dy) / R + DETAIL * checker(x, y), BASE[1], BASE[2]);
    for (let c = 0; c < 3; c++) image[i + c] = Math.round(alpha * rgb[c]! + (1 - alpha) * GRAY);
    image[i + 3] = Math.round(255 * alpha);
  }
}
const texture = new Uint8Array(w * w * 4);
const target = fromLab(...TARGET).map(Math.round);
for (let y = 0; y < w; y++) {
  for (let x = 0; x < w; x++) {
    if (Math.hypot(x + 0.5 - w / 2, y + 0.5 - w / 2) > (R * w) / W) continue;
    texture.set([...target, 255], 4 * (y * w + x));
  }
}

const t0 = performance.now();
const { image: out, meanShift } = toneToTexture(image, W, W, texture, w, w);
console.log(`toneToTexture ${W}² w siatce ${w}²: ${((performance.now() - t0) / 1000).toFixed(1)} s, średnie przesunięcie OKLab ${meanShift.toFixed(3)}`);

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const labAt = (img: Float32Array, i: number) => toLab(Math.round(img[i]!), Math.round(img[i + 1]!), Math.round(img[i + 2]!));

// Niskie częstotliwości: średnia L, a, b w blokach 8×8 px (pełny okres szachownicy, 2×2 piksele siatki) w r < 0.8 R.
const block = (2 * W) / w;
let worst = [0, 0, 0];
let worstInput = [0, 0, 0];
for (let by = 0; by < W / block; by++) {
  for (let bx = 0; bx < W / block; bx++) {
    if (Math.hypot((bx + 0.5) * block - W / 2, (by + 0.5) * block - W / 2) > 0.8 * R) continue;
    const sums = [0, 0, 0];
    const input = [0, 0, 0];
    for (let y = by * block; y < (by + 1) * block; y++) {
      for (let x = bx * block; x < (bx + 1) * block; x++) {
        const i = 4 * (y * W + x);
        labAt(out, i).forEach((v, c) => (sums[c]! += v / block ** 2));
        labAt(image, i).forEach((v, c) => (input[c]! += v / block ** 2));
      }
    }
    worst = worst.map((v, c) => Math.max(v, Math.abs(sums[c]! - TARGET[c]!)));
    worstInput = worstInput.map((v, c) => Math.max(v, Math.abs(input[c]! - TARGET[c]!)));
  }
}
const f = (v: number[]) => v.map((x) => x.toFixed(4)).join(" / ");
check(Math.max(...worst) < 0.01, `niskie częstotliwości w r < 0.8 R: największa różnica L / a / b do tekstury ${f(worst)} (obraz ${f(worstInput)})`);

// Detal: różnica średniego L pól szachownicy +1 i −1 w r < 0.8 R.
const amplitude = (img: Float32Array) => {
  const s = [0, 0];
  const n = [0, 0];
  for (let y = 0; y < W; y += 3) {
    for (let x = 0; x < W; x += 3) {
      if (Math.hypot(x + 0.5 - W / 2, y + 0.5 - W / 2) > 0.8 * R) continue;
      const k = checker(x, y) > 0 ? 0 : 1;
      s[k]! += labAt(img, 4 * (y * W + x))[0];
      n[k]!++;
    }
  }
  return (s[0]! / n[0]! - s[1]! / n[1]!) / 2;
};
const [before, after] = [amplitude(image), amplitude(out)];
check(Math.abs(after / before - 1) < 0.03, `szachownica: amplituda L ${before.toFixed(4)} → ${after.toFixed(4)}`);

// Brzeg kryjący w GUI: odległość OKLab do tekstury (bez szachownicy, którą brzeg uśrednia).
let edge = 0;
let edgeInput = 0;
let edgeCount = 0;
for (let i = 0; i < W * W; i++) {
  const alpha = image[4 * i + 3]! / 255;
  if (alpha < 0.6 || alpha >= OPAQUE) continue;
  const d = (lab: [number, number, number]) => Math.hypot(lab[0] - TARGET[0], lab[1] - TARGET[1], lab[2] - TARGET[2]);
  edge = Math.max(edge, d(labAt(out, 4 * i)));
  edgeInput = Math.max(edgeInput, d(labAt(image, 4 * i)));
  edgeCount++;
}
check(edge < 0.03, `brzeg (alfa 0.6–${OPAQUE}, ${edgeCount} px): największa odległość OKLab do tekstury ${edge.toFixed(4)} (obraz ${edgeInput.toFixed(4)})`);
if (failed) process.exit(1);
