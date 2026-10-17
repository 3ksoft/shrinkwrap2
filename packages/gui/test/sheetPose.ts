// Dopasowanie pozy rzutu (`fitSheetPose`) na bryle z prostopadłościanów (korpus, karetka z tyłu u góry przesunięta
// w lewo, gałka z prawej: sylwetka nie ma symetrii, więc znak kątów jest rozstrzygnięty). Maska obrazu to sylwetka
// celu w znanej pozie, rasteryzowana pełnymi trójkątami (`assets/align.ts`) w siatce obrazu; start z rejestracji
// z obwiedni jak w GUI. Oczekiwane: kąty pozy do POSE_ANGLE, piksel środka do POSE_PIXEL, IoU ≥ 0.99. Kontrola: obraz
// z przodu bez obrotu zostaje bez obrotu. Poza zapisana w opisie rzutu daje przez `registerSheet` ten sam rzut. Bez GPU.
import { rasterize } from "../../assets/align";
import { fitSheetPose, poseView, registerSheet, sheetPixel, type SheetPose, type SheetSpec, type Vec3 } from "../src/sheet";

const SIZE = 1024;
const POSE_ANGLE = 0.5;
const POSE_PIXEL = 3;

function boxes(...parts: [Vec3, Vec3][]) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [lo, hi] of parts) {
    const base = positions.length / 3;
    for (let i = 0; i < 8; i++) positions.push(i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]);
    for (const f of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) indices.push(base + f[0]!, base + f[1]!, base + f[2]!, base + f[0]!, base + f[2]!, base + f[3]!);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

const target = boxes(
  [[-0.8, -0.5, -0.5], [0.8, 0.2, 0.5]],
  [[-0.7, 0.2, -0.45], [0.3, 0.55, -0.05]],
  [[0.8, -0.1, -0.2], [0.95, 0.15, 0.1]],
);

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};

async function run(label: string, truth: SheetPose, focal: number) {
  // Obraz: sylwetka celu w pozie `truth`, w siatce SIZE².
  const front = registerSheet(target.positions, { image: "", views: [{ name: "front", camera: [0, 0, 1], rect: [0, 0, SIZE, SIZE] }] })[0]!;
  const view = poseView(front, truth, focal);
  const points = Array.from({ length: target.positions.length / 3 }, (_, i) => {
    const [x, y] = sheetPixel(view, target.positions[3 * i]!, target.positions[3 * i + 1]!, target.positions[3 * i + 2]!);
    return { x, y };
  });
  const mask = new Uint8Array(SIZE * SIZE);
  rasterize(points, target.indices, SIZE, SIZE, mask);
  // Rejestracja z obwiedni sylwetki, jak `sheet-spec.ts` i `registerSheet` w GUI.
  let [x0, x1, y0, y1] = [SIZE, 0, SIZE, 0];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (mask[y * SIZE + x]) [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x + 1), Math.min(y0, y), Math.max(y1, y + 1)];
  const spec: SheetSpec = { image: "", views: [{ name: "front", camera: [0, 0, 1], rect: [x0, y0, x1 - x0, y1 - y0] }] };
  const start = registerSheet(target.positions, spec)[0]!;
  const fit = await fitSheetPose(target.positions, target.indices, start, { width: SIZE, height: SIZE, data: mask.map((v) => v * 255) }, focal);
  const { pose } = fit;
  // Poza zapisana w opisie rzutu (`assets/pose.ts`) daje przez `registerSheet` ten sam rzut co dopasowanie.
  const stored = registerSheet(target.positions, { ...spec, views: [{ ...spec.views[0]!, pose: { ...pose, focal, iouBefore: fit.iouBefore, iou: fit.iou } }] })[0]!;
  const drift = Math.max(...Array.from({ length: target.positions.length / 3 }, (_, i) => {
    const [a, b] = [sheetPixel(stored, target.positions[3 * i]!, target.positions[3 * i + 1]!, target.positions[3 * i + 2]!), sheetPixel(fit.view, target.positions[3 * i]!, target.positions[3 * i + 1]!, target.positions[3 * i + 2]!)];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }));
  check(drift < 1e-6, `${label}: poza z opisu rzutu jak dopasowanie (różnica ${drift.toExponential(1)} px)`);
  const angle = Math.max(Math.abs(pose.yaw - truth.yaw), Math.abs(pose.pitch - truth.pitch), Math.abs(pose.roll - truth.roll));
  const pixel = Math.hypot(pose.pixel[0] - truth.pixel[0], pose.pixel[1] - truth.pixel[1]);
  check(
    angle <= POSE_ANGLE && pixel <= POSE_PIXEL && fit.iou >= 0.99,
    `${label}: yaw ${pose.yaw.toFixed(2)} pitch ${pose.pitch.toFixed(2)} roll ${pose.roll.toFixed(2)} (oczekiwane ${truth.yaw} ${truth.pitch} ${truth.roll}), piksel o ${pixel.toFixed(2)} px, skala ${(pose.scale / truth.scale).toFixed(4)}, IoU ${(100 * fit.iouBefore).toFixed(1)} → ${(100 * fit.iou).toFixed(2)} %`,
  );
}

const scale = 380;
const center: [number, number] = [SIZE / 2 + 7, SIZE / 2 - 11];
await run("ortograficznie, z góry", { yaw: -4, pitch: 13, roll: 1.5, scale, pixel: center }, 0);
await run("perspektywa 20°, z góry", { yaw: 3, pitch: 13, roll: -1, scale, pixel: center }, SIZE / 2 / Math.tan((10 * Math.PI) / 180));
await run("kontrola: z przodu", { yaw: 0, pitch: 0, roll: 0, scale, pixel: center }, 0);
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
