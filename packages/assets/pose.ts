#!/usr/bin/env bun
/**
 * Poza rzutu z frontu w `sheet.json` (`views[0].pose`): `fitSheetPose` z GUI na celu i masce wycinka (alfa obrazu),
 * z perspektywą z ogniskowej Depth Pro (`depth.focal`), bez niej ortograficznie. GUI i `align.ts` biorą ją przez
 * `registerSheet`, więc liczy się raz tutaj, a nie przy każdym wczytaniu. Arkusz wyrównany (`alignedFrom`) jest już zgięty
 * do rejestracji z obwiedni i pozy nie dostaje. Rzut `34` (ujęcie 3/4, z którego Trellis zrobił model) ma szeroki przegląd
 * (`POSE_SWEEP_WIDE`): strona, z której Trellis postawił model względem ujęcia, nie jest znana.
 *
 *   bun pose.ts out/typewriter/typewriter.sheet.json out/typewriter/typewriter.glb
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseModel } from "../gui/src/mesh";
import { fitSheetPose, POSE_SWEEP_WIDE, registerSheet, type SheetSpec } from "../gui/src/sheet";
import { MAGICK } from "./alpha";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    wide: { type: "boolean", default: false },
    "fit-fov": { type: "boolean", default: false },
  },
});
const [specPath, modelPath] = positionals;
if (!specPath || !modelPath) throw new Error("podaj sheet.json i model");
const spec = JSON.parse(readFileSync(specPath, "utf8")) as SheetSpec;
if (spec.alignedFrom) {
  console.log(`poza: ${specPath} jest wyrównany (${spec.alignedFrom.image}), bez pozy`);
  process.exit(0);
}
const image = join(dirname(specPath), spec.image);
const run = (...args: string[]) => {
  const proc = Bun.spawnSync([MAGICK, ...args]);
  if (proc.exitCode !== 0) throw new Error(`magick: ${proc.stderr.toString()}`);
  return proc.stdout;
};
const [width, height] = run("identify", "-format", "%w %h", image).toString().split(" ").map(Number) as [number, number];
const data = new Uint8Array(run(image, "-alpha", "extract", "-depth", "8", "gray:-"));
const model = parseModel(modelPath, readFileSync(modelPath).buffer as ArrayBuffer);
const bare = spec.views.map(({ pose: _, ...v }) => v);
const baseViews = registerSheet(model.positions, { ...spec, views: bare });
const round = (v: number, d: number) => Number(v.toFixed(d));
const multi = spec.views.length > 1;

for (let k = 0; k < bare.length; k++) {
  const entry = bare[k]!;
  const view = baseViews[k]!;
  const fov = spec.depth?.fov ?? entry.fov;
  const focal = spec.depth?.focal ?? (fov ? width / 2 / Math.tan((fov * Math.PI) / 360) : 0);
  const sweep = values.wide || entry.name === "34" ? POSE_SWEEP_WIDE : undefined;
  const fitFov = Boolean(values["fit-fov"]) && focal === 0;
  const started = performance.now();
  const fit = await fitSheetPose(
    model.positions,
    model.indices,
    view,
    { width, height, data, ...(multi ? { rect: entry.rect } : {}) },
    focal,
    sweep,
    fitFov,
  );
  const { yaw, pitch, roll, scale, pixel } = fit.pose;
  const finalFocal = fit.focal;
  spec.views[k] = {
    ...entry,
    pose: { yaw: round(yaw, 3), pitch: round(pitch, 3), roll: round(roll, 3), scale: round(scale, 3), pixel: [round(pixel[0], 2), round(pixel[1], 2)], focal: round(finalFocal, 2), iouBefore: round(fit.iouBefore, 4), iou: round(fit.iou, 4) },
  };
  const fovStr = finalFocal > 0 ? `, perspektywa ${(2 * Math.atan(width / 2 / finalFocal) * (180 / Math.PI)).toFixed(1)}°` : ", ortograficznie";
  console.log(`poza [${entry.name}]: yaw ${yaw.toFixed(1)}° pitch ${pitch.toFixed(1)}° roll ${roll.toFixed(1)}°${fovStr}, IoU ${(100 * fit.iouBefore).toFixed(1)} → ${(100 * fit.iou).toFixed(1)} %, ${((performance.now() - started) / 1000).toFixed(1)} s`);
}
writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`zapisano → ${specPath}`);
