#!/usr/bin/env bun
/**
 * Postacie ze slan/tools/gen-assets.ts w dwóch krokach:
 * 1. ujęcie 3/4 w niskiej rozdzielczości (txt2img),
 * 2. arkusz trzech rzutów z tego ujęcia jako referencji (tryb edit).
 * Wyniki: out/characters/<id>_<seed>_34_<rozmiar>.png i <id>_<seed>_sheet_<rozmiar>.png.
 * Istniejące ujęcie 3/4 nie jest liczone ponownie.
 *
 *   bun characters.ts                               # wszystkie postacie, seed 1
 *   bun characters.ts --only agent_f,trooper --seeds 1,2
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { generate } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/generate";
import { CHARACTERS, EDIT, LIGHTING, POSE, POSE_TURNED, SHEET, STYLE, THREE_QUARTER } from "./prompts";

const { values } = parseArgs({
  options: {
    only: { type: "string" },
    seeds: { type: "string", default: "1" },
    cfg: { type: "string", default: "6" },
    "sheet-cfg": { type: "string", default: "4" },
    size: { type: "string", default: "384x512" },
    "sheet-size": { type: "string", default: "1024x512" },
  },
});
const ids = values.only ? values.only.split(",") : Object.keys(CHARACTERS);
const size = (s: string) => s.split("x").map(Number) as [number, number];
const out = join(import.meta.dir, "out", "characters");
mkdirSync(out, { recursive: true });

async function run(file: string, prompt: string, [width, height]: [number, number], seed: number, cfgScale: number, ref?: string) {
  const started = Date.now();
  const result = await generate({
    model: "qwen-image-2.1",
    prompt,
    width,
    height,
    seed,
    cfgScale,
    ...(ref ? { refImages: [ref] } : {}),
    output: file,
    maxVram: 8,
  });
  writeFileSync(file.replace(/\.png$/, ".json"), JSON.stringify({ seed, cfgScale, ref, prompt, command: result.command }, null, 2));
  console.log(`${file.split("/").pop()}  ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

for (const seed of values.seeds!.split(",").map(Number)) {
  for (const id of ids) {
    const desc = CHARACTERS[id];
    if (!desc) throw new Error(`nieznana postać: ${id}`);
    const object = `${desc}.`;
    const view = join(out, `${id}_${seed}_34_${values.size}.png`);
    if (!existsSync(view)) await run(view, [LIGHTING, THREE_QUARTER, POSE_TURNED, STYLE, object].join("\n\n"), size(values.size!), seed, Number(values.cfg));
    const sheet = join(out, `${id}_${seed}_sheet_${values["sheet-size"]}.png`);
    await run(sheet, [EDIT, LIGHTING, SHEET, POSE, STYLE, object].join("\n\n"), size(values["sheet-size"]!), seed, Number(values["sheet-cfg"]), view);
  }
}
