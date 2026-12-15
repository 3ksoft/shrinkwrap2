#!/usr/bin/env bun
/**
 * Jedna postać albo przedmiot przez cały łańcuch. Prompt w sekcjach (prompts.ts, AssetPrompt): styl slan, postać
 * (z tabeli CHARACTERS albo z opisu Qwen-VL, `--subject`) albo przedmiot (`--item`, tabela PROPS), rendering. Tło ujęcia
 * z przodu jest szare i wycina je BiRefNet z trellis.cpp 0.8 (`--bg-only`); ujęcie 3/4 i arkusz postaci mają zielone tło
 * wycinane kluczem (alpha.ts). Przedmiot w 3/4 ma szare tło, nie ma arkusza i kończy się na modelu (krok 4).
 * 1. ujęcie 768×1024 bez kafli VAE (kafle robiły szew na postaci; od 2048 px z kaflami) → `<view>.png`, bez alfy → `<view>_raw.png`;
 *    `--enhance`: prompt przepisany przez enhancer qwen-image (`enhance.ts`, Qwen3.5-9B), brief zostaje w `<view>.json`;
 *    `--view front` (domyślnie, cfg 4.5) albo `34` (cfg 6); `--model qwen-image-2.1-turbo`: 8 kroków, cfg 1,
 * 2. upscale ESRGAN foolhardy Remacri (ujęcie od 2048 px bez upscale), potem BiRefNet albo ponowny klucz → `<view>_up.png`,
 * 3. kwadrat 1024×1024: przycięcie po alfie, margines, przezroczyste dopełnienie → `<view>_1024.png`,
 * 4. TRELLIS.2 z trellis.cpp 0.8, z gotową alfą (bez BiRefNet) → `<name>.glb`; `--trellis pixal3d`: Pixal3D (kamera
 *    rzutu z `--fov`) → `<name>_pixal3d.glb`, obrócony z jego układu (góra −Z, przód +Y) do glTF (Y w górę),
 * `--mode asset` (przedmiot, ujęcie 3/4): po modelu ujęcie z przodu zamiast arkusza: model w rzucie z przodu
 *    (`front-canvas.ts`, `--canvas model` z teksturą Trellisa albo `depth`) → `front_<canvas>.png`, edit
 *    qwen-image-2.1-turbo z nim jako płótnem i ujęciem 3/4 jako wyglądem (`FRONT_FROM_CANVAS`, bez opisu przedmiotu)
 *    → `front.png`, upscale i BiRefNet → `front_up.png`; ono jest obrazem rzutu w krokach 6–8, a wyrównania (krok 9)
 *    nie ma, bo ujęcie już leży na rzucie modelu. `--project 34`: obrazem rzutu jest samo ujęcie 3/4 po wycięciu
 *    (`34_up.png`, to, co widział Trellis), bez płótna i editu; opis rzutu `<name>_34.sheet.json` obok symlinku
 *    `<name>_34.glb` (wariant w GUI obok rzutu z przodu), kamerę rzutu znajduje szeroki przegląd pozy w `pose.ts`.
 * 5. tylko `34`: arkusz rzutów (edit, ujęcie 3/4 jako referencja), wycięty → `sheet.png`,
 * 6. obraz rzutów bez światła (`albedo.py`, `--albedo marigold` domyślnie, `hunyuan` albo `none`) → `<obraz>_albedo.png`,
 * 7. opis rzutów dla GUI (`sheet-spec.ts`) na obrazie z kroku 6 → `<name>.sheet.json`: przy `front` jeden rzut z ujęcia
 *    po upscale (resztę koloru folii GUI bierze z tekstury celu), przy `34` arkusz.
 * 8. głębia obrazu rzutów ze światłem (`depth-pro.py`, Apple Depth Pro, 1536 px) → `<obraz>_depthpro.bin`, wpis `depth` w
 *    `<name>.sheet.json`.
 * 9. obraz i głębia zgięte do sylwetki modelu w rzucie, wnętrze do jego tekstury, a niskie częstotliwości barwy z tekstury
 *    (`align.ts`, `tone.ts`) → `<name>_aligned.png`, `<name>_aligned_depth.bin`.
 * Wyniki w out/<name>/; krok, którego plik istnieje, jest pomijany.
 *
 *   bun asset.ts --id patrolman
 *   bun asset.ts --id patrolman --view 34
 *   bun asset.ts --name patrolman_pe --id patrolman --enhance --model qwen-image-2.1-turbo --size 1696x2528
 *   bun asset.ts --id patrolman --trellis pixal3d --fov 20
 *   bun asset.ts --name policewoman --subject out/obraz.subject.json
 *   bun asset.ts --item alarmbell --name alarmbell_34 --view 34 --enhance --model qwen-image-2.1-turbo --size 2048x2048
 *   bun asset.ts --item nixie --name nixie --image ~/Pictures/Generated/obraz.png --mode asset   # 3/4 → model → przód
 *   bun asset.ts --item chapel --name chapel --image building.png --mode asset --project 34      # 3/4 → model, rzut z 3/4
 *   bun asset.ts --name patrolman2 --id patrolman --image ~/Pictures/Generated/obraz.png   # gotowe ujęcie, bez upscale
 */
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { generate } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/generate";
import { upscale } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/upscale";
import { chromaKey, dropSpecks, magick } from "./alpha";
import { rotateGlb } from "./upright";
import { readFileSync } from "node:fs";
import { enhancePrompt } from "./enhance";
import { type Canvas, frontCanvas } from "./front-canvas";
import { type AssetPrompt, BARE_HEAD, CHARACTERS, EDIT, FRONT_FROM_CANVAS, PROP_RENDER, PROP_STYLE, PROPS, RENDER_34_CHROMA, RENDER_FRONT, RENDER_SHEET_CHROMA, renderPrompt, SLAN_STYLE } from "./prompts";

/** trellis.cpp 0.8: wycięcie tła (BiRefNet, `--bg-only`), TRELLIS.2 i Pixal3D. */
const TRELLIS = "/home/kr/Projects/laboratorium/trellis.cpp-0.8/result/bin/trellis-cli";
const TRELLIS_MODELS = "/home/kr/Models/trellis2/";
/** ESRGAN, który dał najlepszy model w Trellisie (up2 z porównania upscale). */
const UPSCALER = "ESRGAN-4x-foolhardy_Remacri-F16.gguf";
/** Środowisko uv z torch dla skryptów Pythona (`albedo.py`, jak `depth-pro.py` i `flow.py`). */
const ML_PROJECT = join(homedir(), "Projects/laboratorium/ml-depth-pro");
/** Ujęcia: rendering, cfg i sposób wycięcia tła. */
const SHOTS: Record<string, { rendering: AssetPrompt["rendering"]; cfg: number; matte: "birefnet" | "chroma" }> = {
  front: { rendering: RENDER_FRONT, cfg: 4.5, matte: "birefnet" },
  "34": { rendering: RENDER_34_CHROMA, cfg: 6, matte: "chroma" },
};

const { values } = parseArgs({
  options: {
    id: { type: "string", default: "patrolman" },
    item: { type: "string" },
    name: { type: "string" },
    subject: { type: "string" },
    view: { type: "string", default: "front" },
    seed: { type: "string", default: "1" },
    size: { type: "string", default: "768x1024" },
    "sheet-size": { type: "string", default: "2048x1024" },
    "trellis-res": { type: "string", default: "1024" },
    "trellis-seed": { type: "string", default: "6" },
    trellis: { type: "string", default: "trellis2" },
    fov: { type: "string", default: "20" },
    albedo: { type: "string", default: "marigold" },
    image: { type: "string" },
    enhance: { type: "boolean", default: false },
    model: { type: "string", default: "qwen-image-2.1" },
    mode: { type: "string", default: "chain" },
    canvas: { type: "string", default: "model" },
    project: { type: "string", default: "front" },
  },
});
const item = values.item;
const id = values.name ?? item ?? values.id!;
const subject: AssetPrompt["subject"] = item
  ? { summary: PROPS[item] ?? "" }
  : values.subject
    ? JSON.parse(readFileSync(values.subject, "utf8"))
    : { summary: CHARACTERS[values.id!] ?? "", appearance: BARE_HEAD };
if (!subject.summary) throw new Error(item ? `nieznany przedmiot ${item}: ${Object.keys(PROPS).join(", ")}` : `nieznana postać ${values.id}: ${Object.keys(CHARACTERS).join(", ")}`);
if (values.mode !== "chain" && values.mode !== "asset") throw new Error("--mode: chain, asset");
const assetMode = values.mode === "asset";
if (assetMode && !item) throw new Error("--mode asset jest dla przedmiotu (--item)");
if (values.canvas !== "model" && values.canvas !== "depth") throw new Error("--canvas: model, depth");
const canvas = values.canvas as Canvas;
if (values.project !== "front" && values.project !== "34") throw new Error("--project: front, 34");
const project34 = values.project === "34";
if (project34 && !assetMode) throw new Error("--project 34 jest dla --mode asset");
const shot = assetMode ? "34" : values.view!;
const shotSpec = SHOTS[shot];
if (!shotSpec) throw new Error(`--view: ${Object.keys(SHOTS).join(", ")}`);
// Przedmiot w obu ujęciach ma szare tło wycinane BiRefNetem i nie ma arkusza.
const { rendering, cfg, matte } = item ? { ...shotSpec, rendering: PROP_RENDER[shot]!, matte: "birefnet" as const } : shotSpec;
const style = item ? PROP_STYLE : SLAN_STYLE;
const seed = Number(values.seed);
const out = join(import.meta.dir, "out", id);
mkdirSync(out, { recursive: true });
const size = (s: string) => s.split("x").map(Number) as [number, number];
/** Proporcje z listy pe_prompt najbliższe rozmiarowi ujęcia (1696×2528 → 2:3). */
const RATIOS = ["1:1", "3:2", "2:3", "16:9", "9:16", "1:2", "3:4", "2:1", "21:9", "4:3", "9:21", "4:5", "3:1", "5:4", "1:3"];
const ratio = (w: number, h: number) => {
  const miss = (r: string) => { const [a, b] = r.split(":").map(Number) as [number, number]; return Math.abs(Math.log((a / b) / (w / h))); };
  return RATIOS.reduce((best, r) => (miss(r) < miss(best) ? r : best));
};

/** Tło przez BiRefNet z trellis.cpp 0.8; wycinek jest kadrowany do kwadratu wokół postaci, dalej i tak liczy się sylwetka. */
function cutout(image: string) {
  const stem = image.replace(/\.png$/, "");
  const proc = Bun.spawnSync([TRELLIS, "-m", TRELLIS_MODELS, "--birefnet", "--bg-only", "-i", image, "-o", `${stem}.glb`]);
  if (proc.exitCode !== 0) throw new Error(`BiRefNet: kod ${proc.exitCode}: ${proc.stderr.toString()}`);
  renameSync(`${stem}_cutout.png`, image);
}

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
  if (values.image) {
    // Gotowe ujęcie z zewnątrz (już w rozdzielczości po upscale): bez generowania, tylko kopia bez alfy. Wycięte
    // ujęcie ma pod alfą zwykle czarne tło, więc idzie na szare, jak ujęcia z generatora.
    magick(values.image, view);
    magick(view, "-background", "gray50", "-alpha", "remove", "-alpha", "off", raw);
    writeFileSync(join(out, `${shot}.json`), JSON.stringify({ image: values.image }, null, 2));
    return;
  }
  const [width, height] = size(values.size!);
  const brief = renderPrompt({ style, subject, rendering });
  const prompt = values.enhance ? await enhancePrompt(brief, ratio(width, height), seed) : brief;
  // Turbo jest destylowany: cfg 1 i 8 kroków z jego ustawień w dyfuzorze. Kafle VAE robiły szew na postaci przy
  // 768×1024, ale ujęcie od 2048 px bez nich nie mieści się w pamięci (dekoder chce ok. 40 GB).
  const turbo = values.model === "qwen-image-2.1-turbo";
  const result = await generate({ model: values.model as "qwen-image-2.1", prompt, width, height, seed, cfgScale: turbo ? undefined : cfg, output: view, maxVram: 8, vaeTiling: Math.max(width, height) >= 2048 });
  // Surowe ujęcie bez alfy (qwen bywa RGBA z alfą w łatach): wejście upscale i referencja arkusza.
  magick(view, "-alpha", "off", raw);
  if (matte === "chroma") {
    chromaKey(view);
    dropSpecks(view);
  }
  writeFileSync(join(out, `${shot}.json`), JSON.stringify({ seed, ...(values.enhance && { brief }), prompt, command: result.command }, null, 2));
});

const up = join(out, `${shot}_up.png`);
await step(up, "upscale", async () => {
  // ESRGAN zwraca RGB, więc upscale dostaje surowe ujęcie z tłem i tło wycina się dopiero po nim. Gotowe ujęcie
  // (`--image`) albo ujęcie z dłuższym bokiem od 2048 px jest już w dużej rozdzielczości: tylko wycięcie tła.
  if (values.image || Math.max(...size(values.size!)) >= 2048) magick(raw, up);
  else await upscale({ input: raw, output: up, model: UPSCALER });
  if (matte === "chroma") {
    chromaKey(up);
    dropSpecks(up);
    return;
  }
  cutout(up);
});

const square = join(out, `${shot}_1024.png`);
await step(square, "kwadrat 1024", () => {
  // Przycięcie po alfie, 5 % marginesu, przezroczyste dopełnienie do kwadratu, 1024×1024.
  const [w, h] = magick(up, "-trim", "-format", "%w %h", "info:").split(" ").map(Number) as [number, number];
  const side = Math.round(Math.max(w, h) * 1.1);
  magick(up, "-trim", "+repage", "-background", "none", "-gravity", "center", "-extent", `${side}x${side}`, "-resize", "1024x1024", square);
});

if (values.trellis !== "trellis2" && values.trellis !== "pixal3d") throw new Error("--trellis: trellis2, pixal3d");
const pixal = values.trellis === "pixal3d";
const modelName = pixal ? `${id}_pixal3d` : id;
const model = join(out, `${modelName}.glb`);
await step(model, pixal ? "Pixal3D" : "Trellis", () => {
  // Obraz ma już alfę, więc Trellis (--bg-removal auto) ją zostawia i nie uruchamia BiRefNet. `-v`: czasy etapów
  // (też remeshu, decymacji i UV) w logu.
  const common = ["-v", "-m", TRELLIS_MODELS,"--res", values["trellis-res"]!, "-s", values["trellis-seed"]!, "-i", square, "-o", model];
  const argv = pixal ? [TRELLIS, "--model", "pixal3d", "--fov", values.fov!, ...common] : [TRELLIS, ...common];
  const proc = Bun.spawnSync(argv);
  const log = join(out, pixal ? "pixal3d.log" : "trellis.log");
  writeFileSync(log, proc.stdout.toString() + proc.stderr.toString());
  if (proc.exitCode !== 0) throw new Error(`Trellis: kod ${proc.exitCode}, log w ${log}`);
  // Pixal3D: (x, y, z) → (x, −z, y), czyli +90° wokół X.
  if (pixal) rotateGlb(model, [Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
});

// Rzut na folię, albedo, głębia i wyrównanie zakładają kamerę z przodu; przedmiot w 3/4 bez `--mode asset` kończy się
// na modelu.
if (item && shot === "34" && !assetMode) process.exit(0);

// Ujęcie z przodu przedmiotu z rzutu modelu: kamera +Z jak rzut `front` w GUI, model wyśrodkowany w kwadracie.
const FRONT_SIDE = 1024;
const canvasPng = join(out, `front_${canvas}.png`);
const front = join(out, "front.png");
const frontUp = join(out, "front_up.png");
if (assetMode && !project34) {
  await step(canvasPng, `płótno z przodu (${canvas})`, () => {
    const rect = frontCanvas(model, canvas, FRONT_SIDE, canvasPng);
    writeFileSync(canvasPng.replace(/\.png$/, ".json"), `${JSON.stringify({ side: FRONT_SIDE, rect }, null, 2)}\n`);
  });
  await step(front, "ujęcie z przodu", async () => {
    // Turbo, bo na nim była próba z sejfem (out/safe_front); cfg 1 i 8 kroków z jego ustawień w dyfuzorze.
    const refImages = [canvasPng, raw];
    const prompt = FRONT_FROM_CANVAS[canvas];
    const result = await generate({ model: "qwen-image-2.1-turbo", prompt, width: FRONT_SIDE, height: FRONT_SIDE, seed, refImages, output: front, maxVram: 8 });
    magick(front, "-alpha", "off", join(out, "front_raw.png"));
    writeFileSync(join(out, "front.json"), JSON.stringify({ seed, refImages, prompt, command: result.command }, null, 2));
  });
  await step(frontUp, "upscale z przodu", async () => {
    await upscale({ input: join(out, "front_raw.png"), output: frontUp, model: UPSCALER });
    cutout(frontUp);
  });
}

const sheet = join(out, "sheet.png");
if (shot === "34" && !assetMode) {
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

// Obraz rzutów bez światła (albedo.py, domyślnie Marigold): model zdejmuje cieniowanie, do obrazu idzie gładki iloraz
// jasności, barwa i detal zostają. Opis rzutów, wyrównanie i GUI biorą ten obraz; głębia liczy się z obrazu ze światłem.
const sheetImage = project34 ? up : assetMode ? frontUp : shot === "front" ? up : sheet;
const singleView = project34 ? "34" : assetMode || shot === "front" ? "front" : null;
if (!["marigold", "hunyuan", "none"].includes(values.albedo!)) throw new Error("--albedo: marigold, hunyuan, none");
const albedoImage = values.albedo === "none" ? sheetImage : join(out, `${basename(sheetImage, ".png")}_albedo.png`);
await step(albedoImage, `albedo ${values.albedo}`, () => {
  const proc = Bun.spawnSync(["uv", "run", "-q", "--project", ML_PROJECT, "--with", "diffusers", "--with", "transformers", "--with", "accelerate",
    "python", join(import.meta.dir, "albedo.py"), sheetImage, albedoImage, values.albedo!]);
  if (proc.exitCode !== 0) throw new Error(`albedo.py: ${proc.stderr.toString()}`);
  console.log(proc.stdout.toString().trim());
});

// Rzut z 3/4 to wariant obok rzutu z przodu: GUI bierze `<model>.sheet.json` obok modelu, więc dostaje własny symlink.
const specName = project34 ? `${modelName}_34` : modelName;
if (project34 && !existsSync(join(out, `${specName}.glb`))) symlinkSync(basename(model), join(out, `${specName}.glb`));
const spec = join(out, `${specName}.sheet.json`);
await step(spec, "opis rzutów", () => {
  const args = singleView ? [albedoImage, spec, "--views", singleView] : [albedoImage, spec];
  const proc = Bun.spawnSync(["bun", join(import.meta.dir, "sheet-spec.ts"), ...args]);
  console.log(proc.stdout.toString().trim());
  if (proc.exitCode !== 0) throw new Error(`sheet-spec: ${proc.stderr.toString()}`);
});

// Głębia obrazu rzutów z Depth Pro (depth-pro.py, 1536 px na dłuższym boku, w tej samej siatce co obraz); GUI porównuje ją
// z głębią folii i nie rzutuje tam, gdzie się nie zgadzają (pasmo włosów na obrazie przed czołem, którego model nie ma),
// a align.ts dopasowuje obraz także przepływem z głębi. Depth Anything (depth.ts) dawał rozmytą głębię z otoczką w tło.
const depth = join(out, `${basename(sheetImage, ".png")}_depthpro.bin`);
let depthInfo: { file: string; width: number; height: number; fov?: number; focal?: number; near?: number; far?: number } | undefined;
await step(depth, "głębia", () => {
  const proc = Bun.spawnSync(["uv", "run", "-q", "--project", ML_PROJECT, "python", join(import.meta.dir, "depth-pro.py"), sheetImage, depth, "1536"]);
  if (proc.exitCode !== 0) throw new Error(`depth: ${proc.stderr.toString()}`);
  depthInfo = JSON.parse(proc.stdout.toString().trim().split("\n").pop()!);
});
const specJson = JSON.parse(readFileSync(spec, "utf8"));
if (!specJson.depth) {
  // Rozmiar z pliku, gdy głębia już była: kwadrat albo prostokąt w proporcjach obrazu, OUT_SIDE na dłuższym boku.
  depthInfo ??= (() => {
    const [w, h] = magick("identify", "-format", "%w %h", sheetImage).split(" ").map(Number) as [number, number];
    const side = Math.sqrt(Bun.file(depth).size / 2 / (w * h));
    return { file: basename(depth), width: Math.round(w * side), height: Math.round(h * side) };
  })();
  writeFileSync(spec, `${JSON.stringify({ ...specJson, depth: depthInfo }, null, 2)}\n`);
  console.log(`opis rzutów: głębia ${depthInfo.width}×${depthInfo.height} → ${spec}`);
}

// Poza rzutu (`pose.ts`): generator rysuje ujęcie z przodu z innej kamery niż płótno (typewriter: z góry o 13°), a kamery
// ujęcia 3/4 względem modelu Trellisa nikt nie zna, więc kąty, skala, środek i perspektywa z Depth Pro idą do `sheet.json`
// z sylwetki, raz, przed GUI.
if (assetMode && !JSON.parse(readFileSync(spec, "utf8")).views[0]?.pose) {
  const proc = Bun.spawnSync(["bun", join(import.meta.dir, "pose.ts"), spec, model]);
  console.log(proc.stdout.toString().trim());
  if (proc.exitCode !== 0) throw new Error(`pose: ${proc.stderr.toString()}`);
}

// Ujęcie z przodu z rzutu modelu i ujęcie 3/4, z którego jest model, już leżą na modelu: bez wyrównania.
if (assetMode) process.exit(0);

// Obraz rzutów zgięty do sylwetki modelu i wnętrzem do jego tekstury, potem z niskimi częstotliwościami barwy tekstury
// (align.ts, tone.ts): proporcje modelu Trellisa różnią się od obrazu (palce, podeszwy), szwy i mankiety leżą na nim
// gdzie indziej, a ton obrazu ma się zgadzać z teksturą, którą folia pokazuje poza rzutem.
const aligned = join(out, `${modelName}_aligned.png`);
await step(aligned, "wyrównanie", () => {
  const proc = Bun.spawnSync(["bun", join(import.meta.dir, "align.ts"), spec, model]);
  console.log(proc.stdout.toString().trim());
  if (proc.exitCode !== 0) throw new Error(`align: ${proc.stderr.toString()}`);
});
