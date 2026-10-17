#!/usr/bin/env bun
/**
 * Płótno ujęcia z przodu: model Trellisa w rzucie ortograficznym z przodu (kamera +Z, glTF), wyśrodkowany w kwadracie
 * `side`², dłuższy bok obwiedni rzutu to FILL boku. Dwa warianty:
 * - `model`: tekstura Trellisa na szarym tle (BACKGROUND, jak tło generacji),
 * - `depth`: głębia 8-bit, tło 0, widoczna powierzchnia od FAR (percentyl LOW) do 255 (najbliżej); skala z min–max
 *   całego modelu zostawiała przednią ścianę prawie białą.
 * Obwiednia rzutu w pikselach idzie do `<wyjście>.json` (rect jak w `sheet.json`).
 *
 *   bun front-canvas.ts out/nixie/nixie.glb out/nixie/front_canvas.png [--canvas model|depth] [--side 1024]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseModel } from "../gui/src/mesh";
import { registerSheet, sheetPixel, type SheetSpec } from "../gui/src/sheet";
import { renderDepth, renderTexture } from "./align";
import { MAGICK } from "./alpha";

const FILL = 0.8;
const FAR = 40;
const LOW = 0.01;
const BACKGROUND = "rgb(200,200,198)";
const CAMERA: [number, number, number] = [0, 0, 1];

export type Canvas = "model" | "depth";

/** Płótno `canvas` modelu `modelPath` w `output` (PNG `side`²); zwraca obwiednię rzutu w pikselach. */
export function frontCanvas(modelPath: string, canvas: Canvas, side: number, output: string) {
  const model = parseModel(modelPath, readFileSync(modelPath).buffer as ArrayBuffer);
  const p = model.positions;
  let [xMin, xMax, yMin, yMax] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    [xMin, xMax] = [Math.min(xMin, p[i]!), Math.max(xMax, p[i]!)];
    [yMin, yMax] = [Math.min(yMin, p[i + 1]!), Math.max(yMax, p[i + 1]!)];
  }
  const scale = (FILL * side) / Math.max(xMax - xMin, yMax - yMin);
  const [w, h] = [(xMax - xMin) * scale, (yMax - yMin) * scale];
  const rect: [number, number, number, number] = [(side - w) / 2, (side - h) / 2, w, h];
  const spec: SheetSpec = { image: "", views: [{ name: "front", camera: CAMERA, rect }] };
  const view = registerSheet(p, spec)[0]!;
  const n = p.length / 3;
  const points = Array.from({ length: n }, (_, i) => {
    const [x, y] = sheetPixel(view, p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!);
    return { x, y };
  });
  const toward = Float32Array.from({ length: n }, (_, i) => p[3 * i + 2]!);
  const write = (format: string, pixels: Uint8Array, ...after: string[]) => {
    const proc = Bun.spawnSync([MAGICK, "-size", `${side}x${side}`, "-depth", "8", `${format}:-`, ...after, `PNG24:${output}`], { stdin: pixels });
    if (proc.exitCode !== 0) throw new Error(`front-canvas: ${proc.stderr.toString()}`);
  };
  if (canvas === "depth") {
    const depth = renderDepth(points, toward, model.indices, side, side);
    const valid = depth.filter((v) => !Number.isNaN(v)).sort();
    const [lo, hi] = [valid[Math.floor(LOW * (valid.length - 1))]!, valid[valid.length - 1]!];
    write("gray", Uint8Array.from(depth, (v) => (Number.isNaN(v) ? 0 : Math.round(FAR + (255 - FAR) * Math.max(0, (v - lo) / (hi - lo))))));
  } else {
    if (!model.texture || !model.uvs) throw new Error(`${modelPath}: model bez tekstury`);
    const ext = model.texture.mimeType.split("/")[1]!;
    const [tw, th] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", `${ext}:-`], { stdin: model.texture.bytes }).stdout.toString().split(" ").map(Number) as [number, number];
    const texture = new Uint8Array(Bun.spawnSync([MAGICK, `${ext}:-`, "-depth", "8", "rgb:-"], { stdin: model.texture.bytes }).stdout);
    write("rgba", renderTexture(points, toward, model.indices, model.uvs, texture, tw, th, side, side), "-background", BACKGROUND, "-flatten");
  }
  return rect;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { side: { type: "string", default: "1024" }, canvas: { type: "string", default: "model" } } });
  const [modelPath, output] = positionals;
  if (!modelPath || !output) throw new Error("podaj model .glb i wyjście .png");
  if (values.canvas !== "model" && values.canvas !== "depth") throw new Error("--canvas: model, depth");
  const side = Number(values.side);
  const rect = frontCanvas(modelPath, values.canvas, side, output);
  writeFileSync(output.replace(/\.png$/, ".json"), `${JSON.stringify({ side, rect }, null, 2)}\n`);
  console.log(`${output}: ${values.canvas}, ${side}², obwiednia [${rect.map((v) => v.toFixed(0)).join(", ")}]`);
}
