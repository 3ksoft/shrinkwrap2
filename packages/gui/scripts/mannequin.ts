#!/usr/bin/env bun
/**
 * Arkusz referencyjny dla qwena: manekin z elipsoid (styl ragdolla) w A-pose,
 * trzy rzuty obok siebie — przód, tył, lewy bok — po 512×512, razem 1536×512.
 * Kamera daleko z wąskim kątem widzenia, więc rzuty są prawie prostokątne.
 *
 *   nix develop -c bun scripts/mannequin.ts <wyjście.png> <magick>
 */
import { writeFileSync } from "node:fs";
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { normalizeToUnitCube } from "../src/mesh";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const [out, magick] = process.argv.slice(2) as [string, string];
type V3 = [number, number, number];

const positions: number[] = [];
const indices: number[] = [];

/** Elipsoida o półosiach (rx, ry, rz) w lokalnej bazie (u, v, w), środek c. */
function ellipsoid(c: V3, r: V3, u: V3 = [1, 0, 0], v: V3 = [0, 1, 0], w: V3 = [0, 0, 1], rings = 32, segments = 48) {
  const base = positions.length / 3;
  for (let i = 0; i <= rings; i++) {
    const phi = (Math.PI * i) / rings;
    for (let j = 0; j < segments; j++) {
      const theta = (2 * Math.PI * j) / segments;
      const x = r[0] * Math.sin(phi) * Math.cos(theta);
      const y = r[1] * Math.cos(phi);
      const z = r[2] * Math.sin(phi) * Math.sin(theta);
      positions.push(
        c[0] + x * u[0] + y * v[0] + z * w[0],
        c[1] + x * u[1] + y * v[1] + z * w[1],
        c[2] + x * u[2] + y * v[2] + z * w[2],
      );
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = base + i * segments + j;
      const b = base + i * segments + ((j + 1) % segments);
      indices.push(a, a + segments, b, b, a + segments, b + segments);
    }
  }
}

/** Segment kończyny: elipsoida rozciągnięta między punktami a i b. */
function limb(a: V3, b: V3, radius: number) {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = Math.hypot(...d);
  const v: V3 = [d[0] / length, d[1] / length, d[2] / length];
  const helper: V3 = Math.abs(v[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u0: V3 = [v[1] * helper[2] - v[2] * helper[1], v[2] * helper[0] - v[0] * helper[2], v[0] * helper[1] - v[1] * helper[0]];
  const ul = Math.hypot(...u0);
  const u: V3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
  const w: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const c: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  ellipsoid(c, [radius, length / 2 + radius * 0.4, radius], u, v, w);
}

const along = (p: V3, dir: V3, t: number): V3 => [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t];

// Wymiary w metrach, postać około 1.65 m, przodem do +Z, lewa strona to +X.
ellipsoid([0, 1.535, 0.005], [0.092, 0.115, 0.105]); // głowa
ellipsoid([0, 1.52, 0.105], [0.02, 0.032, 0.03]); // nos: odróżnia przód od tyłu
limb([0, 1.38, 0], [0, 1.45, 0], 0.045); // szyja
ellipsoid([0, 1.245, 0], [0.165, 0.165, 0.1]); // klatka
ellipsoid([0, 1.06, 0], [0.13, 0.11, 0.09]); // talia
ellipsoid([0, 0.93, 0], [0.17, 0.11, 0.11]); // miednica
for (const side of [1, -1]) {
  // Ręce w A-pose: 35° poniżej poziomu.
  const shoulder: V3 = [side * 0.19, 1.355, 0];
  const dir: V3 = [side * Math.cos((35 * Math.PI) / 180), -Math.sin((35 * Math.PI) / 180), 0];
  ellipsoid(shoulder, [0.06, 0.055, 0.055]); // bark
  const elbow = along(shoulder, dir, 0.29);
  const wrist = along(elbow, dir, 0.25);
  limb(shoulder, elbow, 0.045);
  limb(elbow, wrist, 0.037);
  limb(wrist, along(wrist, dir, 0.15), 0.03); // dłoń
  // Nogi proste, stopy na szerokość barków.
  const hip: V3 = [side * 0.09, 0.9, 0];
  const ankle: V3 = [side * 0.15, 0.085, 0];
  const knee: V3 = [(hip[0] + ankle[0]) / 2, (hip[1] + ankle[1]) / 2, 0.01];
  limb(hip, knee, 0.075);
  limb(knee, ankle, 0.055);
  ellipsoid([side * 0.15, 0.04, 0.055], [0.045, 0.04, 0.12]); // stopa
}

const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const mesh = { positions: normalizeToUnitCube(new Float32Array(positions)), indices: new Uint32Array(indices) };
sw.loadTarget(mesh);
renderer.setAppearance({});

const SIZE = 512;
const color = sw.device.createTexture({
  size: [SIZE, SIZE],
  format: "rgba8unorm",
  usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
});
const camera = new OrbitCamera();
(camera as { fovY: number }).fovY = (10 * Math.PI) / 180;
const panels: string[] = [];
for (const [name, axis, sign] of [["front", 2, 1], ["back", 2, -1], ["left", 0, 1]] as const) {
  camera.reset();
  camera.lookAlong(axis, sign);
  camera.distance = 1.12 / Math.tan(camera.fovY / 2);
  renderer.render(color, camera, 1, mesh.indices.length / 3);
  const buffer = sw.device.createBuffer({ size: SIZE * SIZE * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = sw.device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: color }, { buffer, bytesPerRow: SIZE * 4 }, [SIZE, SIZE]);
  sw.device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const raw = `${out}.${name}.rgba`;
  writeFileSync(raw, new Uint8Array(buffer.getMappedRange().slice(0)));
  buffer.unmap();
  const png = `${out}.${name}.png`;
  // Tło renderera (ciemne) na jasnoszare, jak w generacjach.
  Bun.spawnSync([magick, "-size", `${SIZE}x${SIZE}`, "-depth", "8", `rgba:${raw}`, "-fuzz", "1%", "-fill", "#e1e0e2", "-opaque", "rgb(15,18,22)", png]);
  panels.push(png);
}
Bun.spawnSync([magick, ...panels, "+append", out]);
for (const name of ["front", "back", "left"]) for (const ext of ["rgba", "png"]) Bun.spawnSync(["rm", "-f", `${out}.${name}.${ext}`]);
console.log(`${out}: manekin ${positions.length / 3} wierzchołków, 3 rzuty ${SIZE}×${SIZE}`);
sw.device.destroy();
