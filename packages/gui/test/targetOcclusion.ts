// Niebieska powierzchnia między dwoma czerwonymi płatami. Obie kamery
// osi Z widzą przesłaniacze. Kolor na folii musi pochodzić ze środka.
import { strict as assert } from "node:assert";
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { Renderer } from "../src/renderer";

Object.assign(globalThis, globals);
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });
const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const frame = sw.device.createTexture({ size: [64, 64], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT });
const quad = (z: number) => [-0.3, -0.3, z, 0.3, -0.3, z, 0.3, 0.3, z, -0.3, 0.3, z];
const indices = [0, 1, 2, 0, 2, 3];
const atlas = {
  positions: new Float32Array(quad(0.005)),
  uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
  indices: new Uint32Array(indices), width: 32, height: 32,
};
renderer.view.target = "hidden";
renderer.view.foil = "model";
sw.setPull(null);
sw.setSimplify(false);
for (const obstruction of [true, false]) {
  // Drugi przypadek: środek atlasu wystaje tuż za krawędź niebieskiego płata.
  // Promień od przodu trafia dopiero w odległy czerwony płat.
  const depths = obstruction ? [0, 0.45, -0.6] : [0, -0.6];
  const mesh = {
    positions: new Float32Array(depths.flatMap((z) =>
      quad(z).map((v, i) => !obstruction && z === 0 && i % 3 === 0 ? v - 0.34 : v))),
    indices: new Uint32Array(depths.flatMap((_, k) => indices.map((i) => i + 4 * k))),
  };
  sw.loadTarget(mesh);
  await sw.buildFoil(64);
  renderer.foilChanged();
  for (const vertex of [true, false]) {
    renderer.setAppearance(vertex ? {
      colors: new Uint32Array(depths.flatMap((z) => Array(4).fill(z === 0 ? 0xffff0000 : 0xff0000ff))),
    } : {
      uvs: new Float32Array(depths.flatMap((z) => Array(4).fill([z === 0 ? 0.25 : 0.75, 0.5]).flat())),
      image: { width: 2, height: 1, data: new Uint8Array([0, 0, 255, 255, 255, 0, 0, 255]) },
    });
    renderer.render(frame, new OrbitCamera(), mesh.indices.length / 3);
    const pixels = await renderer.bake(atlas);
    const center = Array.from(pixels.slice(4 * 528, 4 * 529));
    console.log({ obstruction, vertex, center });
    assert.deepEqual(center, [0, 0, 255, 255]);
  }
}
process.exit(0);
