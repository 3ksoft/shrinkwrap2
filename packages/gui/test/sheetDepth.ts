// Dopasowanie głębi obrazu do folii i test zgodności głębi rzutu na sferze o znanym wyniku (cel i tekstura jak w
// sheetFit.ts). Folia leży w całości w wycinku, więc rzut bierze piksel i głębię punktu folii; głębia obrazu jest
// afiniczna w głębokości sfery folii o promieniu ρ (średnia odległość wierzchołków od środka), więc dopasowanie
// odzyskuje a i b dokładnie, z błędem Surface Nets. Łata obrazu z głębią bliżej o 0.1 i innym kolorem odpada w drugim
// przebiegu dopasowania i z rzutu: dopasowanie barw odzyskuje A i B jak bez łaty. Bez głębi ta sama łata je
// przesuwa (kontrola, że test jest czuły).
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

/**
 * Rzut z przodu 512²: 200 px na jednostkę, środek kadru w (0, 0); poza sferą r + s przezroczysty. Głębia obrazu
 * to v = 0.5 + z / (2ρ), z głębokość sfery folii ku kamerze, więc d = −z = a·v + b z a = −2ρ, b = ρ. Kolor jak w
 * sheetFit.ts: piksel na wysokości y ma kolor celu na wysokości y·r/(r + s). Łata (x > PATCH, y > PATCH) ma kolor magenty i głębię bliżej o 0.1.
 */
const SIZE = 512;
const SCALE = 200;
const PATCH = 0.12;
function sheet(a: Vec3, b: Vec3, s: number, radius: number) {
  const data = new Uint8Array(4 * SIZE * SIZE);
  const depth = new Float32Array(SIZE * SIZE);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const x = (px + 0.5 - SIZE / 2) / SCALE;
      const y = (SIZE / 2 - py - 0.5) / SCALE;
      const z = Math.sqrt(Math.max(radius ** 2 - x * x - y * y, 0));
      const patch = x > PATCH && y > PATCH;
      depth[py * SIZE + px] = 0.5 + z / (2 * radius) + (patch ? 0.1 : 0);
      if (Math.hypot(x, y) > R + s + 0.05) continue;
      const t = T((1 - (y * R) / (R + s) / R) / 2);
      const c = patch ? [1, 0, 1] : [a[0] * t[0] + b[0], a[1] * t[1] + b[1], a[2] * t[2] + b[2]];
      data.set([byte(c[0]!), byte(c[1]!), byte(c[2]!), 255], 4 * (py * SIZE + px));
    }
  }
  return { image: { width: SIZE, height: SIZE, data }, depth: { width: SIZE, height: SIZE, data: depth } };
}

const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const color = sw.device.createTexture({ size: [256, 256], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT });
const mesh = sphere(128, 64);
sw.loadTarget(mesh);
// Bez upraszczania: środki dużych trójkątów QEM leżą pod sferą r + s i przesuwają prostą o kilka procent.
sw.setSimplify(false);
renderer.setAppearance({ uvs: mesh.uvs, image: texture() });
renderer.setTargetNormals(vertexNormals(mesh.positions, mesh.indices));
renderer.view.foil = "sheet";
const view = { right: [1, 0, 0] as Vec3, scale: SCALE, forward: [0, 0, -1] as Vec3, enabled: 1, pixel: [SIZE / 2, SIZE / 2] as [number, number], plane: [0, 0] as [number, number], depth: 1, distance: 0 };

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const fmt = (v: number[]) => v.map((x) => x.toFixed(3)).join(", ");
const a: Vec3 = [0.5, 1.5, 0.8];
const b: Vec3 = [0.1, -0.2, 0.05];

for (const res of [64, 96, 128]) {
  const foil = await sw.buildFoil(res);
  renderer.foilChanged();
  const s = Math.max(foil.skin, 0.6 * foil.h);
  const { positions } = await sw.readFoil();
  let sum = 0;
  for (let i = 0; i < positions.length; i += 3) sum += Math.hypot(positions[i]!, positions[i + 1]!, positions[i + 2]!);
  const radius = sum / (positions.length / 3);
  const { image, depth } = sheet(a, b, s, radius);
  // Z głębią: prosta z drugiego przebiegu (bez łaty), łata wyłączona z rzutu, więc barwy jak bez niej.
  renderer.setSheet({ image, views: [view], depth });
  renderer.render(color, new OrbitCamera(), mesh.indices.length / 3);
  const fit = (await renderer.readSheetFit()) as { scale: Vec3; offset: Vec3; depthScale: Vec3; depthOffset: Vec3; depthSpread: Vec3 };
  const [da, db, spread] = [fit.depthScale[0], fit.depthOffset[0], fit.depthSpread[0]];
  const aErr = Math.abs(da / (-2 * radius) - 1);
  const bErr = Math.abs(db - radius);
  check(aErr < 0.03 && bErr < 0.01 && spread > 0 && spread < 0.01, `res ${res} głębia: a ${da.toFixed(4)} (błąd ${(100 * aErr).toFixed(2)} %), b ${db.toFixed(4)} (błąd ${bErr.toFixed(4)}), rozrzut ${spread.toFixed(4)}`);
  const scaleErr = Math.max(...fit.scale.map((x, k) => Math.abs(x / a[k]! - 1)));
  const offsetErr = Math.max(...fit.offset.map((x, k) => Math.abs(x - b[k]!)));
  check(scaleErr < 0.03 && offsetErr < 0.01, `res ${res} barwy z głębią: skala [${fmt(fit.scale)}] (błąd ${(100 * scaleErr).toFixed(2)} %), przesunięcie [${fmt(fit.offset)}] (błąd ${offsetErr.toFixed(4)})`);
  // Kontrola: bez głębi łata wchodzi do dopasowania barw i je przesuwa.
  renderer.setSheet({ image, views: [view] });
  renderer.render(color, new OrbitCamera(), mesh.indices.length / 3);
  const plain = await renderer.readSheetFit();
  const plainErr = Math.max(...plain.offset.map((x, k) => Math.abs(x - b[k]!)), ...plain.scale.map((x, k) => Math.abs(x / a[k]! - 1)));
  check(plainErr > 0.03, `res ${res} barwy bez głębi (kontrola, łata w dopasowaniu): skala [${fmt(plain.scale)}], przesunięcie [${fmt(plain.offset)}] (błąd ${plainErr.toFixed(3)})`);
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
