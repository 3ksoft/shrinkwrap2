// Tymczasowe: głowa Eleny mv4 na folii 128 z trzema arkuszami (sam przód i tył, boki z turnaroundu, boki z Ideogramu),
// te same kąty co `foil_compare.html`. Zapisuje klatki i zestawienie `heads_compare.png` w katalogu assetu.
//   MAGICK=… bun test/_headViews.ts
import { ADAPT_TOLERANCE, CARVE_DEPTH, CARVE_SMOOTH, REPAIR_ROUNDS } from "@shrinkwrap/engine";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";
import { Renderer } from "../src/renderer";
import { registerSheet, type SheetSpec } from "../src/sheet";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const MAGICK = process.env["MAGICK"] ?? "magick";
const name = "elena-vex-kovar-kcd1i_mv4";
const dir = resolve(import.meta.dir, "../../assets/out/elena-vex-kovar-kcd1i");
const out = join(dir, "heads");
mkdirSync(out, { recursive: true });
const SIZE = 640;
const YAWS = [1.57, 0.82, 0, -0.82, -1.57, 3.14];

const decode = (file: string) => {
  const [width, height] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", file]).stdout.toString().split(" ").map(Number) as [number, number];
  return { width, height, data: new Uint8Array(Bun.spawnSync([MAGICK, file, "-depth", "8", "rgba:-"]).stdout) };
};

const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
async function save(color: GPUTexture, path: string) {
  const [W, H] = [color.width, color.height];
  const row = Math.ceil((W * 4) / 256) * 256;
  const buffer = sw.device.createBuffer({ size: row * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = sw.device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: color }, { buffer, bytesPerRow: row }, [W, H]);
  sw.device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const src = new Uint8Array(buffer.getMappedRange());
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) px.set(src.subarray(y * row, y * row + W * 4), y * W * 4);
  buffer.unmap();
  buffer.destroy();
  const raw = join(out, "frame.rgba");
  writeFileSync(raw, px);
  Bun.spawnSync([MAGICK, "-size", `${W}x${H}`, "-depth", "8", `rgba:${raw}`, path]);
}

sw.setMud("views");
sw.setCarveDepth(CARVE_DEPTH);
sw.setSmooth(CARVE_SMOOTH);
sw.setNarrow(false);
sw.setAdaptive(true);
sw.setPull(0.1);
sw.setWrap(true);
sw.setCollapse(true);
sw.setSimplify(true);
sw.setRepair(REPAIR_ROUNDS);
sw.setAdaptTolerance(ADAPT_TOLERANCE);
sw.setVisibilityThreshold(0);

const file = join(dir, `${name}.ply`);
const bytes = readFileSync(file);
const mesh = parseModel(file, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
sw.loadTarget(mesh);
renderer.setAppearance({ ...(mesh.colors ? { colors: mesh.colors } : {}) });
await sw.analyzeTarget();
const started = performance.now();
const stats = await sw.buildFoil(128);
renderer.foilChanged();
console.log(`folia: ${stats.triCount} trójkątów, ${((performance.now() - started) / 1000).toFixed(1)} s`);

const turnaround = JSON.parse(readFileSync(join(dir, `${name}.sheet.json`), "utf8")) as SheetSpec;
const ideogram = JSON.parse(readFileSync(join(dir, `${name}.sheet.ideogram.json`), "utf8")) as SheetSpec;
const variants: [string, SheetSpec][] = [
  ["front", { ...turnaround, image: `${name}_aligned.png`, views: turnaround.views.slice(0, 2) }],
  ["turnaround", turnaround],
  ["ideogram", ideogram],
];

const color = sw.device.createTexture({ size: [SIZE, SIZE], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const orbit = new OrbitCamera();
orbit.reset();
orbit.pitch = 0;
orbit.distance = 0.48;
orbit.center([0, 0.84, 0.025]);
Object.assign(renderer.view, { active: "foil", target: "hidden", foil: "sheet", wire: false });
const triCount = mesh.indices.length / 3;
const rows: string[] = [];
for (const [label, spec] of variants) {
  renderer.setSheet({ image: decode(join(dir, spec.image)), views: registerSheet(mesh.positions, spec) });
  const frames: string[] = [];
  for (const yaw of YAWS) {
    orbit.yaw = yaw;
    for (let i = 0; i < 4; i++) renderer.render(color, orbit, triCount);
    const path = join(out, `${label}_${yaw}.png`);
    await save(color, path);
    frames.push(path);
  }
  const row = join(out, `row_${label}.png`);
  Bun.spawnSync([MAGICK, ...frames, "-resize", "400x400", "+append", "-gravity", "NorthWest", "-fill", "#ffb05c", "-pointsize", "26", "-annotate", "+12+8", label, row]);
  rows.push(row);
}
Bun.spawnSync([MAGICK, ...rows, "-append", join(dir, "heads_compare.png")]);
console.log(`zestawienie → ${join(dir, "heads_compare.png")}`);
process.exit(0);
