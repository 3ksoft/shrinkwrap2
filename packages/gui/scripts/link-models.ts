#!/usr/bin/env bun
/**
 * Podpina katalogi modeli pod public/models i generuje public/models.json (.glb i .ply).
 *
 * Modele nie są kopiowane do repo: to dziesiątki GLB po kilka MB, które żyją
 * tam, gdzie je wygenerowano. Zestaw to katalog z symlinkami do plików, bo jeden
 * zestaw może zbierać kilka katalogów (`proc`: stary projekt + kształty z testów).
 */
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Kolejność ma znaczenie: pierwszy zbiór jest domyślny w menu. */
const SOURCES = [
  // Proceduralne pierwsze: jedyny zbiór o znanych wymiarach.
  { name: "proc", dir: join(homedir(), "Projects/inkubator/shrinkrwap/assets/procedural") },
  // Kształty z testów silnika: `bun scripts/gen-shapes.ts`.
  { name: "proc", dir: resolve(import.meta.dir, "../generated/shapes") },
  // Modele z pełnego workflow w tym repo (qwen → Trellis): packages/assets/out.
  // GLB i samodzielne PLY (bez pary .glb o tej samej nazwie, bo Trellis zapisuje oba przy eksporcie GLB).
  // `asset.ts` zapisuje każdą postać w podkatalogu out/<id>/, więc modele są też piętro niżej.
  { name: "generated", dir: resolve(import.meta.dir, "../../assets/out"), nested: true, preferGlb: true },
  { name: "planes", dir: join(homedir(), "Projects/games/cloud-compute/assets/models") },
  { name: "bench", dir: join(homedir(), "Projects/laboratorium/sandblaster-3d/assets/models") },
  { name: "slan", dir: join(homedir(), "Projects/games/slan/assets/generated/flat/characters/models") },
  { name: "slanprops", dir: join(homedir(), "Projects/games/slan/assets/generated/flat/props/models") },
];

const publicDir = resolve(import.meta.dir, "../public");
const modelsDir = join(publicDir, "models");
mkdirSync(modelsDir, { recursive: true });

type Entry = { set: string; name: string; format: string; url: string; sizeMb: number };
const entries: Entry[] = [];

for (const name of new Set(SOURCES.map((s) => s.name))) rmSync(join(modelsDir, name), { force: true, recursive: true });

for (const source of SOURCES) {
  if (!existsSync(source.dir)) {
    console.warn(`[models] pomijam brakujący katalog: ${source.dir}`);
    continue;
  }
  const setDir = join(modelsDir, source.name);
  mkdirSync(setDir, { recursive: true });

  // Podpinamy wszystkie pliki (arkusze rzutów i ich opisy też), ale do menu idą tylko modele.
  for (const file of readdirSync(source.dir)) {
    if (!existsSync(join(setDir, file))) symlinkSync(join(source.dir, file), join(setDir, file));
  }
  // Podkatalogi są podpięte w całości (wyżej), więc ścieżki względne w ich opisach arkuszy działają.
  const nested = "nested" in source && source.nested
    ? readdirSync(source.dir, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => readdirSync(join(source.dir, d.name)).map((file) => `${d.name}/${file}`))
    : [];
  const all = [...readdirSync(source.dir), ...nested].filter((file) => /\.(glb|ply)$/.test(file));
  const glbs = new Set(all.filter((f) => f.endsWith(".glb")).map((f) => f.slice(0, -4)));
  const files = all.filter((file) => !("preferGlb" in source && source.preferGlb && file.endsWith(".ply") && glbs.has(file.slice(0, -4)))).sort();
  for (const file of files) {
    entries.push({
      set: source.name,
      name: file.split("/").pop()!.replace(/\.(glb|ply)$/, ""),
      format: file.slice(-3),
      url: `/models/${source.name}/${file}`,
      sizeMb: Math.round((Bun.file(join(source.dir, file)).size / 1e6) * 10) / 10,
    });
  }
  console.log(`[models] ${source.name}: ${files.length} plików`);
}

// Zestaw złożony z kilku katalogów sortuje się razem; kolejność zestawów zostaje z SOURCES.
const setOrder = [...new Set(SOURCES.map((s) => s.name))];
entries.sort((a, b) => setOrder.indexOf(a.set) - setOrder.indexOf(b.set) || a.name.localeCompare(b.name));
writeFileSync(join(publicDir, "models.json"), `${JSON.stringify(entries, null, 2)}\n`);
console.log(`[models] katalog: ${entries.length} modeli → public/models.json`);
