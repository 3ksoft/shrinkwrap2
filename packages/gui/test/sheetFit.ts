// Dopasowanie kolorów tekstury celu do rzutu (`sheetFit`) na sferze o znanym wyniku. Cel to sfera r
// z teksturą zależną tylko od wysokości, T(v) z v = (1 − y/r)/2. Rzut z przodu ma kolor A·T + B
// policzony w najbliższym punkcie celu: folia leży na sferze r + s, więc punkt rzutu na wysokości y
// odpowiada wysokości celu y·r/(r + s). Przekształcenie średnia/odchylenie odzyskuje wtedy A i B
// dokładnie, z błędem kwantyzacji 8-bitowych obrazów i pozycji wierzchołków Surface Nets.
// Drugi przypadek: rzut równy teksturze daje tożsamość.
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { vertexNormals } from "../src/mesh";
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

/** Rzut z przodu 512²: 200 px na jednostkę, środek kadru w (0, 0); poza sferą r + s przezroczysty. */
const SIZE = 512;
const SCALE = 200;
function sheet(a: Vec3, b: Vec3, s: number) {
  const data = new Uint8Array(4 * SIZE * SIZE);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const x = (px + 0.5 - SIZE / 2) / SCALE;
      const y = (SIZE / 2 - py - 0.5) / SCALE;
      if (Math.hypot(x, y) > R + s + 0.05) continue;
      const t = T((1 - (y * R) / (R + s) / R) / 2);
      data.set([byte(a[0] * t[0] + b[0]), byte(a[1] * t[1] + b[1]), byte(a[2] * t[2] + b[2]), 255], 4 * (py * SIZE + px));
    }
  }
  return { width: SIZE, height: SIZE, data };
}

const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const color = sw.device.createTexture({ size: [256, 256], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT });
const mesh = sphere(128, 64);
sw.loadTarget(mesh);
renderer.setAppearance({ uvs: mesh.uvs, image: texture() });
renderer.setTargetNormals(vertexNormals(mesh.positions, mesh.indices));
renderer.view.foil = "sheet";
const view = { right: [1, 0, 0] as Vec3, scale: SCALE, forward: [0, 0, -1] as Vec3, enabled: 1, pixel: [SIZE / 2, SIZE / 2] as [number, number], plane: [0, 0] as [number, number], depth: 0, distance: 0 };

const cases: { name: string; a: Vec3; b: Vec3 }[] = [
  { name: "A·T + B", a: [0.5, 1.5, 0.8], b: [0.1, -0.2, 0.05] },
  { name: "tożsamość", a: [1, 1, 1], b: [0, 0, 0] },
];
let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const fmt = (v: number[]) => v.map((x) => x.toFixed(3)).join(", ");

for (const res of [64, 96, 128]) {
  const foil = await sw.buildFoil(res);
  renderer.foilChanged();
  const s = Math.max(foil.skin, 0.6 * foil.h);
  for (const { name, a, b } of cases) {
    renderer.setSheet({ image: sheet(a, b, s), views: [view] });
    renderer.render(color, new OrbitCamera(), mesh.indices.length / 3);
    const fit = await renderer.readSheetFit();
    const scaleErr = Math.max(...fit.scale.map((x, k) => Math.abs(x / a[k]! - 1)));
    const offsetErr = Math.max(...fit.offset.map((x, k) => Math.abs(x - b[k]!)));
    check(scaleErr < 0.03 && offsetErr < 0.01, `res ${res} ${name}: skala [${fmt(fit.scale)}] (błąd ${(100 * scaleErr).toFixed(2)} %), przesunięcie [${fmt(fit.offset)}] (błąd ${offsetErr.toFixed(4)})`);
  }
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
