// Płaszczyzna odcięcia osiowa: po zbudowaniu powietrza komórki za nią stają się powietrzem (`cutAir`), granica leży na ścianie
// voxela. Sześcian a = 1 ze skinem s, płaszczyzna w poprzek niego. Folia to zaokrąglony sześcian (Steiner) przycięty płaszczyzną
// i zamknięty przekrojem:
// - przekrój A_cs = a² + 4as + πs², obwód P = 4a + 2πs; część po stronie zachowanej (długość L od płaszczyzny do ściany
//   sześcianu) ma objętość A_cs · L + (V − A_cs · a) / 2 i pole P · L + (A − P · a) / 2, a przekrój dokłada A_cs pola;
//   Surface Nets ścinają krawędź przekroju, więc pola brakuje ułamka h na jednostkę jej długości (ok. 0.6 h przy 64 i 0.55 h
//   przy 128 na każdej osi), a objętość do 0.5 %,
// - χ 2, rozmaitość, ta sama objętość przy floodzie i przy rzeźbieniu liniami, także w siatce adaptacyjnej. Ta bez pomiaru
//   widoczności scala daleko od celu wszystko do najwyższego poziomu, więc pole i objętość sprawdza tylko siatka jednolita.
// Rura z otworem wzdłuż Z przecięta przy z = −0.1: zostaje odcinek rury z otworem na wylot (χ 0), flood i linie liczone na
// całym modelu dają ten sam otwór.
// Lustro (`cutPasses`, `mirrorPasses`): połowa sześcianu dociągnięta do płaszczyzny i odbita względem niej to zaokrąglony
// prostopadłościan a × a × 2L (Steiner: V = abc + 2s(ab + bc + ca) + πs²(a + b + c) + 4πs³/3, A = 2(ab + bc + ca) +
// 2πs(a + b + c) + 4πs²), χ 2, rozmaitość, bez zaślepki.
// Pokrywka (`cutLid`): sześcian bez dolnej ściany przecięty przy y = −0.3. Z pokrywką flood nie wchodzi od spodu, wnętrze
// zostaje błotkiem i folia jest ta sama co pełnego sześcianu przeciętego tą płaszczyzną (wzór wyżej), χ 2; bez pokrywki
// wnętrze jest powietrzem, folia jest skorupą i objętości zostaje mniej niż połowa. Na pełnym sześcianie pokrywka nic nie
// zmienia (objętość do 0.001 %: kolejność trójkątów z liczników atomowych zmienia ostatnie bity sumy).
import { buildMud, buildSurface, cube, cutPasses, median, mirrorPasses, p, polyhedronOffset, r, run, SAMPLES, tube, type Mesh, type Timing, type Vec3 } from "./common";

const A = 1;
const SKIN = 0.02;
const box = cube(A, 48);
const offset = polyhedronOffset(box, SKIN);

interface Cut {
  name: string;
  axis: number;
  sign: 1 | -1;
  /** Położenie płaszczyzny przed przyciągnięciem do ściany voxela. */
  at: number;
}
const cuts: Cut[] = [
  { name: "y < 0.1", axis: 1, sign: -1, at: 0.1 },
  { name: "x > −0.2", axis: 0, sign: 1, at: -0.2 },
  { name: "z < 0.3", axis: 2, sign: -1, at: 0.3 },
];

async function foil(res: number, cut: Cut, mud: "flood" | "views", levels: number, mesh: Mesh = box, mirror = false, lid = false, tunnel = 0) {
  const timing: Timing = new Map();
  // Kratka jak w `buildMud`, podana jawnie, żeby płaszczyznę postawić na ścianie voxela.
  const h = (A + 2 * SKIN) / (res - 8);
  const origin = -A / 2 - SKIN - 4 * h;
  const plane = origin + Math.round((cut.at - origin) / h) * h;
  const normal: Vec3 = [0, 0, 0];
  normal[cut.axis] = cut.sign;
  await buildMud(timing, mesh, res, SKIN, { mud, grid: { h, origin }, cut: { normal, offset: cut.sign * plane, lid }, tunnel });
  await buildSurface(timing, res, levels);
  if (mirror) await run(timing, [...cutPasses(res), ...mirrorPasses()]);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
  ]);
  const c = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const s = (await r.meshStats.readback({ dropIfBusy: false })) as { area: number; volume: number; nonManifoldEdges: number; openQuads: number };
  const keep = A / 2 + cut.sign * plane;
  const cs = A * A + 4 * A * SKIN + Math.PI * SKIN * SKIN;
  const perimeter = 4 * A + 2 * Math.PI * SKIN;
  const expect = {
    volume: cs * keep + (offset.volume - cs * A) / 2,
    area: perimeter * keep + (offset.area - perimeter * A) / 2 + cs,
  };
  // Lustro: prostopadłościan a × a × 2L zaokrąglony skinem.
  const [x, y, z] = [A, A, 2 * keep];
  const mirrored = {
    volume: x * y * z + 2 * SKIN * (x * y + y * z + z * x) + Math.PI * SKIN ** 2 * (x + y + z) + (4 / 3) * Math.PI * SKIN ** 3,
    area: 2 * (x * y + y * z + z * x) + 2 * Math.PI * SKIN * (x + y + z) + 4 * Math.PI * SKIN ** 2,
  };
  return {
    area: s.area,
    volume: s.volume,
    expect,
    mirrored,
    h,
    perimeter,
    chi: c.vertCount - c.edgeCount + c.triCount,
    manifold: s.nonManifoldEdges === 0 && s.openQuads === 0 && 2 * c.edgeCount === 3 * c.triCount,
  };
}

type Foil = Awaited<ReturnType<typeof foil>>;
let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
const pct = (x: number, e: number) => (100 * (x - e)) / e;
for (const res of [64, 128]) {
  for (const cut of cuts) {
    for (const levels of [0, 3]) {
      const runs = { flood: [] as Foil[], views: [] as Foil[] };
      for (let i = 0; i < SAMPLES; i++) {
        runs.flood.push(await foil(res, cut, "flood", levels));
        runs.views.push(await foil(res, cut, "views", levels));
      }
      const first = runs.flood[0]!;
      const e = first.expect;
      const area = median(runs.flood.map((x) => x.area));
      const volume = median(runs.flood.map((x) => x.volume));
      const viewsVolume = median(runs.views.map((x) => x.volume));
      const topology = [...runs.flood, ...runs.views].every((x) => x.chi === 2 && x.manifold);
      // Brak pola na jednostkę długości krawędzi przekroju, w h.
      const chamfer = (e.area - area) / (first.h * first.perimeter);
      const ev = pct(volume, e.volume);
      const ew = pct(viewsVolume, volume);
      const analytic = levels > 0 || (chamfer >= 0 && chamfer <= 0.75 && Math.abs(ev) <= 0.5);
      check(
        topology && analytic && Math.abs(ew) <= 0.2,
        `res ${res} ${cut.name.padEnd(8)} poziomy ${levels}: pole ${area.toFixed(4)} / ${e.area.toFixed(4)} (brak ${chamfer.toFixed(2)} h na długość krawędzi), ` +
          `objętość ${volume.toFixed(4)} / ${e.volume.toFixed(4)} (${ev.toFixed(3)} %), z rzutów ${viewsVolume.toFixed(4)} (${ew.toFixed(3)} %), χ ${first.chi}`,
      );
    }
  }
}
const pipe = tube(0.5, 0.25, 0.8);
const back: Cut = { name: "z < −0.1", axis: 2, sign: -1, at: -0.1 };
for (const res of [64, 128]) {
  const flood: Foil[] = [];
  const views: Foil[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    flood.push(await foil(res, back, "flood", 0, pipe));
    views.push(await foil(res, back, "views", 0, pipe));
  }
  const vf = median(flood.map((x) => x.volume));
  const vv = median(views.map((x) => x.volume));
  const topology = [...flood, ...views].every((x) => x.chi === 0 && x.manifold);
  check(
    topology && Math.abs(pct(vv, vf)) <= 0.5,
    `res ${res} rura ${back.name}: objętość flood ${vf.toFixed(4)}, z rzutów ${vv.toFixed(4)} (${pct(vv, vf).toFixed(3)} %), χ ${flood[0]!.chi} / ${views[0]!.chi}`,
  );
}
for (const res of [64, 128]) {
  for (const cut of cuts) {
    const runs: Foil[] = [];
    for (let i = 0; i < SAMPLES; i++) runs.push(await foil(res, cut, "flood", 0, box, true));
    const first = runs[0]!;
    const e = first.mirrored;
    const area = median(runs.map((x) => x.area));
    const volume = median(runs.map((x) => x.volume));
    const topology = runs.every((x) => x.chi === 2 && x.manifold);
    const ea = pct(area, e.area);
    const ev = pct(volume, e.volume);
    check(
      topology && Math.abs(ea) <= 1 && Math.abs(ev) <= 0.5,
      `res ${res} lustro ${cut.name.padEnd(8)}: pole ${area.toFixed(4)} / ${e.area.toFixed(4)} (${ea.toFixed(3)} %), objętość ${volume.toFixed(4)} / ${e.volume.toFixed(4)} (${ev.toFixed(3)} %), χ ${first.chi}`,
    );
  }
}
// Sześcian bez dolnej ściany (trójkąty z trzema wierzchołkami na y = −a/2).
const openBox: Mesh = { verts: box.verts, tris: box.tris.filter((t) => !t.every((v) => box.verts[v]![1] === -A / 2)) };
const base: Cut = { name: "y < −0.3", axis: 1, sign: -1, at: -0.3 };
for (const res of [64, 128]) {
  const lidded: Foil[] = [];
  const open: Foil[] = [];
  const solid: Foil[] = [];
  const solidLid: Foil[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    lidded.push(await foil(res, base, "flood", 0, openBox, false, true));
    open.push(await foil(res, base, "flood", 0, openBox));
    solid.push(await foil(res, base, "flood", 0, box));
    solidLid.push(await foil(res, base, "flood", 0, box, false, true));
  }
  const first = lidded[0]!;
  const e = first.expect;
  const area = median(lidded.map((x) => x.area));
  const volume = median(lidded.map((x) => x.volume));
  const openVolume = median(open.map((x) => x.volume));
  const solidVolume = median(solid.map((x) => x.volume));
  const solidLidVolume = median(solidLid.map((x) => x.volume));
  const chamfer = (e.area - area) / (first.h * first.perimeter);
  const ev = pct(volume, e.volume);
  const topology = lidded.every((x) => x.chi === 2 && x.manifold);
  check(
    topology && chamfer >= 0 && chamfer <= 0.75 && Math.abs(ev) <= 0.5 && openVolume < 0.5 * e.volume && Math.abs(pct(solidLidVolume, solidVolume)) <= 0.001,
    `res ${res} pokrywka ${base.name}: pole ${area.toFixed(4)} / ${e.area.toFixed(4)} (brak ${chamfer.toFixed(2)} h na długość krawędzi), ` +
      `objętość ${volume.toFixed(4)} / ${e.volume.toFixed(4)} (${ev.toFixed(3)} %), bez pokrywki ${openVolume.toFixed(4)}, ` +
      `pełny sześcian ${solidVolume.toFixed(4)} / z pokrywką ${solidLidVolume.toFixed(4)}, χ ${lidded.map((x) => `${x.chi}${x.manifold ? "" : "!"}`).join(" ")}`,
  );
}
// Ta sama kostka z otworem 0.083 × 0.083 w ścianie +x: flood wchodzi nim do wnętrza mimo pokrywki. Zamykanie tuneli (K 4 przy
// 64, 8 przy 128) zatyka otwór, a rdzeń nie wchodzi do wnętrza od strony płaszczyzny, więc folia wraca do pełnego sześcianu.
const hole = 2 / 48;
const holed: Mesh = {
  verts: openBox.verts,
  tris: openBox.tris.filter((t) => !t.every((v) => {
    const [x, y, z] = box.verts[v]!;
    return x === A / 2 && Math.abs(y) <= hole + 1e-9 && Math.abs(z) <= hole + 1e-9;
  })),
};
for (const [res, tunnel] of [[64, 4], [128, 8]] as const) {
  const shut: Foil[] = [];
  const open: Foil[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    shut.push(await foil(res, base, "flood", 0, holed, false, true, tunnel));
    open.push(await foil(res, base, "flood", 0, holed, false, true));
  }
  const e = shut[0]!.expect;
  const volume = median(shut.map((x) => x.volume));
  const openVolume = median(open.map((x) => x.volume));
  const ev = pct(volume, e.volume);
  check(
    shut.every((x) => x.chi === 2 && x.manifold) && Math.abs(ev) <= 0.5 && openVolume < 0.5 * e.volume,
    `res ${res} pokrywka z otworem w ścianie, tunele K ${tunnel}: objętość ${volume.toFixed(4)} / ${e.volume.toFixed(4)} (${ev.toFixed(3)} %), bez zamykania ${openVolume.toFixed(4)}, χ ${shut[0]!.chi}`,
  );
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
