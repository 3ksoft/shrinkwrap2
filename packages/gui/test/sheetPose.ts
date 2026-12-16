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

async function run(label: string, truth: SheetPose, focal: number, options?: { fitFov?: boolean; offsetX?: number }) {
  const ox = options?.offsetX ?? 0;
  const W = ox > 0 ? SIZE * 2 : SIZE;
  // Obraz: sylwetka celu w pozie `truth`, w siatce W × SIZE (przy offsetX > 0 obok drugiej sylwetki w arkuszu).
  const front = registerSheet(target.positions, { image: "", views: [{ name: "front", camera: [0, 0, 1], rect: [ox, 0, SIZE, SIZE] }] })[0]!;
  const placed: SheetPose = { ...truth, pixel: [truth.pixel[0] + ox, truth.pixel[1]] };
  const view = poseView(front, placed, focal);
  const points = Array.from({ length: target.positions.length / 3 }, (_, i) => {
    const [x, y] = sheetPixel(view, target.positions[3 * i]!, target.positions[3 * i + 1]!, target.positions[3 * i + 2]!);
    return { x, y };
  });
  const mask = new Uint8Array(W * SIZE);
  rasterize(points, target.indices, W, SIZE, mask);
  // Rejestracja z obwiedni sylwetki, jak `sheet-spec.ts` i `registerSheet` w GUI.
  let [x0, x1, y0, y1] = [W, 0, SIZE, 0];
  for (let y = 0; y < SIZE; y++) for (let x = ox; x < ox + SIZE; x++) if (mask[y * W + x]) [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x + 1), Math.min(y0, y), Math.max(y1, y + 1)];
  // Przy arkuszu wielorzutowym druga sylwetka w lewej połowie nie może przeszkadzać dopasowaniu z `rect`.
  if (ox > 0) for (let y = 150; y < 850; y++) for (let x = 150; x < 850; x++) mask[y * W + x] = 1;
  const rect: [number, number, number, number] = [x0, y0, x1 - x0, y1 - y0];
  const spec: SheetSpec = { image: "", views: [{ name: "front", camera: [0, 0, 1], rect }] };
  const start = registerSheet(target.positions, spec)[0]!;
  const fit = await fitSheetPose(
    target.positions,
    target.indices,
    start,
    { width: W, height: SIZE, data: mask.map((v) => v * 255), ...(ox > 0 ? { rect } : {}) },
    options?.fitFov ? 0 : focal,
    undefined,
    Boolean(options?.fitFov),
  );
  const { pose } = fit;
  // Poza zapisana w opisie rzutu (`assets/pose.ts`) daje przez `registerSheet` ten sam rzut co dopasowanie.
  const stored = registerSheet(target.positions, { ...spec, views: [{ ...spec.views[0]!, pose: { ...pose, focal: fit.focal, iouBefore: fit.iouBefore, iou: fit.iou } }] })[0]!;
  const drift = Math.max(...Array.from({ length: target.positions.length / 3 }, (_, i) => {
    const [a, b] = [sheetPixel(stored, target.positions[3 * i]!, target.positions[3 * i + 1]!, target.positions[3 * i + 2]!), sheetPixel(fit.view, target.positions[3 * i]!, target.positions[3 * i + 1]!, target.positions[3 * i + 2]!)];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }));
  check(drift < 1e-6, `${label}: poza z opisu rzutu jak dopasowanie (różnica ${drift.toExponential(1)} px)`);
  const angle = Math.max(Math.abs(pose.yaw - placed.yaw), Math.abs(pose.pitch - placed.pitch), Math.abs(pose.roll - placed.roll));
  const pixel = Math.hypot(pose.pixel[0] - placed.pixel[0], pose.pixel[1] - placed.pixel[1]);
  const fovOk = !options?.fitFov || (fit.focal > 0 && Math.abs(fit.focal / focal - 1) < 0.25);
  check(
    angle <= POSE_ANGLE && pixel <= POSE_PIXEL && fit.iou >= 0.99 && fovOk,
    `${label}: yaw ${pose.yaw.toFixed(2)} pitch ${pose.pitch.toFixed(2)} roll ${pose.roll.toFixed(2)} (oczekiwane ${placed.yaw} ${placed.pitch} ${placed.roll}), piksel o ${pixel.toFixed(2)} px, skala ${(pose.scale / placed.scale).toFixed(4)}${options?.fitFov ? `, focal ${fit.focal.toFixed(0)} (oczekiwane ${focal.toFixed(0)})` : ""}, IoU ${(100 * fit.iouBefore).toFixed(1)} → ${(100 * fit.iou).toFixed(2)} %`,
  );
}

const scale = 380;
const center: [number, number] = [SIZE / 2 + 7, SIZE / 2 - 11];
const focal20 = SIZE / 2 / Math.tan((10 * Math.PI) / 180);
await run("ortograficznie, z góry", { yaw: -4, pitch: 13, roll: 1.5, scale, pixel: center }, 0);
await run("perspektywa 20°, z góry", { yaw: 3, pitch: 13, roll: -1, scale, pixel: center }, focal20);
await run("perspektywa 20° bez depth (fitFov)", { yaw: 3, pitch: 13, roll: -1, scale, pixel: center }, focal20, { fitFov: true });
await run("arkusz wielorzutowy (rect z sąsiadem)", { yaw: -4, pitch: 13, roll: 1.5, scale, pixel: center }, 0, { offsetX: SIZE });
await run("kontrola: z przodu", { yaw: 0, pitch: 0, roll: 0, scale, pixel: center }, 0);
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
