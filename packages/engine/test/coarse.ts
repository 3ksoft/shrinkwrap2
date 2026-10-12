// Szablon zgrubny rzeźbienia z rzutów (`coarseAir`, `allowed` w carveView): kratka res / COARSE zapycha szczeliny węższe
// od swojej komórki, a kratka pełna rzeźbi w nich tylko odcinki, które wychodzą z powrotem do dozwolonego powietrza.
// Kostka 0.8 ze szczeliną szerokości W wzdłuż Z (od frontu, na wprost rzutu z przodu): przy res 128 kratka pełna ją
// rzeźbi (wolna szerokość W − 2s ≈ 4.6 komórki, więcej niż 3 komórki `wide`), a zgrubna nie (komórka zgrubna 0.035,
// wolna szerokość ≈ 1.2 komórki).
// - ślepa (głębokość 0.4): z szablonem folia nie wchodzi w głąb szczeliny dalej niż sąsiednie komórki zgrubne, więc
//   objętość rośnie co najmniej o połowę objętości wolnej szczeliny głębiej niż 2 komórki zgrubne; χ 2 w obu wariantach,
// - na wylot (przez całą kostkę): odcinek wychodzi tyłem, więc z szablonem zostaje otwarta: χ 0, objętość jak bez szablonu
//   (najwyżej 10 % objętości szczeliny różnicy).
import { COARSE } from "../src/layout";
import { buildMud, buildSurface, p, r, run, type Mesh, type Timing, type Vec3 } from "./common";

const SKIN = 0.02;
const W = 0.08;
const H = 0.5;

function quad(mesh: Mesh, o: Vec3, u: Vec3, v: Vec3, n = 16) {
  const base = mesh.verts.length;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) mesh.verts.push([0, 1, 2].map((k) => o[k]! + (u[k]! * i) / n + (v[k]! * j) / n) as Vec3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = base + j * (n + 1) + i;
      mesh.tris.push([a, a + 1, a + n + 2], [a, a + n + 2, a + n + 1]);
    }
  }
}

/** Kostka [−0.4, 0.4]³ ze szczeliną |x| < W/2, |y| < H/2 od z = 0.4 do z = 0.4 − depth (depth 0.8: na wylot). */
function slotted(depth: number): Mesh {
  const mesh: Mesh = { verts: [], tris: [] };
  const [a, w, hh] = [0.4, W / 2, H / 2];
  const bottom = a - depth;
  // Ściany bez frontu (i bez tyłu przy szczelinie na wylot).
  quad(mesh, [-a, -a, -a], [0, 2 * a, 0], [0, 0, 2 * a]);
  quad(mesh, [a, -a, -a], [0, 2 * a, 0], [0, 0, 2 * a]);
  quad(mesh, [-a, -a, -a], [2 * a, 0, 0], [0, 0, 2 * a]);
  quad(mesh, [-a, a, -a], [2 * a, 0, 0], [0, 0, 2 * a]);
  // Front z otworem (i tył przy szczelinie na wylot): cztery pasy wokół otworu.
  const holed = (z: number) => {
    quad(mesh, [-a, -a, z], [a - w, 0, 0], [0, 2 * a, 0]);
    quad(mesh, [w, -a, z], [a - w, 0, 0], [0, 2 * a, 0]);
    quad(mesh, [-w, -a, z], [2 * w, 0, 0], [0, a - hh, 0]);
    quad(mesh, [-w, hh, z], [2 * w, 0, 0], [0, a - hh, 0]);
  };
  holed(a);
  if (depth >= 2 * a) holed(-a);
  else {
    quad(mesh, [-a, -a, -a], [2 * a, 0, 0], [0, 2 * a, 0]);
    quad(mesh, [-w, -hh, bottom], [2 * w, 0, 0], [0, H, 0]);
  }
  // Ściany szczeliny.
  quad(mesh, [-w, -hh, bottom], [0, H, 0], [0, 0, depth]);
  quad(mesh, [w, -hh, bottom], [0, H, 0], [0, 0, depth]);
  quad(mesh, [-w, -hh, bottom], [2 * w, 0, 0], [0, 0, depth]);
  quad(mesh, [-w, hh, bottom], [2 * w, 0, 0], [0, 0, depth]);
  return mesh;
}

async function foil(mesh: Mesh, res: number, coarse: boolean) {
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, mesh, res, SKIN, { mud: "views", coarse });
  await buildSurface(timing, res);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
  ]);
  const c = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const s = (await r.meshStats.readback({ dropIfBusy: false })) as { volume: number; nonManifoldEdges: number };
  return { h, volume: s.volume, chi: c.vertCount - c.edgeCount + c.triCount, nonManifold: s.nonManifoldEdges };
}

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
for (const res of [128, 256]) {
  {
    const depth = 0.4;
    const [off, on] = [await foil(slotted(depth), res, false), await foil(slotted(depth), res, true)];
    const deep = (W - 2 * SKIN) * (H - 2 * SKIN) * (depth - 2 * COARSE * on.h);
    const gain = on.volume - off.volume;
    check(gain >= 0.5 * deep && on.chi === 2 && off.chi === 2 && on.nonManifold === 0, `res ${res} ślepa: objętość bez szablonu ${off.volume.toFixed(4)}, z szablonem ${on.volume.toFixed(4)} (przyrost ${gain.toFixed(4)}, co najmniej ${(0.5 * deep).toFixed(4)}); χ ${off.chi} / ${on.chi}`);
  }
  {
    const [off, on] = [await foil(slotted(0.8), res, false), await foil(slotted(0.8), res, true)];
    const slot = (W - 2 * SKIN) * (H - 2 * SKIN) * 0.8;
    check(on.chi === 0 && off.chi === 0 && Math.abs(on.volume - off.volume) <= 0.1 * slot && on.nonManifold === 0, `res ${res} na wylot: objętość bez szablonu ${off.volume.toFixed(4)}, z szablonem ${on.volume.toFixed(4)} (różnica do ${(0.1 * slot).toFixed(4)}); χ ${off.chi} / ${on.chi}`);
  }
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
