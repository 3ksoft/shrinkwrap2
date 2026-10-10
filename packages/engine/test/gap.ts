// Odległość od celu do folii, mierzona od strony celu (`measureGap`): każdy trójkąt celu bierze
// najgorszą odległość z próbek co 1/3 do najbliższych trójkątów folii.
// Część 1: cel to sfera R, folia to icosfera o wierzchołkach na R + s wgrana z CPU. Icosfera jest
// wypukła, więc odległość punktu wewnątrz od jej brzegu to najmniejsza odległość od płaszczyzn ścian:
// CPU liczy ją dokładnie. GPU bierze kandydatów z ośmiu komórek wokół punktu, więc może tylko zawyżyć.
// Część 2: folia z Surface Nets (jednolita i adaptacyjna przy widoczności 0) na sferze, sześcianie
// i sklejonych sferach. Na kształtach wypukłych wierzchołki leżą na d = s, a cięciwy schodzą pod skin,
// więc jednolita folia odstaje od celu najwyżej o s + 0.25 h i wszystko jest w pasie splatu. W rowku
// sklejonych sfer cel leży pod zapchanym rowkiem głębiej niż pas (s + 5 h): to trójkąty nieosiągnięte.
import { ADAPT_LEVELS, CELL_GROUP, GAP_HIST_BINS, GAP_HIST_MAX, VIS_HIST_AREA_SCALE, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface } from "./common";
import { device, icosphere, p, r, run, shapes, uploadFoil, type Mesh, type Timing, type Vec3 } from "./common";

interface Gap {
  max: number;
  mean: number;
  unreached: number;
  bins: number[];
}

async function measure(timing: Timing, res: number, targetTris: number): Promise<Gap> {
  const cells = Math.ceil(res / CELL_GROUP);
  await run(timing, [
    ["clearGap", (pass) => pass.run(p.clearGap, { workgroups: [cells, cells, cells] })],
    ["splatFoil", (pass) => pass.run(p.splatFoil, { indirectBuffer: r.triDispatch })],
    ["splatFoilNearest", (pass) => pass.run(p.splatFoilNearest, { indirectBuffer: r.triDispatch })],
    ["measureGap", (pass) => pass.run(p.measureGap, { workgroups: wideWorkgroups(targetTris) })],
  ]);
  const s = (await r.gapStats.readback({ dropIfBusy: false })) as { maxDist: number; unreached: number };
  const bins = ((await r.gapHistogram.readback({ dropIfBusy: false, count: GAP_HIST_BINS })) as number[]).map((x) => x / VIS_HIST_AREA_SCALE);
  return { max: new Float32Array(new Uint32Array([s.maxDist]).buffer)[0]!, mean: histMean(bins), unreached: s.unreached, bins };
}

/** Średnia z histogramu w h (środki koszyków), ważona polem. */
function histMean(bins: number[]) {
  const total = bins.reduce((a, b) => a + b, 0);
  return bins.reduce((sum, a, k) => sum + a * ((k + 0.5) * GAP_HIST_MAX) / GAP_HIST_BINS, 0) / total;
}

/** Te same próbki co shader; odległość od brzegu wielościanu wypukłego to minimum po płaszczyznach ścian. */
function expected(target: Mesh, foil: Mesh, h: number): Gap {
  const planes = foil.tris.map(([ia, ib, ic]) => {
    const [a, b, c] = [foil.verts[ia]!, foil.verts[ib]!, foil.verts[ic]!];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const l = Math.hypot(...n);
    const unit = n.map((x) => x / l) as Vec3;
    return { n: unit, d: unit[0] * a[0] + unit[1] * a[1] + unit[2] * a[2] };
  });
  const bins = new Array(GAP_HIST_BINS).fill(0);
  let max = 0;
  for (const [ia, ib, ic] of target.tris) {
    const [a, b, c] = [target.verts[ia]!, target.verts[ib]!, target.verts[ic]!];
    let worst = 0;
    for (let i = 0; i <= 3; i++) {
      for (let j = 0; j <= 3 - i; j++) {
        const k = 3 - i - j;
        const q = [0, 1, 2].map((m) => (i * a[m]! + j * b[m]! + k * c[m]!) / 3);
        let d = Infinity;
        for (const pl of planes) d = Math.min(d, Math.abs(pl.d - (pl.n[0] * q[0]! + pl.n[1] * q[1]! + pl.n[2] * q[2]!)));
        worst = Math.max(worst, d);
      }
    }
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const area = 0.5 * Math.hypot(u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!);
    bins[Math.min(Math.floor((worst / h / GAP_HIST_MAX) * GAP_HIST_BINS), GAP_HIST_BINS - 1)] += area;
    max = Math.max(max, worst);
  }
  return { max, mean: histMean(bins), unreached: 0, bins };
}

/** W1 między histogramami w h. */
function wasserstein(a: number[], b: number[]) {
  const ta = a.reduce((x, y) => x + y, 0);
  const tb = b.reduce((x, y) => x + y, 0);
  let [ca, cb, w] = [0, 0, 0];
  for (let k = 0; k < a.length; k++) {
    ca += a[k]! / ta;
    cb += b[k]! / tb;
    w += Math.abs(ca - cb) * (GAP_HIST_MAX / a.length);
  }
  return w;
}

const R = 0.5;
const SKIN = 0.02;
const target = icosphere(R, 4);
let failures = 0;

console.log("część 1: cel sfera R, folia icosfera R + s z CPU (odległości w h)");
console.log("folia        res   max GPU   max CPU    mean GPU  mean CPU    W1     unreached");
for (const level of [2, 3]) {
  const foil = icosphere(R + SKIN, level);
  for (const res of [64, 96, 128]) {
    const timing: Timing = new Map();
    const { h } = await buildMud(timing, target, res, SKIN);
    await uploadFoil(timing, foil);
    const gpu = await measure(timing, res, target.tris.length);
    const cpu = expected(target, foil, h);
    const w1 = wasserstein(gpu.bins, cpu.bins);
    // GPU może tylko zawyżyć (kandydaci z ośmiu komórek); tolerancja 0.05 h na maksimum i W1.
    const ok = gpu.unreached === 0 && gpu.max >= cpu.max - 1e-5 && gpu.max - cpu.max <= 0.05 * h && w1 <= 0.05;
    if (!ok) failures++;
    console.log(
      `ico L${level}     ${String(res).padStart(4)}  ${(gpu.max / h).toFixed(4).padStart(8)}  ${(cpu.max / h).toFixed(4).padStart(8)}    ` +
        `${gpu.mean.toFixed(4).padStart(8)}  ${cpu.mean.toFixed(4).padStart(8)}  ${w1.toFixed(4)}  ${String(gpu.unreached).padStart(6)}` + (ok ? "" : "  FAIL"),
    );
  }
}

console.log("\nczęść 2: folia z Surface Nets (odległości w h; skin/h w kolumnie s)");
console.log("model            res  mesh        s     max    mean  unreached");
for (const shape of [shapes.sphere, shapes.cube, shapes.merged]) {
  const mesh = shape.mesh(SKIN);
  const zero = new Float32Array(mesh.tris.length);
  for (const res of [64, 128]) {
    for (const levels of [0, ADAPT_LEVELS]) {
      const timing: Timing = new Map();
      const { h } = await buildMud(timing, mesh, res, SKIN);
      device.queue.writeBuffer(r.targetVisibility.gpu, 0, zero);
      await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
      await buildSurface(timing, res, levels);
      const gap = await measure(timing, res, mesh.tris.length);
      const s = Math.max(SKIN, 0.6 * h) / h;
      const convex = shape !== shapes.merged;
      const ok = !convex || (gap.unreached === 0 && (levels > 0 || gap.max / h <= s + 0.25));
      if (!ok) failures++;
      console.log(
        `${shape.name.padEnd(15)} ${String(res).padStart(4)}  ${(levels ? "adaptive" : "uniform").padEnd(8)} ${s.toFixed(2).padStart(5)} ` +
          `${(gap.max / h).toFixed(2).padStart(6)} ${gap.mean.toFixed(2).padStart(6)} ${String(gap.unreached).padStart(9)}` + (ok ? "" : "  FAIL"),
      );
    }
  }
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
