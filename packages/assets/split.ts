#!/usr/bin/env bun
/**
 * Tnie obraz z kilkoma postaciami na osobne kadry po pustych kolumnach tła.
 * Każda postać: obwiednia + margines, dopełnienie do kwadratu kolorem tła (bez rozciągania),
 * przeskalowanie do --size. Wyniki obok wejścia jako <nazwa>_part<k>_<size>.png.
 *
 *   bun split.ts <obraz.png> [--size 512] [--only 0,2] [--count 3]
 *
 * --count: ile postaci jest na obrazie. Gdy pustych przerw jest za mało (np. stykające się dłonie),
 * najszerszy blok dzieli się w kolumnie z najmniejszą liczbą pikseli postaci w jego środkowej części.
 */
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";

const MAGICK = "/nix/store/i22x77kkpiss54gc4xrddx5kv7bk8inf-imagemagick-7.1.2-31/bin/magick";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { size: { type: "string", default: "512" }, only: { type: "string" }, count: { type: "string" } },
});
const input = positionals[0];
if (!input) throw new Error("podaj obraz");
const size = Number(values.size);

const [W, H] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", input]).stdout.toString().split(" ").map(Number) as [number, number];
const rgb = new Uint8Array(Bun.spawnSync([MAGICK, input, "-depth", "8", "rgb:-"]).stdout);

// Kolor tła: mediana obwódki kadru.
const ring: number[][] = [];
for (let x = 0; x < W; x += 4) for (const y of [0, H - 1]) ring.push([rgb[3 * (y * W + x)]!, rgb[3 * (y * W + x) + 1]!, rgb[3 * (y * W + x) + 2]!]);
for (let y = 0; y < H; y += 4) for (const x of [0, W - 1]) ring.push([rgb[3 * (y * W + x)]!, rgb[3 * (y * W + x) + 1]!, rgb[3 * (y * W + x) + 2]!]);
const bg = [0, 1, 2].map((c) => ring.map((v) => v[c]!).sort((a, b) => a - b)[ring.length >> 1]!);
const hex = `#${bg.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

// Piksel postaci: wyraźnie dalej od tła niż szum i gradient tła.
const figure = (x: number, y: number) => {
  const i = 3 * (y * W + x);
  return Math.hypot(rgb[i]! - bg[0]!, rgb[i + 1]! - bg[1]!, rgb[i + 2]! - bg[2]!) > 30;
};
const column = new Uint32Array(W);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (figure(x, y)) column[x]!++;

// Postacie to ciągi kolumn z więcej niż kilkoma pikselami postaci; krótkie ciągi to szum.
const runs: [number, number][] = [];
for (let x = 0; x < W; ) {
  if (column[x]! <= 2) { x++; continue; }
  const start = x;
  while (x < W && column[x]! > 2) x++;
  if (x - start >= 8) runs.push([start, x - 1]);
}
const count = values.count ? Number(values.count) : runs.length;
while (runs.length < count) {
  let widest = 0;
  runs.forEach(([a, b], k) => { if (b - a > runs[widest]![1] - runs[widest]![0]) widest = k; });
  const [a, b] = runs[widest]!;
  let cut = a, least = Infinity;
  for (let x = a + Math.round(0.2 * (b - a)); x <= b - Math.round(0.2 * (b - a)); x++) if (column[x]! < least) { least = column[x]!; cut = x; }
  runs.splice(widest, 1, [a, cut - 1], [cut + 1, b]);
}
console.log(`${basename(input)}: tło ${hex}, postacie w kolumnach ${runs.map(([a, b]) => `${a}–${b}`).join(", ")}`);

const only = values.only ? values.only.split(",").map(Number) : runs.map((_, k) => k);
for (const k of only) {
  const run = runs[k];
  if (!run) throw new Error(`nie ma postaci ${k}`);
  const [x0, x1] = run;
  let y0 = H, y1 = -1;
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = x0; x <= x1; x++) if (figure(x, y)) n++;
    if (n > 2) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  // Kadr dokładnie po kolumnach postaci (bez wchodzenia w sąsiadów); margines dokłada dopełnienie tłem.
  const margin = Math.round(0.05 * (y1 - y0));
  const left = x0, top = y0, width = x1 - x0 + 1, height = y1 - y0 + 1;
  const side = Math.max(width, height) + 2 * margin;
  const out = join(dirname(input), `${basename(input, ".png")}_part${k}_${size}.png`);
  Bun.spawnSync([MAGICK, input, "-crop", `${width}x${height}+${left}+${top}`, "+repage", "-background", hex, "-gravity", "center", "-extent", `${side}x${side}`, "-resize", `${size}x${size}`, out]);
  console.log(`  postać ${k}: ${width}×${height} od (${left}, ${top}) → ${basename(out)}`);
}
