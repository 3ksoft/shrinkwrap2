// Eksport folii do GLB z teksturą (atlas xatlas, wypiekanie barw w przestrzeni UV, PNG, GLB) na sferze o znanym wyniku
// (cel i tekstura jak w sheetFit.ts). Rzut z przodu ma barwy tekstury celu w najbliższym punkcie (dopasowanie barw to
// tożsamość), więc barwa folii wszędzie, także tam, gdzie rzut nie sięga, to T(v) celu na wysokości y·r/(r + s).
// GLB czyta z powrotem loader GUI (`parseModel`); barwa tekstury w UV każdego wierzchołka ma się zgadzać z T(v)
// (mediana i p95 błędu na kanał), UV w [0, 1], wierzchołki na swoich pozycjach (siatka eksportu to folia).
import { create, globals } from "webgpu";
import { padAtlas, unwrapFoil } from "../src/atlas";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { encodeGlb } from "../src/glbExport";
import { parseModel } from "../src/mesh";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

type Vec3 = [number, number, number];
const R = 0.6;
const T = (v: number): Vec3 => [0.2 + 0.5 * v, 0.7 - 0.4 * v, 0.1 + 0.3 * v];
const MAGICK = process.env.MAGICK ?? "magick";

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

const SIZE = 512;
const SCALE = 200;
function sheet(s: number) {
  const data = new Uint8Array(4 * SIZE * SIZE);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const x = (px + 0.5 - SIZE / 2) / SCALE;
      const y = (SIZE / 2 - py - 0.5) / SCALE;
      if (Math.hypot(x, y) > R + s + 0.05) continue;
      const t = T((1 - (y * R) / (R + s) / R) / 2);
      data.set([byte(t[0]), byte(t[1]), byte(t[2]), 255], 4 * (py * SIZE + px));
    }
  }
  return { width: SIZE, height: SIZE, data };
}

const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const color = sw.device.createTexture({ size: [64, 64], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT });
const mesh = sphere(128, 64);
sw.loadTarget(mesh);
renderer.setAppearance({ uvs: mesh.uvs, image: texture() });
renderer.view.foil = "sheet";
const view = { right: [1, 0, 0] as Vec3, scale: SCALE, forward: [0, 0, -1] as Vec3, enabled: 1, pixel: [SIZE / 2, SIZE / 2] as [number, number], plane: [0, 0] as [number, number], up: [0, 1, 0] as Vec3, depth: 0, distance: 0 };

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.floor(q * (v.length - 1))]!;

for (const res of [64, 128]) {
  const foil = await sw.buildFoil(res);
  renderer.foilChanged();
  const s = Math.max(foil.skin, 0.6 * foil.h);
  renderer.setSheet({ image: sheet(s), views: [view] });
  renderer.render(color, new OrbitCamera(), mesh.indices.length / 3);
  const t0 = performance.now();
  const atlas = await unwrapFoil(await sw.readFoil(), 1024);
  const rgba = padAtlas(await renderer.bake(atlas), atlas.width, atlas.height);
  const png = new Uint8Array(Bun.spawnSync([MAGICK, "-size", `${atlas.width}x${atlas.height}`, "-depth", "8", "rgba:-", "png:-"], { stdin: rgba }).stdout);
  const glb = encodeGlb(atlas, png, "foil");
  const ms = performance.now() - t0;
  const back = parseModel("foil.glb", glb.buffer as ArrayBuffer);
  const [w, h] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", "png:-"], { stdin: back.texture!.bytes }).stdout.toString().split(" ").map(Number) as [number, number];
  const pixels = new Uint8Array(Bun.spawnSync([MAGICK, "png:-", "-depth", "8", "rgba:-"], { stdin: back.texture!.bytes }).stdout);
  const uvs = back.uvs!;
  let outside = 0;
  const errors: number[] = [];
  // Loader normalizuje model do [-1, 1]³; pozycje porównujemy z atlasem po tej samej skali.
  for (let i = 0; i < back.positions.length / 3; i++) {
    const [u, v] = [uvs[2 * i]!, uvs[2 * i + 1]!];
    if (u < 0 || u > 1 || v < 0 || v > 1) outside++;
    const k = Math.min(h - 1, Math.floor(v * h)) * w + Math.min(w - 1, Math.floor(u * w));
    const y = atlas.positions[3 * i + 1]!;
    const want = T((1 - (y * R) / Math.hypot(atlas.positions[3 * i]!, y, atlas.positions[3 * i + 2]!) / R) / 2);
    for (let c = 0; c < 3; c++) errors.push(Math.abs(pixels[4 * k + c]! / 255 - want[c]!));
  }
  const [median, p95] = [quantile(errors, 0.5), quantile(errors, 0.95)];
  check(outside === 0 && median < 0.01 && p95 < 0.04 && back.indices.length === atlas.indices.length,
    `res ${res}: atlas ${atlas.width}×${atlas.height}, ${atlas.positions.length / 3} wierzchołków (folia ${foil.vertCount}), ${atlas.indices.length / 3} trójkątów; UV poza [0, 1]: ${outside}; błąd barwy w UV wierzchołków mediana ${median.toFixed(4)}, p95 ${p95.toFixed(4)}; GLB ${(glb.length / 1e6).toFixed(2)} MB, ${ms.toFixed(0)} ms`);
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
