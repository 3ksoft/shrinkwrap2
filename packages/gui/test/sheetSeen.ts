// Widoczność i zwrócenie rzutu z mapy głębi celu z kamery rzutu (`sheetSeen`). Pokrycie czytamy z trybu folii `depth`:
// piksel, który rzut pokrywa (krycie · pokrycie ≥ 0.5), ma kolor zgodnej głębi (zielony, arkusz bez głębi),
// a niepokryty szary. W trybie sheet dopasowanie barw przenosi teksturę celu na barwy rzutu, więc tam ich nie odróżnić.
// 1. Zwrócenie: sfera R z przodu. Na sferze cos zwrócenia w punkcie obrazu o promieniu r to √(1 − (r/R)²), więc
//    rampa pokrycia (SHEET_COVER_LO…HI) przechodzi przez połowę w r/R = √(1 − c²), c = (LO + HI)/2. Pomiar: promień,
//    na którym udział pokrytych pikseli renderu z przodu w pierścieniach spada do połowy, przeliczony na promień w
//    płaszczyźnie obrazu przez punkt folii (sfera R + s) na tym samym promieniu.
// 2. Zasłanianie: mała sfera przed dużą. Punkty dużej sfery w kole za małą (w obrazie zasłonięte) nie biorą rzutu,
//    punkty poza nim biorą; patrzymy z boku (yaw 0.6), skąd te punkty widać.
// 3. Granica Z: to samo z głębią obrazu, która mówi, którą powierzchnię obraz pokazuje (opis przy przypadku).
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { Renderer, SHEET_COVER_HI, SHEET_COVER_LO } from "../src/renderer";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

type Vec3 = [number, number, number];

function sphere(center: Vec3, radius: number, segments: number, rings: number, base = 0) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= rings; j++) {
    const theta = (Math.PI * j) / rings;
    for (let i = 0; i <= segments; i++) {
      const phi = (2 * Math.PI * i) / segments;
      positions.push(center[0] + radius * Math.sin(theta) * Math.sin(phi), center[1] + radius * Math.cos(theta), center[2] + radius * Math.sin(theta) * Math.cos(phi));
      uvs.push(i / segments, j / rings);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const q = base + j * (segments + 1) + i;
      const n = q + segments + 1;
      indices.push(q, n, q + 1, q + 1, n, n + 1);
    }
  }
  return { positions, uvs, indices };
}
function mesh(...parts: { positions: number[]; uvs: number[]; indices: number[] }[]) {
  return { positions: new Float32Array(parts.flatMap((p) => p.positions)), uvs: new Float32Array(parts.flatMap((p) => p.uvs)), indices: new Uint32Array(parts.flatMap((p) => p.indices)) };
}

const solid = (w: number, h: number, rgb: Vec3, inside: (x: number, y: number) => boolean) => {
  const data = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) data.set([...rgb.map((c) => Math.round(255 * c)), 255], 4 * (y * w + x));
  return { width: w, height: h, data };
};

const SIZE = 512;
const SCALE = 200;
const RENDER = 512;
const RES = 128;
const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const color = sw.device.createTexture({ size: [RENDER, RENDER], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
renderer.view.active = "foil";
renderer.view.target = "hidden";
renderer.view.foil = "depth";
const view = { right: [1, 0, 0] as Vec3, scale: SCALE, forward: [0, 0, -1] as Vec3, enabled: 1, pixel: [SIZE / 2, SIZE / 2] as [number, number], plane: [0, 0] as [number, number], up: [0, 1, 0] as Vec3, depth: 0, distance: 0 };

async function load(target: ReturnType<typeof mesh>, silhouette: number) {
  sw.loadTarget(target);
  renderer.setAppearance({ uvs: target.uvs, image: solid(4, 4, [0.5, 0.5, 0.5], () => true) });
  const foil = await sw.buildFoil(RES);
  renderer.foilChanged();
  renderer.setSheet({ image: solid(SIZE, SIZE, [0, 1, 0], (x, y) => Math.hypot(x + 0.5 - SIZE / 2, y + 0.5 - SIZE / 2) < silhouette * SCALE), views: [view] });
  return Math.max(foil.skin, 0.6 * foil.h);
}

async function shot(camera: OrbitCamera, triCount: number) {
  renderer.render(color, camera, triCount);
  const buffer = sw.device.createBuffer({ size: RENDER * RENDER * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = sw.device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: color }, { buffer, bytesPerRow: RENDER * 4 }, [RENDER, RENDER]);
  sw.device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(buffer.getMappedRange().slice(0));
  buffer.unmap();
  if (process.env.SHOT) Bun.spawnSync([process.env.MAGICK ?? "magick", "-size", `${RENDER}x${RENDER}`, "-depth", "8", "rgba:-", `${process.env.SHOT}/seen_${camera.yaw}.png`], { stdin: px });
  return px;
}
const pixel = (px: Uint8Array, x: number, y: number) => [px[4 * (y * RENDER + x)]!, px[4 * (y * RENDER + x) + 1]!, px[4 * (y * RENDER + x) + 2]!] as const;
/** Pokryty: zgodna głębia (zielony). Niepokryty: szary. */
const isCovered = (px: Uint8Array, x: number, y: number) => { const [r, g, b] = pixel(px, x, y); return g > r + 50 && g > b + 20; };
const isBare = (px: Uint8Array, x: number, y: number) => { const [r, g, b] = pixel(px, x, y); return r > 30 && Math.abs(b - r) < 30 && Math.abs(g - r) < 30; };
/** Piksel renderu punktu świata. */
function project(camera: OrbitCamera, p: Vec3): [number, number] {
  const m = camera.viewProj(1);
  const c = [0, 1, 2, 3].map((r) => m[0]![r]! * p[0] + m[1]![r]! * p[1] + m[2]![r]! * p[2] + m[3]![r]!);
  return [Math.floor(((c[0]! / c[3]! + 1) / 2) * RENDER), Math.floor(((1 - c[1]! / c[3]!) / 2) * RENDER)];
}

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};

{
  const R = 0.6;
  const target = mesh(sphere([0, 0, 0], R, 256, 128));
  const s = await load(target, R + 0.05);
  const camera = new OrbitCamera();
  [camera.yaw, camera.pitch, camera.distance] = [0, 0, 3.2];
  const px = await shot(camera, target.indices.length / 3);
  // Udział pokrytych w pierścieniach co pół piksela ekranu, od środka.
  const rings = new Map<number, [number, number]>();
  for (let y = 0; y < RENDER; y++) {
    for (let x = 0; x < RENDER; x++) {
      if (!isCovered(px, x, y) && !isBare(px, x, y)) continue;
      const k = Math.floor(2 * Math.hypot(x + 0.5 - RENDER / 2, y + 0.5 - RENDER / 2));
      const v = rings.get(k) ?? [0, 0];
      v[0]++;
      if (isCovered(px, x, y)) v[1]++;
      rings.set(k, v);
    }
  }
  let edge = 0;
  for (let k = 0; k < 2 * RENDER; k++) {
    const v = rings.get(k);
    if (v && v[1] / v[0] >= 0.5) edge = (k + 0.5) / 2;
  }
  // Promień ekranu → promień w płaszczyźnie obrazu przez punkt folii na sferze R + s: ρ = r / ((d − z) · tan(fov/2)) · RENDER/2.
  const t = Math.tan(camera.fovY / 2);
  let r = R;
  for (let i = 0; i < 30; i++) r = (edge / (RENDER / 2)) * (camera.distance - Math.sqrt(Math.max((R + s) ** 2 - r * r, 0))) * t;
  const c = (SHEET_COVER_LO + SHEET_COVER_HI) / 2;
  const expected = Math.sqrt(1 - c * c);
  check(Math.abs(r / R - expected) < 0.02, `zwrócenie na sferze: brzeg rzutu r/R = ${(r / R).toFixed(4)} (oczekiwany ${expected.toFixed(4)}, cos ${c})`);

  // Zielony profil +X na szarej sferze. Przejście w Y od -0.15 do 0.15.
  renderer.setSheet({
    image: solid(SIZE, SIZE, [0, 1, 0], () => true),
    views: [{ ...view, right: [0, 0, -1], forward: [-1, 0, 0], fadeY: [-0.15, 0.15] }],
  });
  camera.lookAlong(0, 1);
  renderer.view.foil = "sheet";
  renderer.view.wire = false;
  const profile = await shot(camera, target.indices.length / 3);
  const green = (pixels: Uint8Array, y: number) => {
    const [red, g] = pixel(pixels, ...project(camera, [Math.sqrt((R + s) ** 2 - y ** 2), y, 0]));
    return g - red;
  };
  check(green(profile, 0.25) > 160 && green(profile, -0.25) < 5, "profil tylko nad szyją");
  check(green(profile, 0) > 40 && green(profile, 0) < green(profile, 0.25) - 30, "płynna waga na szyi");
  renderer.setHeadProfiles(false);
  check(green(await shot(camera, target.indices.length / 3), 0.25) < 5, "wyłączenie profilu bez przebudowy");
  renderer.setHeadProfiles(true);
  // Środek przejścia przesunięty do −0.45 (przejście −0.6 … −0.3): y = −0.25 w pełni z profilu; do 0.45: y = 0.25 bez profilu.
  renderer.setProfileFrom(-0.45);
  check(green(await shot(camera, target.indices.length / 3), -0.25) > 160, "profil przesunięty w dół");
  renderer.setProfileFrom(0.45);
  check(green(await shot(camera, target.indices.length / 3), 0.25) < 5, "profil przesunięty w górę");
  renderer.setProfileFrom(null);
  // Inny obraz tego samego arkusza (`original` w GUI): rejestracja i profil zostają, zmienia się tylko barwa rzutu.
  renderer.setSheetImage(solid(SIZE, SIZE, [1, 0, 0], () => true));
  check(green(await shot(camera, target.indices.length / 3), 0.25) < -160, "podmiana obrazu arkusza");
  renderer.setSheetImage(solid(SIZE, SIZE, [0, 1, 0], () => true));
  check(green(await shot(camera, target.indices.length / 3), 0.25) > 160, "powrót do pierwszego obrazu");
  // Sfera przy 35° od +Z ma cos ≈ 0.82 z przodu i 0.57 z boku. Oba rzuty kryją.
  const pair = solid(2 * SIZE, SIZE, [1, 0, 0], () => true);
  for (let y = 0; y < SIZE; y++) for (let x = SIZE; x < 2 * SIZE; x++) {
    pair.data.set([0, 255, 0, 255], 4 * (y * 2 * SIZE + x));
  }
  renderer.setSheet({ image: pair, views: [view, { ...view, right: [0, 0, -1], forward: [-1, 0, 0], pixel: [1.5 * SIZE, SIZE / 2] }] });
  renderer.unlitSheet = true;
  camera.yaw = Math.PI / 4;
  const at = (pixels: Uint8Array, angle: number) => pixel(pixels, ...project(camera, [
    (R + s) * Math.sin(angle), 0, (R + s) * Math.cos(angle),
  ]));
  const mixed = await shot(camera, target.indices.length / 3);
  renderer.frontPriority = 1;
  const priority = await shot(camera, target.indices.length / 3);
  for (const degrees of [33, 35, 37]) {
    const angle = degrees * Math.PI / 180;
    check(at(mixed, angle)[1] > 45 && at(priority, angle)[0] > 245 && at(priority, angle)[1] < 10, `priorytet przodu przy ${degrees}°`);
  }
  check(at(priority, 1.4)[1] > 230, "przy ślizgowym przodzie zostaje profil");
  renderer.frontPriority = 0;
  renderer.unlitSheet = false;
  renderer.view.foil = "depth";
  renderer.view.wire = true;
}

{
  const [R, r, front] = [0.5, 0.15, 0.75];
  const target = mesh(sphere([0, 0, 0], R, 256, 128), sphere([0, 0, front], r, 64, 32, 257 * 129));
  const s = await load(target, R + 0.05);
  const camera = new OrbitCamera();
  [camera.yaw, camera.pitch, camera.distance] = [0.6, 0, 2.5];
  const px = await shot(camera, target.indices.length / 3);
  // Punkty folii dużej sfery po stronie +x (z yaw 0.6 mała sfera ich nie zasłania): za małą w obrazie i poza nią.
  const at = (x: number, y: number): Vec3 => [x, y, Math.sqrt((R + s) ** 2 - x * x - y * y)];
  const hidden = [0.02, 0.05, 0.08].flatMap((x) => [-0.05, 0, 0.05].map((y) => at(x, y)));
  const visible = [0.22, 0.26, 0.3].flatMap((x) => [-0.05, 0, 0.05].map((y) => at(x, y)));
  const count = (points: Vec3[], test: (x: number, y: number) => boolean) => points.filter((p) => test(...project(camera, p))).length;
  const [bare, covered] = [count(hidden, (x, y) => isBare(px, x, y)), count(visible, (x, y) => isCovered(px, x, y))];
  check(bare === hidden.length && covered === visible.length, `zasłanianie: za małą sferą bez rzutu ${bare}/${hidden.length}, poza nią z rzutem ${covered}/${visible.length}`);
}
{
  // Granica Z: mała sfera tylko w modelu (jak rondo modelu niższe niż na obrazie), mniejsza od kafla głębi obrazu
  // (32 px). Głębia obrazu to duża sfera, v = 0.5 + z / 2: punkty dużej sfery za małą biorą rzut (zgodne, zielone), a
  // sama mała sfera nie (obraz dalej, niebieska). Kontrola: głębia obrazu z małą sferą, punkty za nią bez rzutu.
  const [R, r, front] = [0.5, 0.06, 0.75];
  const target = mesh(sphere([0, 0, 0], R, 256, 128), sphere([0, 0, front], r, 48, 24, 257 * 129));
  const s = await load(target, R + 0.05);
  const camera = new OrbitCamera();
  [camera.yaw, camera.pitch, camera.distance] = [0.6, 0, 2.5];
  const depth = (withSmall: boolean) => {
    const data = new Float32Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const [u, v] = [(x + 0.5 - SIZE / 2) / SCALE, (SIZE / 2 - y - 0.5) / SCALE];
        const big = R * R - u * u - v * v;
        const small = r * r - u * u - v * v;
        const z = withSmall && small > 0 ? front + Math.sqrt(small) : big > 0 ? Math.sqrt(big) : 0;
        data[y * SIZE + x] = 0.5 + z / 2;
      }
    }
    return { width: SIZE, height: SIZE, data };
  };
  const behind = [0, 0.015, 0.03].flatMap((x) => [-0.015, 0, 0.015].map((y): Vec3 => [x, y, Math.sqrt((R + s) ** 2 - x * x - y * y)]));
  const small = [0, 0.02].flatMap((x) => [-0.02, 0, 0.02].map((y): Vec3 => [x, y, front + Math.sqrt((r + s) ** 2 - x * x - y * y)]));
  const isFar = (px: Uint8Array, x: number, y: number) => { const [cr, cg, cb] = pixel(px, x, y); return cb > cr + 50 && cb > cg + 20; };
  const count = (px: Uint8Array, points: Vec3[], test: (px: Uint8Array, x: number, y: number) => boolean) => points.filter((p) => test(px, ...project(camera, p))).length;
  const image = solid(SIZE, SIZE, [0, 1, 0], (x, y) => Math.hypot(x + 0.5 - SIZE / 2, y + 0.5 - SIZE / 2) < (R + 0.05) * SCALE);
  renderer.setSheet({ image, views: [{ ...view, depth: 1 }], depth: depth(false) });
  let px = await shot(camera, target.indices.length / 3);
  const [through, far] = [count(px, behind, isCovered), count(px, small, isFar)];
  check(through === behind.length && far === small.length, `granica Z, obraz bez małej sfery: za nią z rzutem ${through}/${behind.length}, sama mała sfera obraz dalej ${far}/${small.length}`);
  renderer.setSheet({ image, views: [{ ...view, depth: 1 }], depth: depth(true) });
  px = await shot(camera, target.indices.length / 3);
  const [bare, seen] = [count(px, behind, isBare), count(px, small, isCovered)];
  check(bare === behind.length && seen === small.length, `granica Z, obraz z małą sferą: za nią bez rzutu ${bare}/${behind.length}, mała sfera z rzutem ${seen}/${small.length}`);
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
