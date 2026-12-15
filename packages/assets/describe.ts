#!/usr/bin/env bun
/**
 * Opis obrazu przez Qwen3-VL (ten sam model, który qwen-image ma jako enkoder), w polach jak rozbiór
 * kadru: styl, wygląd, poza, ubranie, kadr, kamera, światło, materiały, kolory. Z dobrego obrazu
 * dostajemy w ten sposób słownictwo, które generator rozumie, zamiast pisać prompt od zera.
 * Wynik obok obrazu jako `<obraz>.describe.json`. Arkusz rzutów (`--sheet`) ma własne pola: układ,
 * kolejność rzutów, kierunek profilu, odstępy i spójność postaci między rzutami.
 *
 *   bun describe.ts out/policewoman.png
 *   bun describe.ts --sheet out/sheet.png
 *   bun describe.ts --gpu-layers 24 out/obraz.png   # przy otwartym GUI
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { complete } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/llama";

const SUBJECT = {
  subject: "main subject in one phrase",
  visualStyle: "rendering style, surfaces, overall aesthetic",
  appearance: "face, skin, hair, age, body build",
  pose: "body pose and limb positions",
  clothing: "every garment and accessory with colors and details",
  materials: "materials and textures visible on the subject",
  colors: "dominant colors",
  framing: "how much of the subject is in frame and where it is placed",
  cameraAngle: "camera height and viewing direction relative to the subject",
  lighting: "light direction, softness, shadows",
  background: "background",
  mood: "mood",
} as const;

/** Sama postać, bez stylu i renderingu: te sekcje promptu ustalamy sami (prompts.ts, AssetPrompt). */
const ONLY_SUBJECT = {
  summary: "who or what the subject is, in one phrase, without any words about rendering or art style",
  appearance: "face, skin, hair, age, body build",
  clothing: "every garment and accessory with colors and details",
  materials: "materials and textures of the clothing and accessories",
  colors: "dominant colors of the subject",
} as const;

const SHEET = {
  layout: "how many figures, how they are arranged and spaced",
  views: "for each figure from left to right: which side of the character it shows",
  profile: "in the side view, which way the character faces (towards the left or the right edge of the image)",
  consistency: "whether all figures show the same character, pose, scale and height; any differences",
  subject: "the character in one phrase",
  visualStyle: "rendering style, surfaces, overall aesthetic",
  appearance: "face, skin, hair, age, body build",
  pose: "body pose and limb positions",
  clothing: "every garment and accessory with colors and details",
  lighting: "light direction, softness, shadows",
  background: "background",
} as const;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { sheet: { type: "boolean", default: false }, subject: { type: "boolean", default: false }, "gpu-layers": { type: "string" } },
});
const image = positionals[0];
if (!image) throw new Error("podaj obraz");
const FIELDS: Record<string, string> = values.sheet ? SHEET : values.subject ? ONLY_SUBJECT : SUBJECT;

const schema = {
  type: "object",
  properties: Object.fromEntries(Object.keys(FIELDS).map((k) => [k, { type: "string" }])),
  required: Object.keys(FIELDS),
};
const prompt = `Describe this image as a precise breakdown for recreating it with an image generator.
Answer in JSON with these fields, each a short, concrete English phrase or sentence:
${Object.entries(FIELDS).map(([k, v]) => `- ${k}: ${v}`).join("\n")}`;

const started = Date.now();
// `--gpu-layers`: część warstw na CPU, gdy kartę zajmuje GUI (model z wizją potrzebuje ok. 7.5 GB).
const gpuLayers = values["gpu-layers"] ? Number(values["gpu-layers"]) : undefined;
const result = await complete({ model: "qwen3-vl-8b", prompt, image, schema, temperature: 0.2, seed: 1, gpuLayers });
const output = image.replace(/\.png$/i, values.subject ? ".subject.json" : values.sheet ? ".sheet-describe.json" : ".describe.json");
writeFileSync(output, `${JSON.stringify(result.json ?? result.text, null, 2)}\n`);
console.log(`${((Date.now() - started) / 1000).toFixed(0)} s → ${output}`);
console.log(JSON.stringify(result.json ?? result.text, null, 2));
