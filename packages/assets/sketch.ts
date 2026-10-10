#!/usr/bin/env bun
/**
 * Szkice postaci w niskiej rozdzielczości: jeden prompt, kilka seedów × kilka cfg.
 * Wyniki idą do out/<nazwa>/ jako <model>_<seed>_cfg<cfg>_<rozmiar>.png z plikiem .json obok.
 *
 *   bun sketch.ts                       # domyślne seedy i cfg
 *   bun sketch.ts --seeds 1,2 --cfg 4   # wybrane
 *   bun sketch.ts --size 512x1024       # ten sam prompt, większy
 *   bun sketch.ts --model krea2-raw     # inny model dyfuzora
 *   bun sketch.ts --sheet --size 1536x512   # arkusz: przód, tył, lewy bok
 *   bun sketch.ts --sheet --ref postać.png --size 1536x512   # arkusz z gotowego obrazu (tryb edit)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { generate, type GenerateOptions } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/generate";

// Prompt w blokach: światło, poza, styl, obiekt. Bez efektów i bez powtórzeń.
// Kolejność i treść z ręcznego testu qwen-image-2.1, który dał A-pose przy 256×512.
const LIGHTING = `Even neutral studio lighting, plain light grey background.`;

const POSE = `Full-body 3D character render in reference A-pose: legs straight, feet shoulder-width apart, arms  spread straight, palms facing the thighs.`;

const STYLE = `1940s wartime Europe. Realistic proportions, muted olive, brown and grey palette.`;

const OBJECT = `A young woman, slim build, shoulder-length wavy brown hair.
Black wool beret, olive drab military jacket with brass buttons and a brown leather belt, olive knee-length skirt, brown leather lace-up boots.`;

// Arkusz trzech rzutów (--sheet): blok układu zaraz po świetle.
const SHEET = `Character reference sheet: three full-body views of the same character side by side,
left to right: front view, rear view, left side view, separated by wide empty gaps of plain background.
Same A-pose, scale and height in all three views.`;

// Instrukcja edycji (--ref): postać bierzemy z obrazu referencyjnego.
const EDIT = `Turn the character from the reference image into a character reference sheet. Keep her face, hair, clothing, colors and proportions exactly the same.`;

const { values } = parseArgs({
  options: {
    name: { type: "string", default: "woman_beret" },
    model: { type: "string", default: "qwen-image-2.1" },
    seeds: { type: "string", default: "1,2,3,4" },
    cfg: { type: "string", default: "4,6" },
    size: { type: "string", default: "384x512" },
    steps: { type: "string" },
    sheet: { type: "boolean", default: false },
    ref: { type: "string" },
  },
});
const blocks = values.sheet ? [LIGHTING, SHEET, POSE, STYLE, OBJECT] : [LIGHTING, POSE, STYLE, OBJECT];
const PROMPT = (values.ref ? [EDIT, ...blocks] : blocks).join("\n\n");
const tag = values.ref ? "_ref" : "";
const seeds = values.seeds!.split(",").map(Number);
const cfgs = values.cfg!.split(",").map(Number);
const [width, height] = values.size!.split("x").map(Number) as [number, number];
const out = join(import.meta.dir, "out", values.name!);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, `prompt${values.sheet ? "_sheet" : ""}${tag}.txt`), `${PROMPT}\n`);

for (const cfgScale of cfgs) {
  for (const seed of seeds) {
    const file = join(out, `${values.model}${tag}_${seed}_cfg${cfgScale}_${width}x${height}.png`);
    const started = Date.now();
    const result = await generate({
      model: values.model as GenerateOptions["model"],
      prompt: PROMPT,
      width,
      height,
      seed,
      cfgScale,
      ...(values.steps ? { steps: Number(values.steps) } : {}),
      output: file,
      ...(values.ref ? { refImages: [values.ref] } : {}),
      maxVram: 8,
    });
    writeFileSync(file.replace(/\.png$/, ".json"), JSON.stringify({ model: values.model, ref: values.ref, seed, cfgScale, width, height, command: result.command }, null, 2));
    console.log(`${file.split("/").pop()}  ${((Date.now() - started) / 1000).toFixed(0)} s (sampling ${result.samplingSec ?? "?"} s)`);
  }
}
