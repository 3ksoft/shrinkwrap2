#!/usr/bin/env bun
/**
 * Głębia względna obrazu arkusza dla rzutu w GUI: Depth Anything V2 Small (ONNX przez transformers.js, CPU, wagi
 * w ~/Models/transformers; Small ma licencję Apache-2.0, Base i Large niekomercyjną). Wejście to obraz z alfą,
 * złożony na szarym tle, na jakim powstał; model dostaje go w ok. DEPTH_SIDE px na dłuższym boku (domyślne 518
 * rozmywało twarz, 1540 przepuszczało do głębi rysunek twarzy). Wynik w tej samej siatce co obraz, przeskalowany
 * do OUT_SIDE px na dłuższym boku: uint16 LE, 0 = najdalej, 65535 = najbliżej (głębia odwrotna, jak z modelu),
 * znormalizowany po pikselach sylwetki.
 *
 *   bun depth.ts out/patrolman/front_up.png out/patrolman/front_depth.bin
 */
import { env, pipeline, RawImage } from "@huggingface/transformers";
import { writeFileSync } from "node:fs";
import { MAGICK } from "./alpha";

const DEPTH_SIDE = 1036;
const OUT_SIDE = 1024;
const PATCH = 14;

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error("podaj obraz z alfą i plik .bin");
env.cacheDir = "/home/kr/Models/transformers";

const run = (...args: string[]) => {
  const proc = Bun.spawnSync([MAGICK, ...args]);
  if (proc.exitCode !== 0) throw new Error(`magick ${args.join(" ")}: ${proc.stderr.toString()}`);
  return proc.stdout;
};
const [W, H] = run("identify", "-format", "%w %h", input).toString().split(" ").map(Number) as [number, number];
const [w, h] = W >= H ? [OUT_SIDE, Math.round((OUT_SIDE * H) / W)] : [Math.round((OUT_SIDE * W) / H), OUT_SIDE];
const rgb = new Uint8Array(run(input, "-resize", `${w}x${h}!`, "-background", "#808080", "-alpha", "remove", "-alpha", "off", "-depth", "8", "rgb:-"));
const alpha = new Uint8Array(run(input, "-resize", `${w}x${h}!`, "-alpha", "extract", "-depth", "8", "gray:-"));

const estimate: any = await pipeline("depth-estimation", "onnx-community/depth-anything-v2-small", { dtype: "fp32" });
const fit = (side: number) => Math.max(PATCH, Math.round((DEPTH_SIDE * side) / Math.max(w, h) / PATCH) * PATCH);
estimate.processor.image_processor.size = { width: fit(w), height: fit(h) };
const result = await estimate(new RawImage(rgb, w, h, 3));
// `depth` z pipeline jest 8-bitowy; precyzję daje surowa predykcja, przeskalowana dwuliniowo do siatki obrazu.
const predicted = result.predicted_depth as { data: Float32Array; dims: number[] };
const [ph, pw] = predicted.dims.slice(-2) as [number, number];
const sample = (x: number, y: number) => {
  const fx = Math.min(Math.max(((x + 0.5) * pw) / w - 0.5, 0), pw - 1);
  const fy = Math.min(Math.max(((y + 0.5) * ph) / h - 0.5, 0), ph - 1);
  const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
  const [x1, y1] = [Math.min(x0 + 1, pw - 1), Math.min(y0 + 1, ph - 1)];
  const [tx, ty] = [fx - x0, fy - y0];
  const d = predicted.data;
  return (1 - ty) * ((1 - tx) * d[y0 * pw + x0]! + tx * d[y0 * pw + x1]!) + ty * ((1 - tx) * d[y1 * pw + x0]! + tx * d[y1 * pw + x1]!);
};
const values = new Float32Array(w * h);
let lo = Infinity;
let hi = -Infinity;
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const v = sample(x, y);
    values[y * w + x] = v;
    if (alpha[y * w + x]! > 128) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  }
}
const out = new Uint16Array(w * h);
for (let i = 0; i < w * h; i++) out[i] = Math.round(65535 * Math.min(Math.max((values[i]! - lo) / (hi - lo), 0), 1));
writeFileSync(output, out);
console.log(`${output}: ${w}×${h}, model ${pw}×${ph}`);
console.log(JSON.stringify({ file: output.split("/").pop(), width: w, height: h }));
