// Dopasowanie głębi obrazu do celu na kafel i test zgodności głębi rzutu na sferze o znanym wyniku (cel i tekstura jak
// w sheetFit.ts). Głębia obrazu v liczona z sfery celu R: v = 0.5 + z / (2R), więc głębia widocznej powierzchni
// d = −z = a·v + b z a = −2R, b = R dokładnie.
// A. Głębia afiniczna: każdy dopasowany kafel daje a i b.
// B. Głębia wygięta, v += BEND · (r/R)² (jedna prosta jej nie łapie), i cienki pas przez sferę z głębią bliżej o BAND_DEPTH i
//    kolorem magenty, jak rondo kapelusza z twarzą z obrazu. Kafle wchłaniają wygięcie (mały rozrzut), a pas wypada:
//    z rzutu (punkty folii w pasie odrzucone w trybie depth, poza pasem nie) i z dopasowania barw (A i B jak bez pasa).
//    Bez głębi ten sam pas przesuwa barwy (kontrola, że test jest czuły).
// C. Arkusz z głębią przy wyłączonym porównaniu (`setDepthAware(false)`) daje to samo dopasowanie barw co bez głębi, a po
//    włączeniu to samo co z głębią.
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { DEPTH_COLOR_TOL, depthColor } from "../src/palette";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

type Vec3 = [number, number, number];
const R = 0.6;
const T = (v: number): Vec3 => [0.2 + 0.5 * v, 0.7 - 0.4 * v, 0.1 + 0.3 * v];

function sphere(segments: number, rings: number) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= rings; j++) {
    const theta = (Math.PI * j) / rings;
    for (let i = 0; i <= segments; i++) {
      const phi = (2 * Math.PI * i) / segments;
      const y = R * Math.cos(theta);
      positions.push(R * Math.sin(theta) * Math.sin(phi), y, R * Math.sin(theta) * Math.cos(phi));
      uvs.push(i / segments, (1 - y / R) / 2);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const q = j * (segments + 1) + i;
      const n = q + segments + 1;
      indices.push(q, n, q + 1, q + 1, n, n + 1);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), uvs: new Float32Array(uvs) };
}

const byte = (x: number) => Math.round(255 * Math.min(Math.max(x, 0), 1));

/** Tekstura 4 × 256: wiersz j to T w środku wiersza. */
function texture() {
  const [w, h] = [4, 256];
  const data = new Uint8Array(4 * w * h);
  for (let j = 0; j < h; j++) {
    const c = T((j + 0.5) / h);
    for (let i = 0; i < w; i++) data.set([byte(c[0]), byte(c[1]), byte(c[2]), 255], 4 * (j * w + i));
  }
  return { width: w, height: h, data };
}

/**
 * Rzut z przodu 512²: 200 px na jednostkę, środek kadru w (0, 0); poza sferą r + s przezroczysty. Kolor jak w
 * sheetFit.ts: piksel na wysokości y ma kolor celu na wysokości y·r/(r + s). Głębia v z sfery celu, z wygięciem bend;
 * w pasie |y − BAND_Y| < BAND_HALF kolor magenty i głębia bliżej o BAND_DEPTH (v większe o BAND_DEPTH / 2R).
 */
const SIZE = 512;
const SCALE = 200;
const BAND_Y = 0.15;
const BAND_HALF = 0.02;
const BAND_DEPTH = 0.04;
const BEND = 0.05;
function sheet(a: Vec3, b: Vec3, s: number, bend: number, band: boolean) {
  const data = new Uint8Array(4 * SIZE * SIZE);
  const depth = new Float32Array(SIZE * SIZE);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const x = (px + 0.5 - SIZE / 2) / SCALE;
      const y = (SIZE / 2 - py - 0.5) / SCALE;
      const r2 = Math.min(x * x + y * y, R * R);
      const z = Math.sqrt(R * R - r2);
      const inBand = band && Math.abs(y - BAND_Y) < BAND_HALF;
      depth[py * SIZE + px] = 0.5 + z / (2 * R) + bend * (r2 / (R * R)) + (inBand ? BAND_DEPTH / (2 * R) : 0);
      if (Math.hypot(x, y) > R + s + 0.05) continue;
      const t = T((1 - (y * R) / (R + s) / R) / 2);
      const c = inBand ? [1, 0, 1] : [a[0] * t[0] + b[0], a[1] * t[1] + b[1], a[2] * t[2] + b[2]];
      data.set([byte(c[0]!), byte(c[1]!), byte(c[2]!), 255], 4 * (py * SIZE + px));
    }
  }
  return { image: { width: SIZE, height: SIZE, data }, depth: { width: SIZE, height: SIZE, data: depth } };
}

const RENDER = 512;
const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const color = sw.device.createTexture({ size: [RENDER, RENDER], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const mesh = sphere(128, 64);
sw.loadTarget(mesh);
renderer.setAppearance({ uvs: mesh.uvs, image: texture() });
renderer.view.active = "foil";
renderer.view.target = "hidden";
const view = { right: [1, 0, 0] as Vec3, scale: SCALE, forward: [0, 0, -1] as Vec3, enabled: 1, pixel: [SIZE / 2, SIZE / 2] as [number, number], plane: [0, 0] as [number, number], up: [0, 1, 0] as Vec3, depth: 1, distance: 0 };
const camera = new OrbitCamera();
[camera.yaw, camera.pitch, camera.distance] = [0, 0, 3.2];

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const fmt = (v: number[]) => v.map((x) => x.toFixed(3)).join(", ");
const median = (v: number[]) => [...v].sort((p, q) => p - q)[v.length >> 1]!;
const a: Vec3 = [0.5, 1.5, 0.8];
const b: Vec3 = [0.1, -0.2, 0.05];

async function shot() {
  renderer.render(color, camera, mesh.indices.length / 3);
  const buffer = sw.device.createBuffer({ size: RENDER * RENDER * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = sw.device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: color }, { buffer, bytesPerRow: RENDER * 4 }, [RENDER, RENDER]);
  sw.device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(buffer.getMappedRange().slice(0));
  buffer.unmap();
  return px;
}
/** Niezgodność ze znakiem (w tolerancjach, ±DEPTH_COLOR_TOL) piksela renderu trybu depth: najbliższy kierunkiem kolor palety. */
function depthAt(px: Uint8Array, p: Vec3) {
  const m = camera.viewProj(1);
  const c = [0, 1, 2, 3].map((r) => m[0]![r]! * p[0] + m[1]![r]! * p[1] + m[2]![r]! * p[2] + m[3]![r]!);
  const [x, y] = [Math.floor(((c[0]! / c[3]! + 1) / 2) * RENDER), Math.floor(((1 - c[1]! / c[3]!) / 2) * RENDER)];
  const rgb = [0, 1, 2].map((k) => px[4 * (y * RENDER + x) + k]!);
  const norm = Math.hypot(...rgb) || 1;
  let [best, at] = [-2, 0];
  for (let i = -100; i <= 100; i++) {
    const t = (i / 100) * DEPTH_COLOR_TOL;
    const h = depthColor(t);
    const dot = (h[0] * rgb[0]! + h[1] * rgb[1]! + h[2] * rgb[2]!) / (norm * Math.hypot(...h));
    if (dot > best) [best, at] = [dot, t];
  }
  return at;
}

for (const res of [64, 96, 128]) {
  const foil = await sw.buildFoil(res);
  renderer.foilChanged();
  const s = Math.max(foil.skin, 0.6 * foil.h);
  // A. Afinicznie: proste kafli.
  {
    const { image, depth } = sheet(a, b, s, 0, false);
    renderer.setSheet({ image, views: [view], depth });
    renderer.view.foil = "sheet";
    renderer.render(color, camera, mesh.indices.length / 3);
    const tiles = (await renderer.readDepthTiles()).filter((t) => t[3] === 1);
    const aErr = median(tiles.map((t) => Math.abs(t[0]! / (-2 * R) - 1)));
    const bErr = median(tiles.map((t) => Math.abs(t[1]! - R)));
    const fit = (await renderer.readSheetFit()) as { scale: Vec3; offset: Vec3; depthSpread: Vec3 };
    check(tiles.length > 20 && aErr < 0.01 && bErr < 0.005 && fit.depthSpread[0] < 0.002, `res ${res} głębia afiniczna: ${tiles.length} kafli, a błąd ${(100 * aErr).toFixed(2)} %, b błąd ${bErr.toFixed(4)} (mediany), rozrzut ${fit.depthSpread[0].toFixed(4)}`);
  }
  // B. Wygięcie i pas.
  const { image, depth } = sheet(a, b, s, BEND, true);
  renderer.setSheet({ image, views: [view], depth });
  renderer.view.foil = "depth";
  const px = await shot();
  const fit = (await renderer.readSheetFit()) as { scale: Vec3; offset: Vec3; depthSpread: Vec3 };
  // Punkty folii na sferze R + s: w pasie i poza nim (co najmniej 0.06 od pasa), w środku tarczy.
  const at = (x: number, y: number): Vec3 => [x, y, Math.sqrt((R + s) ** 2 - x * x - y * y)];
  const xs = [-0.3, -0.15, 0, 0.15, 0.3];
  const inside = xs.map((x) => depthAt(px, at(x, BAND_Y)));
  const outside = [-0.3, -0.15, 0, 0.3].flatMap((y) => xs.map((x) => depthAt(px, at(x, y))));
  // Odrzucone: niezgodność ≥ 1.5 tolerancji; pas jest w obrazie bliżej niż cel, więc ze znakiem dodatnia.
  const rejectedIn = inside.filter((t) => t >= 1.5).length;
  const rejectedOut = outside.filter((t) => Math.abs(t) >= 1).length;
  check(rejectedIn === inside.length && rejectedOut === 0 && fit.depthSpread[0] < 0.003, `res ${res} wygięcie ${BEND} i pas bliżej o ${BAND_DEPTH}: w pasie odrzucone ${rejectedIn}/${inside.length}, poza pasem ponad tolerancję ${rejectedOut}/${outside.length} (niezgodność ${Math.min(...outside).toFixed(2)}…${Math.max(...outside).toFixed(2)}, w pasie od ${Math.min(...inside).toFixed(2)}), rozrzut ${fit.depthSpread[0].toFixed(4)}`);
  const scaleErr = Math.max(...fit.scale.map((x, k) => Math.abs(x / a[k]! - 1)));
  const offsetErr = Math.max(...fit.offset.map((x, k) => Math.abs(x - b[k]!)));
  check(scaleErr < 0.03 && offsetErr < 0.01, `res ${res} barwy z głębią: skala [${fmt(fit.scale)}] (błąd ${(100 * scaleErr).toFixed(2)} %), przesunięcie [${fmt(fit.offset)}] (błąd ${offsetErr.toFixed(4)})`);
  // Kontrola: bez głębi pas wchodzi do dopasowania barw i je przesuwa.
  renderer.setSheet({ image, views: [view] });
  renderer.render(color, camera, mesh.indices.length / 3);
  const plain = await renderer.readSheetFit();
  const plainErr = Math.max(...plain.offset.map((x, k) => Math.abs(x - b[k]!)), ...plain.scale.map((x, k) => Math.abs(x / a[k]! - 1)));
  check(plainErr > 0.03, `res ${res} barwy bez głębi (kontrola, pas w dopasowaniu): skala [${fmt(plain.scale)}], przesunięcie [${fmt(plain.offset)}] (błąd ${plainErr.toFixed(3)})`);
  const gap = (x: typeof fit, y: typeof fit) => Math.max(...[0, 1, 2].flatMap((k) => [Math.abs(x.scale[k]! - y.scale[k]!), Math.abs(x.offset[k]! - y.offset[k]!)]));
  renderer.setSheet({ image, views: [view], depth });
  renderer.setDepthAware(false);
  renderer.render(color, camera, mesh.indices.length / 3);
  const off = await renderer.readSheetFit();
  renderer.setDepthAware(true);
  renderer.render(color, camera, mesh.indices.length / 3);
  const on = await renderer.readSheetFit();
  check(gap(off, plain) < 1e-4 && gap(on, fit) < 1e-4, `res ${res} depth aware: wyłączone jak bez głębi (różnica ${gap(off, plain).toExponential(1)}), włączone jak z głębią (różnica ${gap(on, fit).toExponential(1)})`);
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
