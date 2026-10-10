#!/usr/bin/env bun
/**
 * Inny widok tej samej postaci z obrazu referencyjnego (qwen-image-2.1 w trybie edit).
 * Prompt mówi tylko, co się zmienia (kamera) i co zostaje; nie opisuje zawartości obrazu,
 * żeby opis nie walczył z referencją.
 *
 *   bun view.ts --ref out/woman_beret/x.png                 # widok z tyłu
 *   bun view.ts --ref x.png --view left --seeds 1,2         # lewy bok, dwa seedy
 *   bun view.ts --ref sheet.png --sheet --view three-quarter --size 768x1024
 *                                                           # jedna postać z arkusza rzutów
 */
import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { generate } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/generate";

const CAMERA: Record<string, string> = {
  back: "Rear view: the camera is rotated 180 degrees around the figure and looks at its back.",
  left: "Side view: the camera is rotated 90 degrees around the figure and looks at its left side.",
  right: "Side view: the camera is rotated 90 degrees around the figure and looks at its right side.",
  "three-quarter": "Three-quarter view: the camera is rotated 45 degrees around the figure to its right and slightly raised.",
};

const KEEP = `Keep everything else exactly as in the reference image.`;

const { values } = parseArgs({
  options: {
    ref: { type: "string" },
    view: { type: "string", default: "back" },
    seeds: { type: "string", default: "1" },
    cfg: { type: "string", default: "6" },
    size: { type: "string", default: "1024x1024" },
    sheet: { type: "boolean", default: false },
  },
});
if (!values.ref) throw new Error("--ref <obraz> jest wymagane");
const camera = CAMERA[values.view!];
if (!camera) throw new Error(`--view: ${Object.keys(CAMERA).join(", ")}`);
// Z arkusza rzutów zmienia się też układ (trzy postacie → jedna), więc trzeba to powiedzieć wprost.
const SHEET = `A single full-body figure of the character shown in the reference sheet.`;
const prompt = values.sheet ? `${SHEET}\n\n${camera}\n\n${KEEP}` : `${camera}\n\n${KEEP}`;
const [width, height] = values.size!.split("x").map(Number) as [number, number];
const ref = values.ref;

for (const seed of values.seeds!.split(",").map(Number)) {
  const output = join(dirname(ref), `${basename(ref, ".png")}_${values.view}_${seed}.png`);
  const started = Date.now();
  const result = await generate({
    model: "qwen-image-2.1",
    prompt,
    refImages: [ref],
    width,
    height,
    seed,
    cfgScale: Number(values.cfg),
    output,
  });
  writeFileSync(output.replace(/\.png$/, ".json"), JSON.stringify({ ref, view: values.view, seed, cfgScale: Number(values.cfg), prompt, command: result.command }, null, 2));
  console.log(`${basename(output)}  ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
