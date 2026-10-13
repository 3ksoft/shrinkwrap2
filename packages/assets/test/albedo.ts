// Albedo obrazu (`albedo.py`) na sferze o znanym albedo: pionowe pasy w dwóch barwach, światło Lamberta z góry, z lewej
// i z przodu z otoczeniem, L = AMBIENT + (1 − AMBIENT) · max(0, n · l). Obraz to A · L w liniowym RGB. Miara: nachylenie
// β regresji log(wynik / A) na log L w pasach (bez brzegu sfery i styków pasów). Obraz z cieniowaniem ma β = 1, albedo
// bez światła β = 0, a stała skala barw nie zmienia β. Regresja idzie w pasach (każdy pas z własnym wyrazem wolnym),
// rozrzut to odchylenie jej reszty, a kontrast pasów (stosunek jasności ciemnego do jasnego w wyniku do prawdziwego)
// osobno: model może zdjąć światło i przy tym rozjaśnić ciemne barwy.
// Wyrocznia (albedo z pliku w siatce modelu) sprawdza przeniesienie ilorazu do pełnej rozdzielczości: β ≈ 0, a pasy
// zostają ostre, bo detal idzie z obrazu. Tożsamość (model zwraca obraz): β ≈ 1. Modele (argumenty, domyślnie wszystkie)
// to pomiar: β i stosunek jasności pasów do prawdziwego, mediana z trzech seedów.
//
//   bun test/albedo.ts [hunyuan] [marigold] [marigold-lighting]
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { MAGICK } from "../alpha";

const S = 2048;
const R = 0.4 * S;
const STRIPE = R / 3;
const AMBIENT = 0.35;
const LIGHT = (() => {
  const l = [-0.4, 0.6, 0.7];
  const n = Math.hypot(...l);
  return l.map((v) => v / n) as [number, number, number];
})();
const COLORS = [[196, 170, 135], [70, 52, 44]] as const;
const PROJECT = "~/Projects/laboratorium/ml-depth-pro";
/** Rozmycie ilorazu w `albedo.py` (px siatki modelu) i seedy pomiaru modeli (mediana z N). */
const SIGMA = 4;
const SEEDS = [42, 7, 1234];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.min(c, 1) ** (1 / 2.4) - 0.055);

/** Piksel sfery: oświetlenie, numer pasa i czy wchodzi do pomiaru (r < 0.9 R, dalej niż MARGIN od styku pasów). */
const MARGIN = S / 150;
const pixels: { i: number; light: number; stripe: number; measured: boolean }[] = [];
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const dx = (x + 0.5 - S / 2) / R;
    const dy = (S / 2 - y - 0.5) / R;
    const r2 = dx * dx + dy * dy;
    if (r2 >= 1) continue;
    const nz = Math.sqrt(1 - r2);
    const light = AMBIENT + (1 - AMBIENT) * Math.max(0, dx * LIGHT[0] + dy * LIGHT[1] + nz * LIGHT[2]);
    const u = (x + 0.5 - S / 2 + R) / STRIPE;
    const stripe = Math.floor(u) % 2;
    const edge = Math.min(u - Math.floor(u), Math.ceil(u) - u) * STRIPE;
    pixels.push({ i: y * S + x, light, stripe, measured: r2 < 0.81 && edge > MARGIN });
  }
}
const albedoLinear = COLORS.map((c) => c.map((v) => toLinear(v / 255)));

const write = (path: string, shade: boolean) => {
  const rgba = new Uint8Array(S * S * 4);
  for (const p of pixels) {
    for (let c = 0; c < 3; c++) rgba[4 * p.i + c] = Math.round(255 * toSrgb(albedoLinear[p.stripe]![c]! * (shade ? p.light : 1)));
    rgba[4 * p.i + 3] = 255;
  }
  Bun.spawnSync([MAGICK, "-size", `${S}x${S}`, "-depth", "8", "rgba:-", path], { stdin: rgba });
};

/** β (w pasach, każdy pas z własnym wyrazem wolnym), rozrzut reszty i stosunek jasności pasów (ciemny / jasny) do prawdziwego. */
const measure = (path: string) => {
  const rgba = new Uint8Array(Bun.spawnSync([MAGICK, path, "-depth", "8", "rgba:-"]).stdout);
  const samples: { x: number; y: number; stripe: number }[] = [];
  const sums = [0, 0];
  const lums = [0, 0];
  const counts = [0, 0];
  const lightSums = [0, 0];
  for (const p of pixels) {
    if (!p.measured) continue;
    let y = 0;
    let lum = 0;
    for (let c = 0; c < 3; c++) {
      const v = Math.max(toLinear(rgba[4 * p.i + c]! / 255), 1e-4);
      y += Math.log(v / albedoLinear[p.stripe]![c]!) / 3;
      lum += v / 3;
    }
    samples.push({ x: Math.log(p.light), y, stripe: p.stripe });
    sums[p.stripe]! += y;
    lightSums[p.stripe]! += Math.log(p.light);
    lums[p.stripe]! += lum;
    counts[p.stripe]!++;
  }
  const mean = (s: number[], k: number) => s[k]! / counts[k]!;
  let sxy = 0;
  let sxx = 0;
  for (const s of samples) {
    const dx = s.x - mean(lightSums, s.stripe);
    sxy += dx * (s.y - mean(sums, s.stripe));
    sxx += dx * dx;
  }
  const beta = sxy / sxx;
  let residual = 0;
  for (const s of samples) residual += (s.y - mean(sums, s.stripe) - beta * (s.x - mean(lightSums, s.stripe))) ** 2;
  const lum = (c: readonly number[]) => c.reduce((a, b) => a + b, 0) / 3;
  const contrast = (mean(lums, 1) / mean(lums, 0)) / (lum(albedoLinear[1]!) / lum(albedoLinear[0]!));
  return { beta, spread: Math.sqrt(residual / samples.length), contrast };
};

const dir = mkdtempSync(join(tmpdir(), "albedo-"));
const lit = join(dir, "lit.png");
const truth = join(dir, "albedo.png");
write(lit, true);
write(truth, false);

const run = (model: string, seed = 42) => {
  const t0 = performance.now();
  const out = join(dir, `${model.replace(/[:/]/g, "_")}_${seed}.png`);
  const proc = Bun.spawnSync(["uv", "run", "-q", "--project", PROJECT.replace("~", homedir()), "--with", "diffusers", "--with", "transformers", "--with", "accelerate",
    "python", join(import.meta.dir, "..", "albedo.py"), lit, out, model, `${SIGMA}`, "luma", `${seed}`]);
  if (proc.exitCode !== 0) throw new Error(`albedo.py ${model}: ${proc.stderr.toString()}`);
  return { ...measure(out), seconds: (performance.now() - t0) / 1000 };
};

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const format = (m: ReturnType<typeof measure>) => `β ${m.beta.toFixed(3)}, rozrzut ${m.spread.toFixed(3)}, kontrast pasów ×${m.contrast.toFixed(3)}`;

const input = measure(lit);
check(Math.abs(input.beta - 1) < 0.02, `obraz: ${format(input)}`);
const identity = run(`file:${lit}`);
check(Math.abs(identity.beta - 1) < 0.05 && identity.spread < 0.02, `tożsamość: ${format(identity)}`);
const oracle = run(`file:${truth}`);
check(Math.abs(oracle.beta) < 0.05 && oracle.spread < 0.03 && Math.abs(oracle.contrast - 1) < 0.03, `wyrocznia: ${format(oracle)}`);

const models = process.argv.slice(2);
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
for (const model of models.length ? models : ["hunyuan", "marigold", "marigold-lighting"]) {
  const runs = SEEDS.map((seed) => run(model, seed));
  const m = { beta: median(runs.map((r) => r.beta)), spread: median(runs.map((r) => r.spread)), contrast: median(runs.map((r) => r.contrast)) };
  const range = (k: "beta" | "contrast") => `${Math.min(...runs.map((r) => r[k])).toFixed(3)}–${Math.max(...runs.map((r) => r[k])).toFixed(3)}`;
  console.log(`     ${model} (mediana z ${SEEDS.length}): ${format(m)}; β ${range("beta")}, kontrast ${range("contrast")}, ${median(runs.map((r) => r.seconds)).toFixed(0)} s`);
}
console.log(`wyniki w ${dir}`);
if (failed) process.exit(1);
