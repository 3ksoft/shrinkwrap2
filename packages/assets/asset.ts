#!/usr/bin/env bun
/**
 * Jedna postać przez cały łańcuch. Prompt w sekcjach (prompts.ts, AssetPrompt): styl slan, postać
 * (z tabeli CHARACTERS albo z opisu Qwen-VL, `--subject`), rendering. Tło chroma key wycinane
 * kluczem (alpha.ts): przezroczystość qwena przy 768×1024 daje białe łaty z modelu.
 * 1. ujęcie 768×1024 bez kafli VAE (kafle robiły szew na postaci), wycięte → `<view>.png`;
 *    `--view front` (domyślnie) albo `34`,
 * 2. upscale ESRGAN foolhardy Remacri i ponowny klucz → `<view>_up.png`,
 * 3. kwadrat 1024×1024: przycięcie po alfie, margines, przezroczyste dopełnienie → `<view>_1024.png`,
 * 4. Trellis z gotową alfą (bez BiRefNet) → `<name>.glb`,
 * 5. tylko `34`: arkusz rzutów (edit, ujęcie 3/4 jako referencja), wycięty → `sheet.png`,
 * 6. opis rzutów dla GUI (`sheet-spec.ts`) → `<name>.sheet.json`: przy `front` jeden rzut z ujęcia
 *    po upscale (resztę koloru folii GUI bierze z tekstury celu), przy `34` arkusz.
 * Wyniki w out/<name>/; krok, którego plik istnieje, jest pomijany.
 *
 *   bun asset.ts --id patrolman
 *   bun asset.ts --id patrolman --view 34
 *   bun asset.ts --name policewoman --subject out/obraz.subject.json
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { generate } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/generate";
import { upscale } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/upscale";
import { chromaKey, dropSpecks, magick } from "./alpha";
import { readFileSync } from "node:fs";
import { type AssetPrompt, CHARACTERS, EDIT, RENDER_34_CHROMA, RENDER_FRONT_CHROMA, RENDER_SHEET_CHROMA, renderPrompt, SLAN_STYLE } from "./prompts";

const TRELLIS = "/home/kr/Projects/laboratorium/trellis.cpp/result/bin/trellis-cli";
const TRELLIS_MODELS = "/home/kr/Models/trellis2/";
/** ESRGAN, który dał najlepszy model w Trellisie (up2 z porównania upscale). */
const UPSCALER = "ESRGAN-4x-foolhardy_Remacri-F16.gguf";
const RENDERINGS: Record<string, AssetPrompt["rendering"]> = { front: RENDER_FRONT_CHROMA, "34": RENDER_34_CHROMA };

const { values } = parseArgs({
  options: {
    id: { type: "string", default: "patrolman" },
    name: { type: "string" },
    subject: { type: "string" },
    view: { type: "string", default: "front" },
    seed: { type: "string", default: "1" },
    size: { type: "string", default: "768x1024" },
    "sheet-size": { type: "string", default: "2048x1024" },
    "trellis-res": { type: "string", default: "1024" },
    "trellis-seed": { type: "string", default: "6" },
  },
});
const id = values.name ?? values.id!;
const subject: AssetPrompt["subject"] = values.subject
  ? JSON.parse(readFileSync(values.subject, "utf8"))
  : { summary: CHARACTERS[values.id!] ?? "" };
if (!subject.summary) throw new Error(`nieznana postać ${values.id}: ${Object.keys(CHARACTERS).join(", ")}`);
const shot = values.view!;
const rendering = RENDERINGS[shot];
if (!rendering) throw new Error(`--view: ${Object.keys(RENDERINGS).join(", ")}`);
const seed = Number(values.seed);
const out = join(import.meta.dir, "out", id);
mkdirSync(out, { recursive: true });
const size = (s: string) => s.split("x").map(Number) as [number, number];

async function step(file: string, label: string, run: () => Promise<void> | void) {
  if (existsSync(file)) {
    console.log(`${label}: jest (${file})`);
    return;
  }
  const started = Date.now();
  await run();
  console.log(`${label}: ${((Date.now() - started) / 1000).toFixed(0)} s → ${file}`);
}

const view = join(out, `${shot}.png`);
const raw = join(out, `${shot}_raw.png`);
await step(view, `ujęcie ${shot}`, async () => {
  const [width, height] = size(values.size!);
  const prompt = renderPrompt({ style: SLAN_STYLE, subject, rendering });
  const result = await generate({ model: "qwen-image-2.1", prompt, width, height, seed, cfgScale: 6, output: view, maxVram: 8, vaeTiling: false });
  // Surowe ujęcie z zielonym tłem: wejście upscale i referencja arkusza (tło arkusza też zielone).
  magick(view, raw);
  chromaKey(view);
  dropSpecks(view);
  writeFileSync(join(out, `${shot}.json`), JSON.stringify({ seed, prompt, command: result.command }, null, 2));
});

const up = join(out, `${shot}_up.png`);
await step(up, "upscale", async () => {
  // ESRGAN zwraca RGB, więc upscale dostaje surowe ujęcie (z zielonym tłem) i klucz liczy się od nowa.
  await upscale({ input: raw, output: up, model: UPSCALER });
  chromaKey(up);
  dropSpecks(up);
});

const square = join(out, `${shot}_1024.png`);
await step(square, "kwadrat 1024", () => {
  // Przycięcie po alfie, 5 % marginesu, przezroczyste dopełnienie do kwadratu, 1024×1024.
  const [w, h] = magick(up, "-trim", "-format", "%w %h", "info:").split(" ").map(Number) as [number, number];
  const side = Math.round(Math.max(w, h) * 1.1);
  magick(up, "-trim", "+repage", "-background", "none", "-gravity", "center", "-extent", `${side}x${side}`, "-resize", "1024x1024", square);
});

const model = join(out, `${id}.glb`);
await step(model, "Trellis", () => {
  // Obraz ma już alfę, więc Trellis (--bg-removal auto) ją zostawia i nie uruchamia BiRefNet.
  const argv = [TRELLIS, "-m", TRELLIS_MODELS, "--res", values["trellis-res"]!, "-s", values["trellis-seed"]!, "-i", square, "-o", model];
  const proc = Bun.spawnSync(argv);
  writeFileSync(join(out, "trellis.log"), proc.stdout.toString() + proc.stderr.toString());
  if (proc.exitCode !== 0) throw new Error(`Trellis: kod ${proc.exitCode}, log w ${join(out, "trellis.log")}`);
});

const sheet = join(out, "sheet.png");
if (shot === "34") {
  await step(sheet, "arkusz", async () => {
    const [width, height] = size(values["sheet-size"]!);
    const prompt = [EDIT, renderPrompt({ style: SLAN_STYLE, subject, rendering: RENDER_SHEET_CHROMA })].join("\n\n");
    const result = await generate({ model: "qwen-image-2.1", prompt, width, height, seed, cfgScale: 4, refImages: [raw], output: sheet, maxVram: 8 });
    magick(sheet, join(out, "sheet_raw.png"));
    chromaKey(sheet);
    dropSpecks(sheet);
    writeFileSync(join(out, "sheet.json"), JSON.stringify({ seed, prompt, command: result.command }, null, 2));
  });
}

const spec = join(out, `${id}.sheet.json`);
await step(spec, "opis rzutów", () => {
  const args = shot === "front" ? [up, spec, "--views", "front"] : [sheet, spec];
  const proc = Bun.spawnSync(["bun", join(import.meta.dir, "sheet-spec.ts"), ...args]);
  console.log(proc.stdout.toString().trim());
  if (proc.exitCode !== 0) throw new Error(`sheet-spec: ${proc.stderr.toString()}`);
});
