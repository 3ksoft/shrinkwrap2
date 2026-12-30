// Płaszczyzna odcięcia na pełnej ścieżce GUI (rzeźbienie liniami, siatka adaptacyjna, owijanie na 0.1 h, upraszczanie, naprawa),
// odcięcie x < 0. Owijanie stawia na ścianie wierzchołki bliższe jej niż celu (`wrapContact`), przed naprawą `pullToCut` stawia
// na niej wierzchołki widoczne z płaszczyzny do 2 h (poza powierzchnią odwróconą od niej), a `clampCut` na końcu budowy rzuca na
// nią te, które zostały za nią, więc za ścianą (dalej niż 10⁻³ h) nie zostaje żaden. Wypisuje też, ile wierzchołków leży na
// ścianie, do 0.5 h i do 2 h przed nią (w paśmie do 2 h są też wierzchołki zasłonięte i odwrócone od ściany) oraz przecięcia
// i trójkąty odwrócone.
// Lustro (kapelusz, agent_f): połowa odbita względem płaszczyzny i zszyta na szwie daje zamkniętą rozmaitość (χ 2, 2E = 3F) bez
// przepełnienia; naprawa idzie już na całości.
// Cienka część przy res 32 (dociąganie 0, lustro, bez naprawy): płyta 2t × 2 × 2 (t = 0.04, połowa grubości 0.48 h) przecięta
// wzdłuż płaszczyzną x = 0. Zewnętrzny bok połowy jest odwrócony od ściany, więc `pullToCut` go nie kładzie na zaślepce: odbita
// folia to płyta o objętości 8t (mediana z 3 budów do 3 %), χ 2, jeden kawałek. Bez tej reguły połowa leżała płasko na
// ścianie, a lustro zostawiało z niej 8 % objętości w dwóch kawałkach.
// Pistolet ze zgłoszenia (7_atompistol, res 32, ustawienia z GUI, lustro, bez naprawy): przekrój ma przewężenia poniżej kratki,
// w których zaślepka styka się sama ze sobą krawędzią albo wierzchołkiem, i dołki o promieniu rzędu h; `closeSeam` domyka
// jedne i kładzie dno drugich na ścianie, więc w każdej z 3 budów folia jest zamkniętą rozmaitością (2E = 3F, bez krawędzi
// nierozmaitych i błędów sąsiedztwa) w jednym kawałku.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { cube } from "../../engine/test/shapes";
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

const LOW = 32;
const RUNS = 3;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;
sw.setPull(0);
sw.setRepair(0);
{
  const t = 0.04;
  const plate = cube(2, 48);
  sw.loadTarget({ positions: Float32Array.from(plate.verts.flatMap(([x, y, z]) => [x * t, y, z])), indices: Uint32Array.from(plate.tris.flat()) });
  await sw.analyzeTarget();
  const volumes: number[] = [];
  let topology = true;
  let h = 0;
  for (let run = 0; run < RUNS; run++) {
    const stats = await sw.buildFoil(LOW);
    volumes.push(stats.volume);
    h = stats.h;
    topology &&= stats.vertCount - stats.edgeCount + stats.triCount === 2 && stats.components === 1 && 2 * stats.edgeCount === 3 * stats.triCount;
  }
  const volume = median(volumes);
  check(
    topology && Math.abs(volume / (8 * t) - 1) < 0.03,
    `płyta t = ${t} (${(t / h).toFixed(2)} h) przy ${LOW} z lustrem: objętość ${volume.toFixed(4)} / ${(8 * t).toFixed(4)} (${((volume / (8 * t) - 1) * 100).toFixed(2)} %), χ 2 i jeden kawałek: ${topology}`,
  );
}
{
  const name = "slanprops/7_atompistol.ply";
  const file = resolve(import.meta.dir, "../public/models", name);
  sw.loadTarget(parseModel(file, readFileSync(file).buffer as ArrayBuffer));
  // Ustawienia z GUI ze zgłoszenia: smooth 6 % to przy 32 jedna runda, kopanie, tunele i min feature wyłączone, face bias.
  sw.setNarrow(false);
  sw.setMap(true);
  sw.setStrain(true);
  sw.setMembrane(true);
  sw.setCrease(true);
  sw.setHold(false);
  sw.setPullEdge(false);
  sw.setFaceBias(1);
  sw.setAdaptTolerance(0);
  sw.setMinFeature(0);
  sw.setTunnel(0);
  sw.setCarveDepth(0);
  sw.setSmooth(1);
  sw.setVisibilityThreshold(0);
  await sw.analyzeTarget();
  for (let run = 0; run < RUNS; run++) {
    const stats = await sw.buildFoil(LOW);
    const chi = stats.vertCount - stats.edgeCount + stats.triCount;
    check(
      2 * stats.edgeCount === 3 * stats.triCount && stats.nonManifoldEdges === 0 && stats.check.adjacencyErrors === 0 && stats.components === 1 && stats.overflow === 0,
      `${name} przy ${LOW} z lustrem, budowa ${run + 1}: V ${stats.vertCount}, χ ${chi}, kawałki ${stats.components}, błędy sąsiedztwa ${stats.check.adjacencyErrors}, przecięcia ${stats.check.intersections}, odwrócone ${stats.check.flipped}`,
    );
  }
}

sw.device.destroy();
if (failures.length > 0) process.exit(1);
