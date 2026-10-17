// Czas i wynik `fitSheetPose` na prawdziwym arkuszu (maska z alfy obrazu przez magick), jak w GUI.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseModel } from "../../gui/src/mesh";
import { fitSheetPose, registerSheet, type SheetSpec } from "../../gui/src/sheet";
import { MAGICK } from "../alpha";

const [specPath, modelPath] = process.argv.slice(2) as [string, string];
const spec = JSON.parse(readFileSync(specPath, "utf8")) as SheetSpec;
const image = join(dirname(specPath), spec.image);
const [W, H] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", image]).stdout.toString().split(" ").map(Number) as [number, number];
const data = new Uint8Array(Bun.spawnSync([MAGICK, image, "-alpha", "extract", "-depth", "8", "gray:-"]).stdout);
const model = parseModel(modelPath, readFileSync(modelPath).buffer as ArrayBuffer);
const view = registerSheet(model.positions, spec)[0]!;
const focal = spec.depth?.focal ?? 0;
for (const f of process.env.ORTHO ? [0, focal] : [focal]) {
  const t0 = performance.now();
  const fit = await fitSheetPose(model.positions, model.indices, view, { width: W, height: H, data }, f);
  const { yaw, pitch, roll, scale } = fit.pose;
  console.log(`${f ? "perspektywa" : "orto"}: ${((performance.now() - t0) / 1000).toFixed(1)} s · yaw ${yaw.toFixed(2)} pitch ${pitch.toFixed(2)} roll ${roll.toFixed(2)} skala ${scale.toFixed(1)} · IoU ${(100 * fit.iouBefore).toFixed(2)} → ${(100 * fit.iou).toFixed(2)} %`);
}
