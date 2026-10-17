// Zrzuty z przodu bez przeglądarki: folia z domyślnymi ustawieniami GUI (tryb sheet i solid) i sam cel (appearance),
// rzutem ortograficznym z rejestracją arkusza (`registerSheet`): zrzut ma wymiary obrazu rzutu i pokrywa się z nim piksel w piksel.
//   bun test/_shots.ts patrolman2 scientist
import { ADAPT_TOLERANCE, CARVE_DEPTH, CARVE_SMOOTH, REPAIR_ROUNDS } from "@shrinkwrap/engine";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";
import { Renderer } from "../src/renderer";
import { registerSheet, type SheetSpec, type SheetViewRecord } from "../src/sheet";

/** Kamera ortograficzna z przodu (+Z) w ramce obrazu rzutu: piksel (px, py) ↔ (plane + (p − pixel) / scale). */
class SheetCamera extends OrbitCamera {
  constructor(private readonly sheet: SheetViewRecord, private readonly size: [number, number]) {
    super();
    this.reset();
    this.lookAlong(2, 1);
    this.distance = 5;
  }
  override viewProj(): number[][] {
    const { pixel, plane, scale } = this.sheet;
    const [w, h] = this.size;
    const [l, r] = [plane[0] - pixel[0] / scale, plane[0] + (w - pixel[0]) / scale];
    const [t, b] = [plane[1] + pixel[1] / scale, plane[1] - (h - pixel[1]) / scale];
    const [near, far] = [0.1, 10];
    // Widok: kamera w (0, 0, distance) patrzy wzdłuż −Z, więc x i y świata to x i y widoku, z widoku = z − distance.
    return [
      [2 / (r - l), 0, 0, 0],
      [0, 2 / (t - b), 0, 0],
      [0, 0, -1 / (far - near), 0],
      [-(r + l) / (r - l), -(t + b) / (t - b), (this.distance - near) / (far - near), 1],
    ];
  }
}

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const MAGICK = "/nix/store/i22x77kkpiss54gc4xrddx5kv7bk8inf-imagemagick-7.1.2-31/bin/magick";
const out = resolve(import.meta.dir, "../../../issues/shots");
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "shots-"));

/** Obraz (dowolny format) jako surowe RGBA przez ImageMagick. */
function decode(bytes: Uint8Array, name: string) {
  const file = join(tmp, name);
  writeFileSync(file, bytes);
  const [w, h] = Bun.spawnSync([MAGICK, "identify", "-format", "%w %h", `${file}[0]`]).stdout.toString().split(" ").map(Number) as [number, number];
  const data = new Uint8Array(Bun.spawnSync([MAGICK, file, "-depth", "8", "rgba:-"]).stdout);
  return { width: w, height: h, data };
}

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
  const raw = join(tmp, "frame.rgba");
  writeFileSync(raw, px);
  Bun.spawnSync([MAGICK, "-size", `${W}x${H}`, "-depth", "8", `rgba:${raw}`, path]);
}

// Ustawienia jak w GUI po starcie (App.vue).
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

for (const name of process.argv.slice(2)) {
  const dir = resolve(import.meta.dir, "../public/models/generated", name);
  const file = join(dir, `${name}.glb`);
  const mesh = parseModel(file, readFileSync(file).buffer as ArrayBuffer);
  sw.loadTarget(mesh);
  renderer.setAppearance({
    ...(mesh.uvs ? { uvs: mesh.uvs } : {}),
    ...(mesh.texture ? { image: decode(mesh.texture.bytes, "base") } : {}),
  });
  const spec = JSON.parse(readFileSync(join(dir, `${name}.sheet.json`), "utf8")) as SheetSpec;
  const depth = spec.depth
    ? { ...spec.depth, data: Float32Array.from(new Uint16Array(readFileSync(join(dir, spec.depth.file)).buffer.slice(0)), (v) => v / 65535) }
    : undefined;
  const image = decode(readFileSync(join(dir, spec.image)), "sheet");
  const views = registerSheet(mesh.positions, spec);
  renderer.setSheet({ image, views, ...(depth ? { depth } : {}) });
  await sw.analyzeTarget();
  const started = performance.now();
  const stats = await sw.buildFoil(256);
  renderer.foilChanged();
  console.log(`${name}: ${stats.vertCount} wierzchołków, χ ${stats.vertCount - stats.edgeCount + stats.triCount}, ${((performance.now() - started) / 1000).toFixed(1)} s`);
  const camera = new SheetCamera(views[0]!, [image.width, image.height]);
  const color = sw.device.createTexture({ size: [image.width, image.height], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const triCount = mesh.indices.length / 3;
  for (const [suffix, view] of [
    ["target", { active: "target", target: "appearance", foil: "hidden" }],
    ["foil-sheet", { active: "foil", target: "hidden", foil: "sheet" }],
    ["foil-solid", { active: "foil", target: "hidden", foil: "solid" }],
  ] as const) {
    Object.assign(renderer.view, view);
    // Dopasowanie rzutu liczy się w kolejnych klatkach: kilka klatek przed zapisem.
    for (let i = 0; i < 4; i++) renderer.render(color, camera, triCount);
    await save(color, join(out, `${name}-${suffix}.png`));
  }
  // Głowa pod kątem 3/4 z perspektywą: tam widać, czy rzut z przodu trafia w bok głowy (gogle, uszy).
  const head = sw.device.createTexture({ size: [800, 800], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const orbit = new OrbitCamera();
  orbit.reset();
  orbit.yaw = -0.9;
  orbit.pitch = 0.1;
  orbit.distance = 0.75;
  let top = -Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) top = Math.max(top, mesh.positions[i]!);
  orbit.center([0, top - 0.17, 0]);
  for (const [suffix, view] of [
    ["head-target", { active: "target", target: "appearance", foil: "hidden" }],
    ["head-foil-sheet", { active: "foil", target: "hidden", foil: "sheet" }],
  ] as const) {
    Object.assign(renderer.view, view);
    for (let i = 0; i < 4; i++) renderer.render(head, orbit, triCount);
    await save(head, join(out, `${name}-${suffix}.png`));
  }
  // Daszek od dołu z przodu: granica rzutu pod daszkiem.
  orbit.yaw = 0;
  orbit.pitch = -0.45;
  orbit.distance = 0.55;
  orbit.center([0, top - 0.2, 0]);
  for (const [suffix, view] of [
    ["visor-foil-sheet", { active: "foil", target: "hidden", foil: "sheet" }],
    ["visor-foil-depth", { active: "foil", target: "hidden", foil: "depth" }],
  ] as const) {
    Object.assign(renderer.view, view);
    for (let i = 0; i < 4; i++) renderer.render(head, orbit, triCount);
    await save(head, join(out, `${name}-${suffix}.png`));
  }
  head.destroy();
  color.destroy();
}
rmSync(tmp, { recursive: true });
process.exit(0);
