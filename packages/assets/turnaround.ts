#!/usr/bin/env bun
/**
 * 4-rzutowy turnaround (view_front, view_back, view_left, view_right) ->
 * BiRefNet -> arkusz z alfą -> Trellis v0.9.1 multi-view (--ply-only) -> sheet.json -> poza + FOV (bez depth).
 *
 *   MAGICK=$(nix shell nixpkgs#imagemagick -c which magick) bun packages/assets/turnaround.ts /ścieżka/do/katalogu [--force]
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { magick } from "./alpha";

const TRELLIS_CLI = join(homedir(), "Projects/laboratorium/trellis.cpp-0.9/result/bin/trellis-cli");
const TRELLIS_MODELS = join(homedir(), "Models/trellis2");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    id: { type: "string" },
    seed: { type: "string", default: "6" },
    res: { type: "string", default: "1024" },
    force: { type: "boolean", default: false },
    "skip-trellis": { type: "boolean", default: false },
  },
});

const srcDir = positionals[0];
if (!srcDir) throw new Error("podaj katalog postaci (z view_front.png, view_back.png, view_left.png, view_right.png)");
const id = values.id ?? basename(srcDir);
const outDir = join(import.meta.dir, "out", id);
const cutDir = join(outDir, "mv4_cutouts");
mkdirSync(cutDir, { recursive: true });

const VIEWS = [
  { name: "front", file: "view_front.png", az: 0 },
  { name: "back", file: "view_back.png", az: 180 },
  { name: "left", file: "view_left.png", az: 90 },
  { name: "right", file: "view_right.png", az: 270 },
] as const;

function spawnChecked(cmd: string[], label: string): string {
  const started = performance.now();
  const proc = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  const out = proc.stdout.toString() + proc.stderr.toString();
  if (proc.exitCode !== 0) throw new Error(`${label} failed (code ${proc.exitCode}):\n${out.slice(-2000)}`);
  console.log(`${label}: ${((performance.now() - started) / 1000).toFixed(1)} s`);
  return out;
}

// 1. Wycięcie tła BiRefNetem dla każdego z 4 widoków.
const cutouts: Record<string, string> = {};
for (const v of VIEWS) {
  const dst = join(cutDir, v.file);
  cutouts[v.name] = dst;
  if (!values.force && existsSync(dst)) {
    console.log(`cutout ${v.name}: jest`);
    continue;
  }
  const tmpOut = join(cutDir, `${v.name}_tmp.glb`);
  spawnChecked([TRELLIS_CLI, "-m", TRELLIS_MODELS, "-i", join(srcDir, v.file), "-o", tmpOut, "--birefnet", "--bg-only", "--require-gpu"], `cutout ${v.name}`);
  renameSync(join(cutDir, `${v.name}_tmp_cutout.png`), dst);
}

// 2. Arkusz 4 widoków z przezroczystym tłem (kolejność: front, back, left, right).
const sheetPng = join(outDir, `${id}_mv4_sheet.png`);
if (values.force || !existsSync(sheetPng)) {
  magick(
    ...VIEWS.flatMap((v) => ["(", cutouts[v.name]!, "-bordercolor", "none", "-border", "16x0", ")"]),
    // Domyślne tło jest białe i kryjące: pod niższymi widokami zostawał pasek, który zlepiał sylwetki w `sheet-spec.ts`.
    "-background",
    "none",
    "+append",
    sheetPng,
  );
  console.log(`arkusz 4 widoków → ${sheetPng}`);
}

// 3. Trellis v0.9.1 multi-view (--ply-only).
const plyPath = join(outDir, `${id}_mv4.ply`);
const logPath = join(outDir, "trellis_mv4.log");
if (!values["skip-trellis"] && (values.force || !existsSync(plyPath))) {
  const args = [
    TRELLIS_CLI,
    "-m",
    TRELLIS_MODELS,
    "--view",
    `${cutouts.front}:0`,
    "--view",
    `${cutouts.left}:90`,
    "--view",
    `${cutouts.back}:180`,
    "--view",
    `${cutouts.right}:270`,
    "-o",
    plyPath,
    "--ply-only",
    "--res",
    values.res!,
    "-s",
    values.seed!,
    "--require-gpu",
  ];
  const log = spawnChecked(args, `trellis mv4 (${id})`);
  writeFileSync(logPath, log);
}

// 4. Opis arkusza (<id>_mv4.sheet.json) bez depth.
const specPath = join(outDir, `${id}_mv4.sheet.json`);
const specOut = spawnChecked(
  ["bun", join(import.meta.dir, "sheet-spec.ts"), sheetPng, specPath, "--views", "front,back,left,right"],
  `sheet-spec (${id})`,
);
console.log(specOut.trim());

// 5. Dopasowanie pozy + perspektywy (bez depth) dla wszystkich 4 widoków.
const poseOut = spawnChecked(
  ["bun", join(import.meta.dir, "pose.ts"), specPath, plyPath, "--fit-fov"],
  `pose (${id})`,
);
console.log(poseOut.trim());
