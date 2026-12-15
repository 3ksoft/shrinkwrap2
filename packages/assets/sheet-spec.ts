#!/usr/bin/env bun
/**
 * Opis arkusza rzutów dla GUI: `<model>.sheet.json` z obrazem, kamerą każdego rzutu i sylwetką.
 * Sylwetki jak w split.ts: kolumny tła rozdzielają postacie, obwiednia po wierszach z pikselami postaci.
 * Piksel postaci: alfa > 8, gdy obraz ją ma (qwen z przezroczystym tłem); inaczej odległość od koloru tła.
 * Kotwica pozioma to średnia kolumna pikseli postaci w dolnej połowie (biodra i nogi, poniżej rąk):
 * rozłożone ręce w modelu i na obrazie leżą inaczej, więc środek obwiedni przesuwa rzut w bok.
 *
 *   bun sheet-spec.ts out/arkusz.png out/model.sheet.json [--views front,back,right] [--count 3]
 *
 * Kamery (od modelu do kamery, glTF: przód +Z, lewy bok postaci +X): front, back, left, right i 34 (ujęcie 3/4 z góry,
 * yaw 45°, pitch 30°: tylko start szerokiego przeglądu pozy w `pose.ts`).
 */
import { basename, dirname, relative } from "node:path";
import { parseArgs } from "node:util";

import { MAGICK } from "./alpha";
const CAMERAS: Record<string, [number, number, number]> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [1, 0, 0],
  right: [-1, 0, 0],
  "34": [Math.SQRT1_2 * Math.cos(Math.PI / 6), 0.5, Math.SQRT1_2 * Math.cos(Math.PI / 6)],
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { views: { type: "string", default: "front,back,right" }, count: { type: "string" } },
});
const [input, output] = positionals;
if (!input || !output) throw new Error("podaj arkusz i plik .sheet.json");
const names = values.views!.split(",");
for (const name of names) if (!CAMERAS[name]) throw new Error(`nieznany rzut ${name}: ${Object.keys(CAMERAS).join(", ")}`);

const [W, H] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", input]).stdout.toString().split(" ").map(Number) as [number, number];
const rgba = new Uint8Array(Bun.spawnSync([MAGICK, input, "-depth", "8", "rgba:-"]).stdout);

// Tło: mediana obwódki kadru. Przezroczyste tło (alfa ≤ 8) daje maskę z alfy; obraz RGBA z pełną alfą
// (qwen z opisanym tłem) idzie przez kolor tła, jak RGB.
const ring: number[][] = [];
for (let x = 0; x < W; x += 4) for (const y of [0, H - 1]) ring.push([...rgba.subarray(4 * (y * W + x), 4 * (y * W + x) + 4)]);
for (let y = 0; y < H; y += 4) for (const x of [0, W - 1]) ring.push([...rgba.subarray(4 * (y * W + x), 4 * (y * W + x) + 4)]);
const bg = [0, 1, 2, 3].map((c) => ring.map((v) => v[c]!).sort((a, b) => a - b)[ring.length >> 1]!);
const alpha = bg[3]! <= 8;
const figure = (x: number, y: number) => {
  const i = 4 * (y * W + x);
  if (alpha) return rgba[i + 3]! > 8;
  return Math.hypot(rgba[i]! - bg[0]!, rgba[i + 1]! - bg[1]!, rgba[i + 2]! - bg[2]!) > 30;
};

const column = new Uint32Array(W);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (figure(x, y)) column[x]!++;
const runs: [number, number][] = [];
for (let x = 0; x < W; ) {
  if (column[x]! <= 2) { x++; continue; }
  const start = x;
  while (x < W && column[x]! > 2) x++;
  if (x - start >= 8) runs.push([start, x - 1]);
}
const count = values.count ? Number(values.count) : names.length;
if (runs.length !== count) throw new Error(`znaleziono ${runs.length} sylwetek, oczekiwano ${count}: ${runs.map(([a, b]) => `${a}–${b}`).join(", ")}`);

const views = runs.map(([x0, x1], k) => {
  let y0 = H;
  let y1 = -1;
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = x0; x <= x1; x++) if (figure(x, y)) n++;
    if (n > 2) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  const h = y1 - y0 + 1;
  let sum = 0;
  let n = 0;
  for (let y = y0 + Math.round(0.5 * h); y <= y0 + Math.round(0.9 * h); y++) {
    for (let x = x0; x <= x1; x++) if (figure(x, y)) { sum += x; n++; }
  }
  const name = names[k]!;
  return { name, camera: CAMERAS[name], rect: [x0, y0, x1 - x0 + 1, h], anchor: sum / n };
});

await Bun.write(output, `${JSON.stringify({ image: relative(dirname(output), input), views }, null, 2)}\n`);
console.log(`${basename(output)}: ${views.map((v) => `${v.name} [${v.rect.join(", ")}] kotwica ${v.anchor.toFixed(1)}`).join("; ")}`);
