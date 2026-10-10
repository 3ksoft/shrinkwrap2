// Wypełnianie zakrytego: komórka, której najbliższy trójkąt celu i sam punkt są widoczne poniżej
// progu, staje się błotkiem. Rura 0.5/0.25 o długości 0.8: bez wypełniania folia wchodzi w otwór
// (χ = 0), z progiem powyżej widoczności ścianki otworu otwór zostaje zamknięty (χ = 2), a folia ma
// prawie objętość folii pełnego walca. Korek leży na środkach wypełnionych komórek (tam d − s = 0),
// czyli do ~h wewnątrz wylotu, a nie skin nad nim, więc różnica to do 2 · π r² · (skin + h).
import { CELL_GROUP, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, device, p, probe, r, run, tube, type Timing } from "./common";

async function visibility(timing: Timing, res: number, triCount: number) {
  const cells = Math.ceil(res / CELL_GROUP);
  await run(timing, [
    ["clearVisibility", (pass) => pass.run(p.clearVisibility, { items: 1 })],
    ["measureVisibility", (pass) => pass.run(p.measureVisibility, { workgroups: [cells, cells, cells] })],
    ["bakeVisibility", (pass) => pass.run(p.bakeVisibility, { workgroups: wideWorkgroups(triCount) })],
  ]);
}

async function foil(timing: Timing, res: number) {
  await buildSurface(timing, res);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
  ]);
  const c = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const s = (await r.meshStats.readback({ dropIfBusy: false })) as { volume: number; area: number; nonManifoldEdges: number; openQuads: number };
  return { chi: c.vertCount - c.edgeCount + c.triCount, ...s };
}

const R = { outer: 0.5, inner: 0.25, length: 0.8 };
const bored = tube(R.outer, R.inner, R.length);
const solid = tube(R.outer, 0.001, R.length);
const SKIN = 1e-9;
console.log("res  case            χ   volume   solid    Δ%     allowed%  nm  open  ms(markHidden)");
let failures = 0;
for (const res of [64, 96]) {
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, solid, res, SKIN);
  const reference = await foil(timing, res);
  await buildMud(timing, bored, res, SKIN);
  await visibility(timing, res, bored.tris.length);
  const skin = 0.6 * h;
  const allowed = (100 * (2 * Math.PI * R.inner ** 2 * (skin + h))) / reference.volume;
  for (const [name, hidden] of [["no fill", undefined], ["fill < 0.95", 0.95]] as const) {
    const t: Timing = new Map();
    await buildMud(t, bored, res, SKIN, hidden === undefined ? {} : { hidden });
    const f = await foil(t, res);
    const dv = (100 * (f.volume - reference.volume)) / reference.volume;
    const ok =
      f.nonManifoldEdges === 0 && f.openQuads === 0 && (hidden === undefined ? f.chi === 0 : f.chi === 2 && Math.abs(dv) <= allowed);
    if (!ok) failures++;
    const ms = probe ? ((t.get("markHidden") ?? 0) / 1e6).toFixed(1) : "–";
    console.log(
      `${String(res).padStart(3)}  ${name.padEnd(13)} ${String(f.chi).padStart(3)}  ${f.volume.toFixed(4)}  ${reference.volume.toFixed(4)}  ${dv.toFixed(2).padStart(6)}  ${hidden === undefined ? "    –" : allowed.toFixed(2).padStart(6)}   ${String(f.nonManifoldEdges).padStart(2)}  ${String(f.openQuads).padStart(4)}  ${ms}` +
        (ok ? "" : "  FAIL"),
    );
  }
}
device.destroy();
if (failures > 0) {
  console.error(`${failures} case(s): bore not open without fill, not closed with fill, or foil volume off`);
  process.exit(1);
}
