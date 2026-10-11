#!/usr/bin/env bun
/**
 * Rejestracja perspektywiczna rzutu: kąt widzenia z Depth Pro (`depth-pro.py`), odległość kamery i środek rzutu
 * dopasowane tak, żeby sylwetka celu w rzucie najlepiej pokryła sylwetkę obrazu (IoU masek w siatce WORK px, spadek
 * współrzędnych z malejącym krokiem, start z rejestracji ortograficznej). Wynik w `views[0].perspective` i `fov`
 * w `sheet.json`; GUI (`registerSheet`) i `align.ts` biorą go zamiast dopasowania z obwiedni. Na techniku przy 24.6°
 * IoU rośnie z 89.9 % (najlepsza skala ortograficzna) do 92.1 %, a kąt z najlepszym IoU (25–30°) zgadza się z Depth
 * Pro; na agent_f kąt nic nie zmienia.
 *
 *   bun perspective.ts out/technician/technician.sheet.json out/technician/technician.glb 24.6
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseModel } from "../gui/src/mesh";
import { registerSheet, sheetPixel, type SheetSpec, type SheetViewRecord } from "../gui/src/sheet";
import { coverage, rasterize } from "./align";
import { MAGICK } from "./alpha";
import type { Vec2 } from "./mesh2d";

const WORK = 512;

const [specPath, modelPath, fovArg] = process.argv.slice(2);
if (!specPath || !modelPath) throw new Error("podaj sheet.json, model i kąt widzenia");
const dir = dirname(specPath);
const spec = JSON.parse(readFileSync(specPath, "utf8")) as SheetSpec & { alignedFrom?: { image: string } };
const fov = Number(fovArg ?? spec.views[0]!.fov);
if (!(fov > 0)) throw new Error("brak kąta widzenia");
const image = join(dir, spec.alignedFrom?.image ?? spec.image);
const run = (...a: string[]) => Bun.spawnSync([MAGICK, ...a]).stdout;
const [W, H] = run("identify", "-format", "%w %h", image).toString().split(" ").map(Number) as [number, number];
const k = WORK / Math.max(W, H);
const [w, h] = [Math.round(W * k), Math.round(H * k)];
const mask = new Uint8Array(run(image, "-resize", `${w}x${h}!`, "-alpha", "extract", "-threshold", "50%", "-depth", "8", "gray:-")).map((v) => (v ? 1 : 0));
const model = parseModel(modelPath, readFileSync(modelPath).buffer as ArrayBuffer);
const { perspective: _, ...orthoView } = spec.views[0]!;
const ortho = registerSheet(model.positions, { ...spec, views: [orthoView] })[0]!;

const n = model.positions.length / 3;
const points: Vec2[] = Array.from({ length: n }, () => ({ x: 0, y: 0 }));
function iou(view: SheetViewRecord) {
  for (let i = 0; i < n; i++) {
    const [px, py] = sheetPixel(view, model.positions[3 * i]!, model.positions[3 * i + 1]!, model.positions[3 * i + 2]!);
    points[i]!.x = px * k;
    points[i]!.y = py * k;
  }
  const target = new Uint8Array(w * h);
  rasterize(points, model.indices, w, h, target);
  let [both, any] = [0, 0];
  for (let i = 0; i < w * h; i++) {
    if (mask[i] && target[i]) both++;
    if (mask[i] || target[i]) any++;
  }
  return { iou: both / any, ...coverage(target, mask) };
}
// Parametry: odległość, środek rzutu w płaszczyźnie (u, y) i jego piksel. Ogniskowa z kąta na szerokość obrazu.
const focal = W / 2 / Math.tan((fov * Math.PI) / 360);
const record = (p: number[]): SheetViewRecord => ({ ...ortho, distance: p[0]!, scale: focal / p[0]!, plane: [p[1]!, p[2]!], pixel: [p[3]!, p[4]!] });
// Start: oś kamery przez środek wysokości modelu (piksel z rejestracji ortograficznej). Ze środka rzutu na wysokości
// stóp, jak w rejestracji ortograficznej, spadek nie dochodził do kamery na wysokości postaci (gorzej niż ortograficznie).
let [yMin, yMax] = [Infinity, -Infinity];
for (let i = 1; i < model.positions.length; i += 3) [yMin, yMax] = [Math.min(yMin, model.positions[i]!), Math.max(yMax, model.positions[i]!)];
const center = [ortho.plane[0], (yMin + yMax) / 2];
let best = [focal / ortho.scale, center[0]!, center[1]!, ortho.pixel[0], ortho.pixel[1] - (center[1]! - ortho.plane[1]) * ortho.scale];
let bestScore = iou(record(best)).iou;
const steps = [best[0]! * 0.02, 0.02, 0.02, 20, 20];
for (let round = 0; round < 6; round++) {
  let improved = true;
  while (improved) {
    improved = false;
    for (let d = 0; d < best.length; d++) {
      for (const s of [-1, 1]) {
        const p = [...best];
        p[d]! += (s * steps[d]!) / 2 ** round;
        const score = iou(record(p)).iou;
        if (score > bestScore) [best, bestScore, improved] = [p, score, true];
      }
    }
  }
}
const fmt = (r: ReturnType<typeof iou>) => `IoU ${(100 * r.iou).toFixed(2)} %, sam cel ${(100 * r.onlyImage).toFixed(1)} %, sam obraz ${(100 * r.onlyTarget).toFixed(1)} %`;
console.log(`ortograficznie: ${fmt(iou(ortho))}`);
const view = record(best);
console.log(`perspektywa ${fov}°: ${fmt(iou(view))}, odległość ${view.distance.toFixed(2)}`);
spec.views[0] = { ...spec.views[0]!, fov, perspective: { distance: view.distance, scale: view.scale, pixel: view.pixel, plane: view.plane } };
writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
