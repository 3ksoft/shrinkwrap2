#!/usr/bin/env bun
/**
 * Obrazy rzutu (obraz z generatora i jego warianty albedo, `albedo.py`) zestawione z teksturą Trellisa w tym samym
 * rzucie (`renderTexture`, rejestracja z `sheet.json` jak w `align.ts`). Tekstura Trellisa to albedo bez światła, więc
 * cieniowanie obrazu widać w zmienności ilorazu obraz / tekstura. Miara: log-iloraz jasności (liniowej) obu obrazów
 * rozmytych gaussem SIGMA px siatki WORK w masce, w części wspólnej sylwetek zwężonej o ERODE px (brzeg i drobne
 * przesunięcia wnętrza obrazu względem modelu). Wypisuje odporny rozrzut (1.4826 · mediana |odchyłek od mediany|)
 * i nachylenie log-ilorazu względem wysokości (światło z góry ciemni doły postaci).
 *
 *   bun albedo-compare.ts out/agent_f/agent_f.sheet.json out/agent_f/agent_f.glb out/agent_f/front_up.png albedo.png...
 */
import { readFileSync } from "node:fs";
import { parseModel } from "../gui/src/mesh";
import { registerSheet, sheetPixel, type SheetSpec } from "../gui/src/sheet";
import { rasterize, renderTexture } from "./align";
import { MAGICK } from "./alpha";
import type { Vec2 } from "./mesh2d";

const WORK = 1024;
const SIGMA = 8;
const ERODE = 6;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const run = (...args: (string | { stdin: Uint8Array })[]) => {
  const stdin = args.find((a): a is { stdin: Uint8Array } => typeof a !== "string");
  const proc = Bun.spawnSync([MAGICK, ...args.filter((a): a is string => typeof a === "string")], stdin ? { stdin: stdin.stdin } : {});
  if (proc.exitCode !== 0) throw new Error(`magick: ${proc.stderr.toString()}`);
  return proc.stdout;
};

/** Rozmycie gaussa w masce: blur(v · m) / blur(m), osobno w osiach. */
function maskedBlur(values: Float32Array, mask: Uint8Array, w: number, h: number, sigma: number) {
  const radius = Math.ceil(3 * sigma);
  const kernel = Float32Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-0.5 * ((i - radius) / sigma) ** 2));
  const pass = (src: Float32Array, horizontal: boolean) => {
    const dst = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -radius; k <= radius; k++) {
          const [xx, yy] = horizontal ? [x + k, y] : [x, y + k];
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          s += kernel[k + radius]! * src[yy * w + xx]!;
        }
        dst[y * w + x] = s;
      }
    }
    return dst;
  };
  const weighted = Float32Array.from(values, (v, i) => v * mask[i]!);
  const num = pass(pass(weighted, true), false);
  const den = pass(pass(Float32Array.from(mask), true), false);
  return Float32Array.from(num, (v, i) => v / Math.max(den[i]!, 1e-6));
}

function erode(mask: Uint8Array, w: number, h: number, r: number) {
  let cur = mask;
  for (let k = 0; k < r; k++) {
    const next = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        next[i] = cur[i]! & cur[i - 1]! & cur[i + 1]! & cur[i - w]! & cur[i + w]!;
      }
    }
    cur = next;
  }
  return cur;
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
};

const [specPath, modelPath, ...images] = process.argv.slice(2);
if (!specPath || !modelPath || !images.length) throw new Error("podaj sheet.json, model i obrazy");
const spec = JSON.parse(readFileSync(specPath, "utf8")) as SheetSpec;
const [W, H] = run("identify", "-format", "%w %h", images[0]!).toString().split(" ").map(Number) as [number, number];
const [w, h] = W >= H ? [WORK, Math.round((WORK * H) / W)] : [Math.round((WORK * W) / H), WORK];
const model = parseModel(modelPath, readFileSync(modelPath).buffer as ArrayBuffer);
if (!model.uvs || !model.texture) throw new Error("model bez tekstury");
const view = registerSheet(model.positions, spec)[0]!;
const points = Array.from({ length: model.positions.length / 3 }, (_, i): Vec2 => {
  const [px, py] = sheetPixel(view, model.positions[3 * i]!, model.positions[3 * i + 1]!, model.positions[3 * i + 2]!);
  return { x: (px * w) / W, y: (py * h) / H };
});
const toward = Float32Array.from({ length: model.positions.length / 3 }, (_, i) =>
  -(model.positions[3 * i]! * view.forward[0] + model.positions[3 * i + 1]! * view.forward[1] + model.positions[3 * i + 2]! * view.forward[2]));
const ext = model.texture.mimeType.split("/")[1]!;
const [tw, th] = run("identify", "-format", "%w %h", `${ext}:-`, { stdin: model.texture.bytes }).toString().split(" ").map(Number) as [number, number];
const texture = new Uint8Array(run(`${ext}:-`, "-depth", "8", "rgb:-", { stdin: model.texture.bytes }));
const rendered = renderTexture(points, toward, model.indices, model.uvs, texture, tw, th, w, h);
const targetMask = new Uint8Array(w * h);
rasterize(points, model.indices, w, h, targetMask);

const luminance = (rgba: Uint8Array) => Float32Array.from({ length: w * h }, (_, i) =>
  0.2126 * toLinear(rgba[4 * i]! / 255) + 0.7152 * toLinear(rgba[4 * i + 1]! / 255) + 0.0722 * toLinear(rgba[4 * i + 2]! / 255));
const read = (path: string) => new Uint8Array(run(path, "-resize", `${w}x${h}!`, "-depth", "8", "rgba:-"));
const first = read(images[0]!);
const mask = erode(Uint8Array.from({ length: w * h }, (_, i) => (targetMask[i]! && first[4 * i + 3]! > 250 ? 1 : 0)), w, h, ERODE);
const textureLum = maskedBlur(luminance(rendered), mask, w, h, SIGMA);
const inside = [...mask.keys()].filter((i) => mask[i]);
for (const path of images) {
  const lum = maskedBlur(luminance(read(path)), mask, w, h, SIGMA);
  const logs = inside.map((i) => Math.log(Math.max(lum[i]!, 1e-5) / Math.max(textureLum[i]!, 1e-5)));
  const m = median(logs);
  const spread = 1.4826 * median(logs.map((v) => Math.abs(v - m)));
  // Nachylenie względem wysokości w sylwetce (od stóp 0 do czubka głowy 1).
  const ys = inside.map((i) => Math.floor(i / w));
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const hs = ys.map((y) => (bottom - y) / (bottom - top));
  const mh = hs.reduce((a, b) => a + b, 0) / hs.length;
  const ml = logs.reduce((a, b) => a + b, 0) / logs.length;
  let sxy = 0;
  let sxx = 0;
  for (let k = 0; k < hs.length; k++) {
    sxy += (hs[k]! - mh) * (logs[k]! - ml);
    sxx += (hs[k]! - mh) ** 2;
  }
  console.log(`${path}: rozrzut ${spread.toFixed(3)}, nachylenie z wysokością ${(sxy / sxx).toFixed(3)} (${inside.length} px)`);
}
