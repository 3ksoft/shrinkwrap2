// Tekstura celu pod folią z kamer wzdłuż osi (`targetProjected`) na walcu z żebrami o znanym wyniku. Promień
// r(θ) = R + A · ((1 + cos Nθ) / 2)^POWER (ostre grzbiety, płaskie doliny), oś y, θ = 0 z przodu (+z); tekstura czerwona
// na grzbietach (cos Nθ > 0) i niebieska w dolinach. Folia leży na grzbietach i mostkuje doliny. Z tyłu (tryb folii
// `model`, kamera z daleka, prawie ortograficznie) piksel ma wziąć barwę punktu celu, w który trafia oś z: udział
// czerwieni w pasie |x| < 0.5 R liczony analitycznie z pierwszego trafienia promienia od tyłu. Najbliższy punkt celu
// ściągał folię na grzbiety, więc czerwieni było za dużo.
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const [R, A, N, POWER, HALF] = [0.4, 0.04, 24, 4, 0.5];
const [SEGMENTS, RINGS] = [768, 32];
const radius = (theta: number) => R + A * ((1 + Math.cos(N * theta)) / 2) ** POWER;
const ridge = (theta: number) => Math.cos(N * theta) > 0;

function ribbed() {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= RINGS; j++) {
    const y = -HALF + (2 * HALF * j) / RINGS;
    for (let i = 0; i <= SEGMENTS; i++) {
      const theta = (2 * Math.PI * i) / SEGMENTS;
      positions.push(radius(theta) * Math.sin(theta), y, radius(theta) * Math.cos(theta));
      uvs.push(i / SEGMENTS, 0.5);
    }
  }
  for (let j = 0; j < RINGS; j++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const q = j * (SEGMENTS + 1) + i;
      indices.push(q, q + 1, q + SEGMENTS + 1, q + 1, q + SEGMENTS + 2, q + SEGMENTS + 1);
    }
  }
  // Zaślepki: środek i obwód, UV środka w dolinie (niebieski).
  for (const [y, flip] of [[-HALF, true], [HALF, false]] as const) {
    const center = positions.length / 3;
    positions.push(0, y, 0);
    uvs.push(0.5 / N, 0.5);
    const ring = y < 0 ? 0 : RINGS * (SEGMENTS + 1);
    for (let i = 0; i < SEGMENTS; i++) indices.push(...(flip ? [center, ring + i + 1, ring + i] : [center, ring + i, ring + i + 1]));
  }
  return { positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

/** Tekstura w U: czerwona na grzbietach, niebieska w dolinach (4096 × 4). */
function texture() {
  const [w, h] = [4096, 4];
  const data = new Uint8Array(4 * w * h);
  for (let x = 0; x < w; x++) {
    const rgb = ridge((2 * Math.PI * (x + 0.5)) / w) ? [230, 30, 30] : [30, 30, 230];
    for (let y = 0; y < h; y++) data.set([...rgb, 255], 4 * (y * w + x));
  }
  return { width: w, height: h, data };
}

/** Udział czerwieni w pasie |x| < 0.5 R z tyłu: pierwsze trafienie promienia wzdłuż +z od strony −z. */
function expectedRed() {
  const bins = 2000;
  const best = new Float64Array(bins).fill(Infinity);
  const red = new Uint8Array(bins);
  for (let i = 0; i < 400000; i++) {
    const theta = Math.PI / 2 + (Math.PI * (i + 0.5)) / 400000;
    const [x, z] = [radius(theta) * Math.sin(theta), radius(theta) * Math.cos(theta)];
    const b = Math.floor(((x / (0.5 * R)) * 0.5 + 0.5) * bins);
    if (b < 0 || b >= bins || z >= best[b]!) continue;
    best[b] = z;
    red[b] = ridge(theta) ? 1 : 0;
  }
  return red.reduce((s, v) => s + v, 0) / bins;
}

const RENDER = 768;
const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const color = sw.device.createTexture({ size: [RENDER, RENDER], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const mesh = ribbed();
sw.loadTarget(mesh);
// Bez owijania: test dotyczy rzutu tekstury, a owijanie na 49 tys. drobnych trójkątów celu przegląda długie listy kubełków.
sw.setWrap(false);
renderer.setAppearance({ uvs: mesh.uvs, image: texture() });
renderer.view.active = "foil";
renderer.view.target = "hidden";
renderer.view.foil = "model";
const camera = new OrbitCamera();
[camera.yaw, camera.pitch, camera.distance] = [Math.PI, 0, 12];

async function shot() {
  renderer.render(color, camera, mesh.indices.length / 3);
  const buffer = sw.device.createBuffer({ size: RENDER * RENDER * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = sw.device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: color }, { buffer, bytesPerRow: RENDER * 4 }, [RENDER, RENDER]);
  sw.device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(buffer.getMappedRange().slice(0));
  buffer.unmap();
  if (process.env.SHOT) Bun.spawnSync([process.env.MAGICK ?? "magick", "-size", `${RENDER}x${RENDER}`, "-depth", "8", "rgba:-", `${process.env.SHOT}/ribbed.png`], { stdin: px });
  return px;
}
/** Piksel ekranu punktu świata. */
function project(p: [number, number, number]): [number, number] {
  const m = camera.viewProj(1);
  const c = [0, 1, 2, 3].map((r) => m[0]![r]! * p[0] + m[1]![r]! * p[1] + m[2]![r]! * p[2] + m[3]![r]!);
  return [((c[0]! / c[3]! + 1) / 2) * RENDER, ((1 - c[1]! / c[3]!) / 2) * RENDER];
}

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const expected = expectedRed();
for (const res of [96, 128]) {
  await sw.buildFoil(res);
  renderer.foilChanged();
  const px = await shot();
  // Pas |x| < 0.5 R na wysokości y ∈ [−0.25, 0.25]; czerwony i niebieski rozróżnia przewaga kanału.
  const [x0] = project([0.5 * R, 0, -R]);
  const [x1] = project([-0.5 * R, 0, -R]);
  const [, y0] = project([0, 0.25, -R]);
  const [, y1] = project([0, -0.25, -R]);
  let [red, blue] = [0, 0];
  for (let y = Math.ceil(Math.min(y0, y1)); y < Math.max(y0, y1); y++) {
    for (let x = Math.ceil(Math.min(x0, x1)); x < Math.max(x0, x1); x++) {
      const i = 4 * (y * RENDER + x);
      if (px[i]! > px[i + 2]! + 60) red++;
      else if (px[i + 2]! > px[i]! + 60) blue++;
    }
  }
  const share = red / Math.max(1, red + blue);
  check(Math.abs(share - expected) < 0.05, `res ${res}: udział czerwieni z tyłu ${share.toFixed(3)} (oczekiwany ${expected.toFixed(3)}, ${red + blue} px)`);
}
process.exit(failed ? 1 : 0);
