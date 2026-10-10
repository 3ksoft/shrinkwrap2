#!/usr/bin/env bun
/**
 * Arkusz trzech rzutów dla przedmiotów: przód, tył, lewy bok, z przerwami z tła.
 * Opisy i styl z slan/tools/gen-assets.ts (zestaw props). Wyniki: out/items/<id>_<seed>_<rozmiar>.png.
 *
 *   bun items.ts                              # domyślne przedmioty, 1024×512
 *   bun items.ts --only radio,safe --seeds 1,2
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { generate } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/generate";

const LIGHTING = `Even neutral studio lighting, plain light grey background.`;

const SHEET = `Object reference sheet: three views of the same object side by side,
left to right: front view, rear view, left side view, separated by wide empty gaps of plain background.
Same scale and height in all three views.`;

// Jak blok pozy postaci, tylko bez pozy.
const RENDER = `3D object render.`;

const STYLE = `1940s noir city style. Sci-fi Atom Punk, retro-futuristic.`;

const ITEMS: Record<string, string> = {
  radio: "a vacuum-tube radio cabinet, walnut wood with a brass grille",
  safe: "a heavy steel office safe with a brass combination dial, a handle and riveted edges",
  streetlamp: "a cast-iron Art Deco street lamp with a frosted glass lantern",
  luggagecart: "a railway station luggage trolley with two iron wheels carrying a stack of leather suitcases",
};

const { values } = parseArgs({
  options: {
    only: { type: "string" },
    seeds: { type: "string", default: "1" },
    cfg: { type: "string", default: "6" },
    size: { type: "string", default: "1024x512" },
  },
});
const ids = values.only ? values.only.split(",") : Object.keys(ITEMS);
const [width, height] = values.size!.split("x").map(Number) as [number, number];
const out = join(import.meta.dir, "out", "items");
mkdirSync(out, { recursive: true });

for (const seed of values.seeds!.split(",").map(Number)) {
  for (const id of ids) {
    const desc = ITEMS[id];
    if (!desc) throw new Error(`nieznany przedmiot: ${id}`);
    const prompt = [LIGHTING, SHEET, RENDER, STYLE, `A single isolated object: ${desc}.`].join("\n\n");
    const file = join(out, `${id}_${seed}_${width}x${height}.png`);
    const started = Date.now();
    const result = await generate({
      model: "qwen-image-2.1",
      prompt,
      width,
      height,
      seed,
      cfgScale: Number(values.cfg),
      output: file,
    });
    writeFileSync(file.replace(/\.png$/, ".json"), JSON.stringify({ id, seed, cfgScale: Number(values.cfg), prompt, command: result.command }, null, 2));
    console.log(`${id}_${seed}_${width}x${height}.png  ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
}
