// Sondy rzeźbienia (`seedProbes`, `carveProbes`) z bramką widoczności: promień rzeźbi linię tylko, gdy kończy się przy
// trójkącie celu, który rzuty widzą. Kontrola bez bramki: widoczność 1 na wszystkich trójkątach.
// Kubek dnem do góry (wnętrze 0.8 × 0.2 × 0.8, otwarte tylko od dołu): żaden rzut nie patrzy od dołu, więc wnętrze ma
// widoczność ~0, a rzeźbienie z rzutów je zapycha. Bez bramki sondy pod brzegiem wchodzą do środka (promień do sklepienia
// mieści się w zasięgu); z bramką spadek objętości folii ma być najwyżej 10 % spadku bez niej, a folia bez krawędzi
// nierozmaitościowych.
import { CELL_GROUP, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, device, p, r, run, type Mesh, type Timing, type Vec3 } from "./common";

const SKIN = 0.02;

/** Siatka czworokąta p + s·u + t·v, s, t ∈ [0, 1], n × n kwadratów. */
function quad(mesh: Mesh, o: Vec3, u: Vec3, v: Vec3, n = 12) {
  const base = mesh.verts.length;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) mesh.verts.push([0, 1, 2].map((k) => o[k]! + (u[k]! * i) / n + (v[k]! * j) / n) as Vec3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = base + j * (n + 1) + i;
      mesh.tris.push([a, a + 1, a + n + 2], [a, a + n + 2, a + n + 1]);
    }
  }
}

/** Prostopadłościan [lo, hi] bez ścian wymienionych w `skip` (−y = dół). */
function box(mesh: Mesh, lo: Vec3, hi: Vec3, skip: string[] = []) {
  const [dx, dy, dz] = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  if (!skip.includes("-x")) quad(mesh, lo, [0, dy, 0], [0, 0, dz]);
  if (!skip.includes("+x")) quad(mesh, [hi[0], lo[1], lo[2]], [0, dy, 0], [0, 0, dz]);
  if (!skip.includes("-y")) quad(mesh, lo, [dx, 0, 0], [0, 0, dz]);
  if (!skip.includes("+y")) quad(mesh, [lo[0], hi[1], lo[2]], [dx, 0, 0], [0, 0, dz]);
  if (!skip.includes("-z")) quad(mesh, lo, [dx, 0, 0], [0, dy, 0]);
  if (!skip.includes("+z")) quad(mesh, [lo[0], lo[1], hi[2]], [dx, 0, 0], [0, dy, 0]);
}

/** Kubek dnem do góry: ścianka 0.1, wnętrze otwarte od dołu, brzeg na dole. */
function cup(): Mesh {
  const mesh: Mesh = { verts: [], tris: [] };
  box(mesh, [-0.5, -0.2, -0.5], [0.5, 0.2, 0.5], ["-y"]);
  box(mesh, [-0.4, -0.2, -0.4], [0.4, 0.0, 0.4], ["-y"]);
  // Brzeg: pierścień między obrysem zewnętrznym a wewnętrznym na y = −0.2.
  quad(mesh, [-0.5, -0.2, -0.5], [1, 0, 0], [0, 0, 0.1]);
  quad(mesh, [-0.5, -0.2, 0.4], [1, 0, 0], [0, 0, 0.1]);
  quad(mesh, [-0.5, -0.2, -0.4], [0.1, 0, 0], [0, 0, 0.8]);
  quad(mesh, [0.4, -0.2, -0.4], [0.1, 0, 0], [0, 0, 0.8]);
  return mesh;
}

async function volume(mesh: Mesh, res: number, probes: boolean, seenAll: boolean) {
  const timing: Timing = new Map();
  // Widoczność celu z pola floodu (jak `analyzeTarget`), potem błotko z rzutów.
  await buildMud(timing, mesh, res, SKIN);
  const cells = Math.ceil(res / CELL_GROUP);
  await run(timing, [
    ["clearVisibility", (pass) => pass.run(p.clearVisibility, { items: 1 })],
    ["measureVisibility", (pass) => pass.run(p.measureVisibility, { workgroups: [cells, cells, cells] })],
    ["bakeVisibility", (pass) => pass.run(p.bakeVisibility, { workgroups: wideWorkgroups(mesh.tris.length) })],
  ]);
  if (seenAll) device.queue.writeBuffer(r.targetVisibility.gpu, 0, new Float32Array(mesh.tris.length).fill(1));
  await buildMud(timing, mesh, res, SKIN, { mud: "views", probes });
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
for (const res of [96, 128]) {
  for (const [name, mesh, gated] of [["kubek", cup(), 0.1]] as const) {
    const none = await volume(mesh, res, false, false);
    const free = await volume(mesh, res, true, true);
    const seen = await volume(mesh, res, true, false);
    const [gainFree, gainSeen] = [none.volume - free.volume, none.volume - seen.volume];
    // χ tylko w opisie: przy res 128 sondy z bramką zostawiają uchwyt przy brzegu kubka (README, następne kroki).
    const ok = gainSeen <= gated * gainFree && gainFree > 0 && seen.nonManifold === 0;
    check(ok, `${name} res ${res}: objętość bez sond ${none.volume.toFixed(4)}, spadek z sondami bez bramki ${gainFree.toFixed(4)}, z bramką ${gainSeen.toFixed(4)} (≤ ${gated} spadku bez bramki); χ ${none.chi} / ${free.chi} / ${seen.chi}`);
  }
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
