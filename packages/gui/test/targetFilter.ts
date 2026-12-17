// Odczyt map celu z kamer wzdłuż osi (`targetProjected`) i ich odplamianie (`targetViewFilter`) na płycie z kolorami
// wierzchołków o znanym wyniku. Siatka płyty ma wierzchołki co pół teksela mapy, w środkach i na brzegach tekseli,
// więc teksel mapy trzyma dokładnie kolor wierzchołka w swoim środku. Barwę folii czyta wypiekanie (`Renderer.bake`)
// w punktach płyty tuż nad nią: atlas to prostokąt nad płytą, 4 próbki na teksel, co czwarta w środku teksela.
//   A: r = 0.5 + 0.4 sin(2π s / 20) (s w tekselach): barwa ma iść za sinusem między środkami tekseli, nie schodkami.
//   B: szara płyta z pojedynczymi białymi tekselami i parami: plamki znikają.
//   C: szara płyta z dziurami o boku teksela, za nimi czerwona płyta 2.5 h głębiej: dziury znikają.
//   D: biała linia szerokości teksela i ostra granica szarość / niebieski: linia zostaje, granica nie rozmywa się
//      dalej niż do środków sąsiednich tekseli.
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

// Mapy: 1536² na [−1.1, 1.1]² (`TARGET_VIEW_SIZE`, `SHEET_EXTENT`); s, t: współrzędne w tekselach mapy z przodu.
const [SIZE, EXTENT] = [1536, 1.1];
const T = (2 * EXTENT) / SIZE;
const [U0, V0, US, VS] = [640, 756, 256, 24];
const worldX = (s: number) => s * T - EXTENT;
const worldY = (t: number) => EXTENT - t * T;
const RES = 256;
const h = 2 / (RES - 8);
const BEHIND = -2.5 * h;
const PROBE_Z = 0.25 * h;

const GRAY = [0.5, 0.5, 0.5];
const WHITE = [1, 1, 1];
const BLUE = [0.1, 0.2, 0.9];
const sine = (s: number) => [0.5 + 0.4 * Math.sin((2 * Math.PI * s) / 20), 0.5, 0.5];
const regionB = (u: number, v: number) => {
  const [m, n] = [u - (U0 + 68), v - (V0 + 4)];
  if (n % 8 !== 0) return false;
  // Pojedyncze plamki co 16 tekseli, pary (u, u + 1) pomiędzy.
  return m % 16 === 0 || (m - 8) % 16 === 0 || (m - 9) % 16 === 0;
};
const hole = (u: number, v: number) => (u - (U0 + 132)) % 8 === 0 && (v - (V0 + 4)) % 8 === 0;
const LINE = U0 + 200;
const EDGE = U0 + 224;

/** Kolor wierzchołka w (s, t); teksel (u, v) ma środek w (u + 0.5, v + 0.5). */
function color(s: number, t: number): number[] {
  const [u, v] = [Math.floor(s), Math.floor(t)];
  const center = s - u === 0.5 && t - v === 0.5;
  if (s < U0 + 64) return sine(s);
  if (s < U0 + 128) return center && regionB(u, v) ? WHITE : GRAY;
  if (s < U0 + 192) return GRAY;
  if (s >= EDGE) return BLUE;
  return s === LINE + 0.5 ? WHITE : GRAY;
}
const pack = ([r, g, b]: number[]) => ((255 << 24) | (Math.round(b! * 255) << 16) | (Math.round(g! * 255) << 8) | Math.round(r! * 255)) >>> 0;

function plate() {
  const [nx, ny] = [2 * US + 1, 2 * VS + 1];
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let l = 0; l < ny; l++) {
    for (let k = 0; k < nx; k++) {
      const [s, t] = [U0 + k / 2, V0 + l / 2];
      positions.push(worldX(s), worldY(t), 0);
      colors.push(pack(color(s, t)));
    }
  }
  for (let l = 0; l < ny - 1; l++) {
    for (let k = 0; k < nx - 1; k++) {
      // Komórka (k, l) leży w tekselu (U0 + ⌊k/2⌋, V0 + ⌊l/2⌋); dziura to cały teksel.
      const [u, v] = [U0 + (k >> 1), V0 + (l >> 1)];
      if (u >= U0 + 128 && u < U0 + 192 && hole(u, v)) continue;
      const q = l * nx + k;
      indices.push(q, q + 1, q + nx, q + 1, q + nx + 1, q + nx);
    }
  }
  // Czerwona płyta za obszarem C.
  const base = positions.length / 3;
  for (const [s, t] of [[U0 + 126, V0 - 2], [U0 + 194, V0 - 2], [U0 + 194, V0 + VS + 2], [U0 + 126, V0 + VS + 2]]) {
    positions.push(worldX(s!), worldY(t!), BEHIND);
    colors.push(pack([0.9, 0.1, 0.1]));
  }
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  return { positions: new Float32Array(positions), colors: new Uint32Array(colors), indices: new Uint32Array(indices) };
}

const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const frame = sw.device.createTexture({ size: [64, 64], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT });
const mesh = plate();
sw.loadTarget(mesh);
sw.setWrap(false);
sw.setPull(null);
sw.setSimplify(false);
renderer.setAppearance({ colors: mesh.colors });
renderer.view.target = "hidden";
renderer.view.foil = "model";
await sw.buildFoil(RES);
renderer.foilChanged();
renderer.render(frame, new OrbitCamera(), mesh.indices.length / 3);

// Próbki: kolumna i w s = U0 + i / 4, wiersz j w t = V0 + 2 + j / 4.
const [W, H] = [4 * US, 4 * (VS - 4)];
const [s0, s1, t0, t1] = [U0 - 0.125, U0 + US - 0.125, V0 + 2 - 0.125, V0 + VS - 2 - 0.125];
const atlas = {
  positions: new Float32Array([s0, t0, s1, t0, s1, t1, s0, t1].flatMap((v, i) => (i % 2 === 0 ? [worldX(v)] : [worldY(v), PROBE_Z]))),
  uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  width: W,
  height: H,
};
const px = await renderer.bake(atlas);
const probe = (i: number, j: number) => [0, 1, 2].map((c) => px[4 * (j * W + i) + c]! / 255);
const deviation = (sFrom: number, sTo: number, expected: (s: number) => number[]) => {
  let worst = 0;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const s = U0 + i / 4;
      if (s < sFrom || s > sTo) continue;
      const e = expected(s);
      for (const [c, value] of probe(i, j).entries()) worst = Math.max(worst, Math.abs(value - e[c]!));
    }
  }
  return worst;
};

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const TOL = 3 / 255;
const a = deviation(U0 + 4, U0 + 60, sine);
check(a < TOL, `A: sinus między tekselami, największe odchylenie ${(255 * a).toFixed(1)}/255`);
const b = deviation(U0 + 66, U0 + 126, () => GRAY);
check(b < TOL, `B: plamki, największe odchylenie od szarości ${(255 * b).toFixed(1)}/255`);
const c = deviation(U0 + 130, U0 + 190, () => GRAY);
check(c < TOL, `C: dziury, największe odchylenie od szarości ${(255 * c).toFixed(1)}/255`);
const line = deviation(LINE + 0.5, LINE + 0.5, () => WHITE);
check(line < TOL, `D: linia w środku teksela, odchylenie od bieli ${(255 * line).toFixed(1)}/255`);
const beside = Math.max(deviation(U0 + 194, LINE - 0.5, () => GRAY), deviation(LINE + 1.5, EDGE - 0.5, () => GRAY));
check(beside < TOL, `D: szarość obok linii do środka teksela przy granicy, odchylenie ${(255 * beside).toFixed(1)}/255`);
const blue = deviation(EDGE + 0.5, U0 + US - 4, () => BLUE);
check(blue < TOL, `D: niebieski od środka teksela za granicą, odchylenie ${(255 * blue).toFixed(1)}/255`);
process.exit(failed ? 1 : 0);
