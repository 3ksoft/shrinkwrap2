// Rzeźbienie z rzutów tylko na wylot (`carveView`): linia rzutu rzeźbi tylko wtedy, gdy przechodzi przez kratkę od brzegu
// do brzegu, nie dotykając modelu. Kostka 0.8 ze szczeliną szerokości W wzdłuż Z (na wprost rzutu z przodu), porównanie
// z floodem (powietrze dowolną drogą):
// - ślepa (głębokość 0.4): każda linia w szczelinie trafia w jej dno, więc z rzutów szczelina zostaje zamknięta: objętość
//   folii większa niż przy floodzie co najmniej o 90 % wolnej szczeliny ((W − 2s)(H − 2s)(głębokość − s)), χ 2 w obu,
// - na wylot (przez całą kostkę): linia z przodu wychodzi tyłem, więc szczelina jest otwarta: χ 0, objętość jak przy
//   floodzie (najwyżej 10 % objętości szczeliny różnicy).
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

async function foil(mesh: Mesh, res: number, mud: "flood" | "views") {
  const timing: Timing = new Map();
  await buildMud(timing, mesh, res, SKIN, { mud });
  await buildSurface(timing, res);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
  ]);
  const c = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const s = (await r.meshStats.readback({ dropIfBusy: false })) as { volume: number; nonManifoldEdges: number };
  return { volume: s.volume, chi: c.vertCount - c.edgeCount + c.triCount, nonManifold: s.nonManifoldEdges };
}

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
for (const res of [128, 256]) {
  {
    const depth = 0.4;
    const [flood, views] = [await foil(slotted(depth), res, "flood"), await foil(slotted(depth), res, "views")];
    const free = (W - 2 * SKIN) * (H - 2 * SKIN) * (depth - SKIN);
    const gain = views.volume - flood.volume;
    check(gain >= 0.9 * free && views.chi === 2 && flood.chi === 2 && views.nonManifold === 0, `res ${res} ślepa: objętość flood ${flood.volume.toFixed(4)}, z rzutów ${views.volume.toFixed(4)} (przyrost ${gain.toFixed(4)}, co najmniej ${(0.9 * free).toFixed(4)}); χ ${flood.chi} / ${views.chi}`);
  }
  {
    const [flood, views] = [await foil(slotted(0.8), res, "flood"), await foil(slotted(0.8), res, "views")];
    const slot = (W - 2 * SKIN) * (H - 2 * SKIN) * 0.8;
    check(views.chi === 0 && flood.chi === 0 && Math.abs(views.volume - flood.volume) <= 0.1 * slot && views.nonManifold === 0, `res ${res} na wylot: objętość flood ${flood.volume.toFixed(4)}, z rzutów ${views.volume.toFixed(4)} (różnica do ${(0.1 * slot).toFixed(4)}); χ ${flood.chi} / ${views.chi}`);
  }
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
