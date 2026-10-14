// Płaszczyzna odcięcia na pełnej ścieżce GUI (rzeźbienie liniami, siatka adaptacyjna, owijanie na 0.1 h, upraszczanie, naprawa),
// odcięcie x < 0. Owijanie stawia na ścianie wierzchołki bliższe jej niż celu (`wrapContact`), przed naprawą `pullToCut` stawia
// na niej wierzchołki widoczne z płaszczyzny do 2 h, a `clampCut` na końcu budowy rzuca na nią te, które zostały za nią, więc za
// ścianą (dalej niż 10⁻³ h) nie zostaje żaden. Wypisuje też, ile wierzchołków leży na ścianie, do 0.5 h i do 2 h przed nią
// (w paśmie do 2 h są też wierzchołki zasłonięte) oraz przecięcia i trójkąty odwrócone.
// Lustro (kapelusz, agent_f): połowa odbita względem płaszczyzny i zszyta na szwie daje zamkniętą rozmaitość (χ 2, 2E = 3F) bez
// przepełnienia; naprawa idzie już na całości.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const RES = 256;
const sw = await createEngine();
sw.setMud("views");
sw.setAdaptive(true);
sw.setPull(0.1);
sw.setWrap(true);
sw.setSimplify(true);
sw.setRepair(8);
sw.setCut({ axis: 0, sign: -1, at: 0 });

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

for (const name of ["proc/tube.glb", "proc/hat.glb", "planes/7_st_planes15.glb", "slan/7_agent_f.glb"]) {
  const file = resolve(import.meta.dir, "../public/models", name);
  sw.loadTarget(parseModel(file, readFileSync(file).buffer as ArrayBuffer));
  await sw.analyzeTarget();
  const stats = await sw.buildFoil(RES);
  const { positions } = await sw.readFoil();
  // n = −x: odcięte x < ściana, strona zachowana to x > ściana; w h.
  const wall = -sw.cutPlane(RES)!.offset;
  let behind = 0;
  let onWall = 0;
  let near = 0;
  let band = 0;
  for (let i = 0; i < positions.length / 3; i++) {
    const d = (positions[3 * i]! - wall) / stats.h;
    if (d < -1e-3) behind++;
    else if (d < 0.01) onWall++;
    else if (d < 0.5) near++;
    if (d >= 0.01 && d < 2) band++;
  }
  const chi = stats.vertCount - stats.edgeCount + stats.triCount;
  check(
    behind === 0 && stats.nonManifoldEdges === 0,
    `${name}: V ${stats.vertCount}, χ ${chi}, za ścianą ${behind}, na ścianie ${onWall}, do 0.5 h przed nią ${near}, do 2 h ${band}, przecięcia ${stats.check.intersections}, odwrócone ${stats.check.flipped}`,
  );
}

sw.setMirror(true);
for (const name of ["proc/hat.glb", "slan/7_agent_f.glb"]) {
  const file = resolve(import.meta.dir, "../public/models", name);
  sw.loadTarget(parseModel(file, readFileSync(file).buffer as ArrayBuffer));
  await sw.analyzeTarget();
  const stats = await sw.buildFoil(RES);
  const chi = stats.vertCount - stats.edgeCount + stats.triCount;
  check(
    chi === 2 && 2 * stats.edgeCount === 3 * stats.triCount && stats.overflow === 0,
    `${name} z lustrem: V ${stats.vertCount}, E ${stats.edgeCount}, F ${stats.triCount}, χ ${chi}, przecięcia ${stats.check.intersections}, odwrócone ${stats.check.flipped}, igły ${stats.check.needles}`,
  );
}

sw.device.destroy();
if (failures.length > 0) process.exit(1);
