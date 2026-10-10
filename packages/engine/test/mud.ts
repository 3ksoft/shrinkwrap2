import { CELL_GROUP } from "../src/layout";
import { buildMud, device, median, p, probe, r, run, SAMPLES, shapes, type Mesh, type Timing } from "./common";

async function measure(mesh: Mesh, res: number, skin: number) {
  const timing: Timing = new Map();
  const { rounds, h } = await buildMud(timing, mesh, res, skin);
  const cells = Math.ceil(res / CELL_GROUP);
  await run(timing, [
    ["measureMud", (pass) => pass.run(p.measureMud, { workgroups: [cells, cells, cells] })],
    ["finalizeMud", (pass) => pass.run(p.finalizeMud, { workgroups: [1, 1, 1] })],
  ]);
  const s = (await r.mudStats.readback({ dropIfBusy: false })) as { area: number; volume: number };
  return { ...s, rounds, h, timing };
}

const KERNELS = ["clearGrid", "splatDistance", "seedAir", "floodAxis0", "floodAxis1", "floodAxis2", "repairMud", "measureMud", "finalizeMud"] as const;

const cases = [shapes.sphere, shapes.cube, shapes.merged, shapes.apart];
const timings: string[] = [];
console.log("model            res  skin/h   area    expect   err%    volume  expect   err%  rounds");
for (const { name: label, mesh: shape, expect } of cases) {
  const name = label.padEnd(15).slice(0, 15);
  for (const res of [64, 128, 192]) {
    for (const skin of [0.02, 0.05]) {
      const mesh = shape(skin);
      const samples: Awaited<ReturnType<typeof measure>>[] = [];
      for (let i = 0; i < SAMPLES; i++) samples.push(await measure(mesh, res, skin));
      const m = samples[0]!;
      const ms = KERNELS.map((k) => median(samples.map((s) => s.timing.get(k) ?? 0)) / 1e6);
      timings.push(
        `${name} ${String(res).padStart(4)} ${(skin / m.h).toFixed(2).padStart(6)} ` +
          ms.map((x) => x.toFixed(3).padStart(8)).join(" ") +
          ` ${ms.reduce((a, b) => a + b, 0).toFixed(3).padStart(8)}`,
      );
      const e = expect(mesh, skin);
      const ea = (100 * (m.area - e.area)) / e.area;
      const ev = (100 * (m.volume - e.volume)) / e.volume;
      console.log(
        `${name} ${String(res).padStart(4)} ${(skin / m.h).toFixed(2).padStart(6)} ` +
          `${m.area.toFixed(4).padStart(8)} ${e.area.toFixed(4).padStart(8)} ${ea.toFixed(2).padStart(6)} ` +
          `${m.volume.toFixed(4).padStart(8)} ${e.volume.toFixed(4).padStart(8)} ${ev.toFixed(2).padStart(6)} ${String(m.rounds).padStart(5)}`,
      );
    }
  }
}
if (probe) {
  console.log(`\nGPU ms per kernel, median of ${SAMPLES} (floodAxisN = all rounds, axis N)`);
  console.log("model            res  skin/h   " + KERNELS.map((k) => k.replace("floodAxis", "flood").slice(0, 8).padStart(8)).join(" ") + "    total");
  for (const line of timings) console.log(line);
}
device.destroy();
