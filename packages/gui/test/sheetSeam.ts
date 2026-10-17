// Szew barw na brzegu rzutu (`SEAM_*`) na sferze o znanym wyniku (cel i tekstura jak w sheetFit.ts). Rzut z przodu ma
// barwy tekstury celu, a w lewej połowie (x < 0) czerwony nalot +TINT. Dopasowanie barw (jedno na teksturę) bierze
// z niego połowę, więc bez szwu tekstura za brzegiem rzutu po lewej jest za mało czerwona, a po prawej za bardzo. Szew
// rozlewa różnicę od brzegu: barwa tuż za brzegiem ma być jak tuż przed nim. Miara: R/G (cieniowanie mnoży kanały, więc
// iloraz go nie zależy) w punktach folii 50° od przodu (rzut kryje) i 78° (rzut zgasł, cos < SHEET_COVER_LO), z kamery
// patrzącej z boku; skok ilorazu z szwem ma być najwyżej 0.35 skoku bez szwu, po obu stronach.
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

type Vec3 = [number, number, number];
const R = 0.6;
const TINT = 0.15;
const T = (v: number): Vec3 => [0.35 + 0.3 * v, 0.55 - 0.2 * v, 0.3 + 0.2 * v];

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
function texture() {
  const [w, h] = [4, 256];
  const data = new Uint8Array(4 * w * h);
  for (let j = 0; j < h; j++) {
    const c = T((j + 0.5) / h);
    for (let i = 0; i < w; i++) data.set([byte(c[0]), byte(c[1]), byte(c[2]), 255], 4 * (j * w + i));
  }
  return { width: w, height: h, data };
}

/** Rzut z przodu 512²: 200 px na jednostkę; barwa celu na wysokości y·r/(r + s), po lewej z nalotem. */
const SIZE = 512;
const SCALE = 200;
function sheet(s: number) {
  const data = new Uint8Array(4 * SIZE * SIZE);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const x = (px + 0.5 - SIZE / 2) / SCALE;
      const y = (SIZE / 2 - py - 0.5) / SCALE;
      if (Math.hypot(x, y) > R + s + 0.05) continue;
      const c = T((1 - (y * R) / (R + s) / R) / 2);
      const tint = x < 0 ? TINT : 0;
      data.set([byte(c[0] + tint), byte(c[1]), byte(c[2]), 255], 4 * (py * SIZE + px));
    }
  }
  return { width: SIZE, height: SIZE, data };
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
renderer.view.foil = "sheet";
const view = { right: [1, 0, 0] as Vec3, scale: SCALE, forward: [0, 0, -1] as Vec3, enabled: 1, pixel: [SIZE / 2, SIZE / 2] as [number, number], plane: [0, 0] as [number, number], up: [0, 1, 0] as Vec3, depth: 0, distance: 0 };

async function shot(camera: OrbitCamera) {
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
/** R/G w pikselu punktu świata, średnio z okna 3 × 3. */
function ratio(px: Uint8Array, camera: OrbitCamera, p: Vec3) {
  const m = camera.viewProj(1);
  const c = [0, 1, 2, 3].map((r) => m[0]![r]! * p[0] + m[1]![r]! * p[1] + m[2]![r]! * p[2] + m[3]![r]!);
  const [x, y] = [Math.floor(((c[0]! / c[3]! + 1) / 2) * RENDER), Math.floor(((1 - c[1]! / c[3]!) / 2) * RENDER)];
  let [r, g] = [0, 0];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const k = 4 * ((y + dy) * RENDER + x + dx); r += px[k]!; g += px[k + 1]!; }
  return r / g;
}

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
for (const res of [96, 128]) {
  const foil = await sw.buildFoil(res);
  renderer.foilChanged();
  const s = Math.max(foil.skin, 0.6 * foil.h);
  renderer.setSheet({ image: sheet(s), views: [view] });
  const jumps: Record<string, number[]> = { on: [], off: [] };
  for (const seam of [true, false]) {
    renderer.seam = seam;
    renderer.foilChanged();
    for (const side of [-1, 1]) {
      // Punkty na równiku folii (sfera R + s, y = 0,1), w stronę boku `side`; kamera z boku pod 64°.
      const at = (deg: number): Vec3 => { const a = (deg * Math.PI) / 180; return [side * (R + s) * Math.sin(a), 0.1, (R + s) * Math.cos(a)]; };
      const camera = new OrbitCamera();
      [camera.yaw, camera.pitch, camera.distance] = [(side * 64 * Math.PI) / 180, 0, 3.2];
      const px = await shot(camera);
      jumps[seam ? "on" : "off"]!.push(Math.abs(ratio(px, camera, at(50)) - ratio(px, camera, at(78))));
    }
  }
  const [on, off] = [jumps.on!, jumps.off!];
  check(on.every((j, k) => j <= 0.35 * off[k]!), `res ${res}: skok R/G na brzegu rzutu lewy / prawy: bez szwu ${off.map((j) => j.toFixed(3)).join(" / ")}, z szwem ${on.map((j) => j.toFixed(3)).join(" / ")}`);
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
