import { buildMud, buildSurface, device, median, p, probe, r, run, SAMPLES, shapes, type Mesh, type Timing } from "./common";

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
  h: number;
  timing: Timing;
}

/** Siatka startowa z błotka (Surface Nets) i jej pole oraz objętość policzone na GPU. */
async function surface(mesh: Mesh, res: number, skin: number): Promise<Surface> {
  const timing: Timing = new Map();
  const { h, repairs } = await buildMud(timing, mesh, res, skin);
  await buildSurface(timing, res);
  await run(timing, [
    ["measureMesh", (pass) => pass.run(p.measureMesh, { indirectBuffer: r.triDispatch })],
    ["finalizeMesh", (pass) => pass.run(p.finalizeMesh, { workgroups: [1, 1, 1] })],
  ]);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const stats = (await r.meshStats.readback({ dropIfBusy: false })) as Omit<Surface, keyof typeof counts | "repairs" | "h" | "timing">;
  return { ...counts, ...stats, repairs, h, timing };
}

const KERNELS = ["repairMud", "buildVertices", "buildTriangles", "countNonManifold", "measureMesh", "finalizeMesh"] as const;

// Skin poniżej podłogi 0.6 h: engine podnosi go do podłogi, więc folia ma być szczelna (χ = 2)
// i odpowiadać skinowi 0.6 h. Pozostałe przypadki mają skin/h ≥ 1, czyli bez zmian.
const FLOOR = 0.6;
const floorCases = [shapes.sphere, shapes.cube].map((c) => ({
  ...c,
  name: `${c.name} s<h/2`,
  expect: (mesh: Mesh, _skin: number, h: number) => c.expect(mesh, FLOOR * h),
  skins: [0.002],
}));
const cases = [
  ...[shapes.sphere, shapes.cube, shapes.merged, shapes.apart, ...shapes.pinch].map((c) => ({
    ...c,
    expect: (mesh: Mesh, skin: number, _h: number) => c.expect(mesh, skin),
    skins: [0.02, 0.05],
  })),
  ...floorCases,
];
const timings: string[] = [];
let failures = 0;
console.log("model            res  skin/h      V       E       F  χ  nm open ovf  rep     area   expect   err%   volume   expect   err%");
for (const { name: label, mesh: shape, expect, chi: expectedChi, skins } of cases) {
  const name = label.padEnd(15).slice(0, 15);
  for (const res of [64, 96, 128]) {
    for (const skin of skins) {
      const mesh = shape(skin);
      const samples: Surface[] = [];
      for (let i = 0; i < SAMPLES; i++) samples.push(await surface(mesh, res, skin));
      const s = samples[0]!;
      // Topologia nie zależy od kolejności atomików: każda próbka musi dać to samo.
      const same = samples.every((x) => x.vertCount === s.vertCount && x.edgeCount === s.edgeCount && x.triCount === s.triCount);
      const chi = s.vertCount - s.edgeCount + s.triCount;
      // Zamknięta rozmaitość: każda krawędź w dwóch trójkątach (2E = 3F), χ = 2 na składową genus 0.
      const chiOk = expectedChi === undefined ? chi === 2 || chi === 4 : chi === expectedChi;
      const ok = same && chiOk && 2 * s.edgeCount === 3 * s.triCount && s.nonManifoldEdges === 0 && s.openQuads === 0 && s.overflow === 0;
      if (!ok) failures++;
      const area = median(samples.map((x) => x.area));
      const volume = median(samples.map((x) => x.volume));
      const e = expect(mesh, skin, s.h);
      const ea = (100 * (area - e.area)) / e.area;
      const ev = (100 * (volume - e.volume)) / e.volume;
      console.log(
        `${name} ${String(res).padStart(4)} ${(skin / s.h).toFixed(2).padStart(6)} ` +
          `${String(s.vertCount).padStart(6)} ${String(s.edgeCount).padStart(7)} ${String(s.triCount).padStart(7)} ` +
          `${String(chi).padStart(2)} ${String(s.nonManifoldEdges).padStart(3)} ${String(s.openQuads).padStart(4)} ${String(s.overflow).padStart(3)} ${String(s.repairs).padStart(4)} ` +
          `${area.toFixed(4).padStart(8)} ${e.area.toFixed(4).padStart(8)} ${ea.toFixed(2).padStart(6)} ` +
          `${volume.toFixed(4).padStart(8)} ${e.volume.toFixed(4).padStart(8)} ${ev.toFixed(2).padStart(6)}` +
          (ok ? "" : "  FAIL"),
      );
      const ms = KERNELS.map((k) => median(samples.map((x) => x.timing.get(k) ?? 0)) / 1e6);
      timings.push(
        `${name} ${String(res).padStart(4)} ${(skin / s.h).toFixed(2).padStart(6)} ` +
          ms.map((x) => x.toFixed(3).padStart(9)).join(" ") +
          ` ${ms.reduce((a, b) => a + b, 0).toFixed(3).padStart(8)}`,
      );
    }
  }
}
if (probe) {
  console.log(`\nGPU ms per kernel, median of ${SAMPLES}`);
  console.log("model            res  skin/h   " + KERNELS.map((k) => k.slice(0, 9).padStart(9)).join(" ") + "    total");
  for (const line of timings) console.log(line);
}
device.destroy();
if (failures > 0) {
  console.error(`${failures} case(s) failed: expected χ per case, 2E = 3F, no non-manifold edges, open quads or overflow`);
  process.exit(1);
}
