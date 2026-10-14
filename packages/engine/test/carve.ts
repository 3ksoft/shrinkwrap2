// Błotko rzeźbione liniami na wylot (`carveView`) zamiast floodu: powietrze to tylko komórki na liniach z rodzin
// CARVE_LINES, które przechodzą przez kratkę od brzegu do brzegu przez komórki z d > s, bez płytkiego kopania i
// wygładzania (tu sama reguła linii). Wyrzeźbiona komórka jest połączona z brzegiem wolną linią, więc flood też by ją
// osiągnął: objętość folii nigdy nie spada. Wynik znany z góry:
// - kształty wypukłe (sfera, sześcian): prawie to samo co flood (objętość do 0.2 % większa: przy kuli zostają komórki, przez
//   które żadna z CARVE_LINES linii nie przechodzi obok kuli),
// - rura z otworem wzdłuż rodziny linii (Z albo przekątnej sześcianu (1, 1, 1)): otwór na wylot, χ = 0,
// - dwie sfery ze szczeliną 2s + 0.08 wzdłuż X albo po przekątnej (1, 1, 1): szczelinę widać (z przodu;
//   po przekątnej rodziną (−1, 1, −1), 70.5° od osi, linie mijają środki o 0.36·sin 70.5° = 0.339 > r + s),
//   więc sfery zostają osobno, χ = 4,
// - długa wąska rura (otwór r 0.15, długość 2) obrócona o 45° wokół Y: leży wzdłuż przekątnej ściany (1, 0, 1), więc
//   otwór jest na wylot, χ = 0,
// - ta sama rura wzdłuż (1, 0, 2) (26.6° od Z, 18.4° od (1, 0, 1)): żadna linia nie przechodzi przez otwór bez dotknięcia
//   ścianki, więc otwór się zapycha: objętość rośnie co najmniej o π(r − s)²·1.26 = 0.067 (cały otwór to 0.106, przy
//   wylotach linie mijające krawędź mogą zostawić trochę powietrza), χ tu nie jest ustalone,
// - rura z wąskim otworem wzdłuż Z (wolna szerokość 2(r − s) = 0.013, przy h = 1.04 / (res − 8) od 0.7 komórki przy
//   res 64 do 1.5 przy res 128): promień rzeźbienia idzie tylko przez komórki wolne z sąsiadami (`wide`), więc kanał
//   węższy niż 2 komórki się zapycha, χ = 2; flood go zostawia (χ = 0),
// - rura z otworem średnim (wolna szerokość 0.074, od 4 komórek przy res 64): otwór zostaje na wylot, χ = 0.
import { buildMud, buildSurface, median, p, r, run, SAMPLES, shapes, tube, twoSpheres, type Mesh, type Timing, type Vec3 } from "./common";

interface Surface {
  vertCount: number;
  edgeCount: number;
  triCount: number;
  nonManifoldEdges: number;
  openQuads: number;
  overflow: number;
  area: number;
  volume: number;
  repairs: number;
}

async function surface(mesh: Mesh, res: number, skin: number, mud: "flood" | "views"): Promise<Surface> {
  const timing: Timing = new Map();
  const { repairs } = await buildMud(timing, mesh, res, skin, { mud, carveDepth: 0, smooth: 0 });
  await buildSurface(timing, res);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
  ]);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const stats = (await r.meshStats.readback({ dropIfBusy: false })) as Omit<Surface, keyof typeof counts | "repairs">;
  return { ...counts, ...stats, repairs };
}

/** Obrót, który przenosi oś Z na kierunek `axis`. */
function alongAxis(mesh: Mesh, axis: Vec3): Mesh {
  const l = Math.hypot(...axis);
  const w: Vec3 = [axis[0] / l, axis[1] / l, axis[2] / l];
  const a: Vec3 = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const c = (u: Vec3, v: Vec3): Vec3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const e1raw = c(a, w);
  const e1l = Math.hypot(...e1raw);
  const e1: Vec3 = [e1raw[0] / e1l, e1raw[1] / e1l, e1raw[2] / e1l];
  const e2 = c(w, e1);
  return { verts: mesh.verts.map(([x, y, z]) => [0, 1, 2].map((k) => x * e1[k]! + y * e2[k]! + z * w[k]!) as Vec3), tris: mesh.tris };
}

const SKIN = 0.02;
const GAP = 2 * SKIN + 0.08;
const bore = tube(0.5, 0.25, 0.8);
const HIDDEN_FILL = Math.PI * (0.15 - SKIN) ** 2 * 1.26;
const cases: { name: string; mesh: Mesh; chi?: number; same?: boolean; extra?: number }[] = [
  { name: "sphere", mesh: shapes.sphere.mesh(), chi: 2, same: true },
  { name: "cube", mesh: shapes.cube.mesh(), chi: 2, same: true },
  { name: "tube along Z", mesh: bore, chi: 0 },
  { name: "tube along 111", mesh: alongAxis(bore, [1, 1, 1]), chi: 0 },
  { name: "2sph gap X", mesh: twoSpheres(0.3, GAP, [1, 0, 0]), chi: 4 },
  { name: "2sph gap 111", mesh: twoSpheres(0.3, GAP, [1, 1, 1]), chi: 4 },
  { name: "long tube 45°", mesh: alongAxis(tube(0.4, 0.15, 2), [1, 0, 1]), chi: 0 },
  { name: "long tube 27°", mesh: alongAxis(tube(0.4, 0.15, 2), [1, 0, 2]), extra: HIDDEN_FILL },
  { name: "narrow bore Z", mesh: tube(0.5, SKIN + 0.0065, 0.8), chi: 2 },
  { name: "medium bore Z", mesh: tube(0.5, SKIN + 0.037, 0.8), chi: 0 },
];

let failures = 0;
console.log(`case             res  mud        V       F  χ  want nm open ovf  rep     area   volume  Δvol% vs flood (long tube: ΔV ≥ ${HIDDEN_FILL.toFixed(3)})`);
for (const { name, mesh, chi: want, same: identical, extra } of cases) {
  for (const res of [64, 96, 128]) {
    const flood = await surface(mesh, res, SKIN, "flood");
    const samples: Surface[] = [];
    for (let i = 0; i < SAMPLES; i++) samples.push(await surface(mesh, res, SKIN, "views"));
    for (const [mud, s, all] of [["flood", flood, [flood]], ["views", samples[0]!, samples]] as const) {
      const same = all.every((x) => x.vertCount === s.vertCount && x.edgeCount === s.edgeCount && x.triCount === s.triCount);
      const chi = s.vertCount - s.edgeCount + s.triCount;
      const closed = 2 * s.edgeCount === 3 * s.triCount && s.nonManifoldEdges === 0 && s.openQuads === 0 && s.overflow === 0;
      const volume = median(all.map((x) => x.volume));
      const dv = (100 * (volume - flood.volume)) / flood.volume;
      const expected =
        mud === "flood" ||
        ((want === undefined || chi === want) &&
          volume >= flood.volume - 1e-6 &&
          (!identical || dv <= 0.2) &&
          (extra === undefined || volume - flood.volume >= extra));
      const ok = same && closed && expected;
      if (!ok) failures++;
      console.log(
        `${name.padEnd(15)} ${String(res).padStart(4)}  ${mud.padEnd(6)} ${String(s.vertCount).padStart(6)} ${String(s.triCount).padStart(7)} ` +
          `${String(chi).padStart(2)} ${mud === "views" && want !== undefined ? String(want).padStart(5) : "    –"} ${String(s.nonManifoldEdges).padStart(2)} ${String(s.openQuads).padStart(4)} ${String(s.overflow).padStart(3)} ${String(s.repairs).padStart(4)} ` +
          `${median(all.map((x) => x.area)).toFixed(4).padStart(8)} ${volume.toFixed(4).padStart(8)} ${dv.toFixed(2).padStart(6)}` + (ok ? "" : "  FAIL"),
      );
    }
  }
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
