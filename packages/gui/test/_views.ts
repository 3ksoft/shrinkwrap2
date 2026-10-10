// Tymczasowe: render modelu z 4 stron do PNG (offscreen, Dawn), tekstura dekodowana przez ImageMagick.
import { readFileSync, writeFileSync } from "node:fs";
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const [file, out, magick] = process.argv.slice(2) as [string, string, string];
const SIZE = 512;
const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const b = readFileSync(file);
const mesh = parseModel(file, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
sw.loadTarget(mesh);
let image;
if (mesh.texture && mesh.uvs) {
  const src = `${out}.tex`;
  writeFileSync(src, mesh.texture.bytes);
  const size = Bun.spawnSync([magick, "identify", "-format", "%w %h", src]).stdout.toString().trim().split(" ").map(Number);
  const rgba = Bun.spawnSync([magick, src, "-depth", "8", "rgba:-"]).stdout;
  image = { width: size[0]!, height: size[1]!, data: new Uint8Array(rgba) };
  console.log("tekstura", mesh.texture.mimeType, size.join("×"));
}
renderer.setAppearance({ ...(mesh.uvs && image ? { uvs: mesh.uvs, image } : {}), ...(mesh.colors ? { colors: mesh.colors } : {}) });
const color = sw.device.createTexture({ size: [SIZE, SIZE], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const camera = new OrbitCamera();
const views: [string, () => void][] = [
  ["front", () => camera.lookAlong(2, 1)],
  ["back", () => camera.lookAlong(2, -1)],
  ["left", () => camera.lookAlong(0, 1)],
];
(camera as { fovY: number }).fovY = (10 * Math.PI) / 180;
for (const [name, set] of views) {
  camera.reset();
  set();
  camera.distance = 1.12 / Math.tan(camera.fovY / 2);
  renderer.render(color, camera, 1, mesh.indices.length / 3);
  const buffer = sw.device.createBuffer({ size: SIZE * SIZE * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const enc = sw.device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: color }, { buffer, bytesPerRow: SIZE * 4 }, [SIZE, SIZE]);
  sw.device.queue.submit([enc.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  writeFileSync(`${out}_${name}.rgba`, new Uint8Array(buffer.getMappedRange().slice(0)));
  buffer.unmap();
  Bun.spawnSync([magick, "-size", `${SIZE}x${SIZE}`, "-depth", "8", `rgba:${out}_${name}.rgba`, `${out}_${name}.png`]);
}
sw.device.destroy();
