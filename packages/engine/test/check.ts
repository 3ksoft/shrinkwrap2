// Kontrola folii: samoprzecięcia (pary trójkątów bez wspólnego wierzchołka, które się przecinają) i igły
// (jakość 4√3·pole / Σ l² < NEEDLE_QUALITY).
// Część 1: siatki wgrane z CPU, a CPU liczy to samo brute force tym samym testem trójkąt–trójkąt:
// - icosfera: 0 przecięć,
// - dwie przenikające się icosfery jako jedna siatka: przecięcia wzdłuż okręgu przenikania,
// - icosfera z jednym wierzchołkiem przepchniętym na drugą stronę: przecięcia wokół wywiniętego wachlarza,
// - pas osobnych trójkątów o wysokości od 0.0005 do 0.03 przy podstawie 0.02: jakość znana wzorem.
// Część 2: folie z Surface Nets: jednolite bez dociągania i adaptacyjne (płaskość 0.5 h) na ścieżce domyślnej
// GUI, z dociąganiem i relaksacją: bez samoprzecięć i bez trójkątów odwróconych względem pola (zakładek).
import { ADAPT_LEVELS, CELL_GROUP, CHECK_BIN, NEEDLE_QUALITY, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, device, icosphere, p, r, repairPasses, run, shapes, tube, uploadFoil, type Mesh, type Timing, type Vec3 } from "./common";

interface Check {
  intersections: number;
  flipped: number;
  binOverflow: number;
  needles: number;
  minQuality: number;
}

async function check(timing: Timing, res: number): Promise<Check> {
  const bins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
  await run(timing, [
    ["clearCheck", (pass) => pass.run(p.clearCheck, { workgroups: [bins, bins, bins] })],
    ["measureQuality", (pass) => pass.run(p.measureQuality, { indirectBuffer: r.triDispatch })],
    ["countBins", (pass) => pass.run(p.countBins, { indirectBuffer: r.triDispatch })],
    ["scanBins", (pass) => pass.run(p.scanBins, { workgroups: [1, 1, 1] })],
    ["binFoil", (pass) => pass.run(p.binFoil, { indirectBuffer: r.triDispatch })],
    ["intersectFoil", (pass) => pass.run(p.intersectFoil, { workgroups: [bins, bins, bins] })],
  ]);
  const s = (await r.checkStats.readback({ dropIfBusy: false })) as Check;
  return { ...s, minQuality: new Float32Array(new Uint32Array([s.minQuality]).buffer)[0]! };
}

type V = readonly [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));

function quality(a: V, b: V, c: V) {
  const sum = dot(sub(b, a), sub(b, a)) + dot(sub(c, b), sub(c, b)) + dot(sub(a, c), sub(a, c));
  return sum <= 0 ? 0 : (2 * Math.sqrt(3) * len(cross(sub(b, a), sub(c, a)))) / sum;
}

function interval(d: number[], q: number[]) {
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    if (d[i] === 0) [lo, hi] = [Math.min(lo, q[i]!), Math.max(hi, q[i]!)];
    if (d[i]! * d[j]! < 0) {
      const x = q[i]! + ((q[j]! - q[i]!) * d[i]!) / (d[i]! - d[j]!);
      [lo, hi] = [Math.min(lo, x), Math.max(hi, x)];
    }
  }
  return [lo, hi] as const;
}

/** Ten sam test co `trianglesIntersect` w WGSL. */
function intersect(a: V[], b: V[]) {
  const nb = cross(sub(b[1]!, b[0]!), sub(b[2]!, b[0]!));
  const na = cross(sub(a[1]!, a[0]!), sub(a[2]!, a[0]!));
  const scale = Math.max(len(sub(a[1]!, a[0]!)), len(sub(a[2]!, a[0]!)), len(sub(b[1]!, b[0]!)), len(sub(b[2]!, b[0]!)));
  const eps = 1e-4 * scale;
  if (len(na) <= eps * scale || len(nb) <= eps * scale) return false;
  const ub = nb.map((x) => x / len(nb)) as unknown as V;
  const ua = na.map((x) => x / len(na)) as unknown as V;
  const ra = a.map((v) => dot(ub, sub(v, b[0]!)));
  if (!ra.some((x) => x > eps) || !ra.some((x) => x < -eps)) return false;
  const rb = b.map((v) => dot(ua, sub(v, a[0]!)));
  if (!rb.some((x) => x > eps) || !rb.some((x) => x < -eps)) return false;
  const da = ra.map((x) => (Math.abs(x) < eps ? 0 : x));
  const db = rb.map((x) => (Math.abs(x) < eps ? 0 : x));
  const line = cross(ua, ub);
  const [a0, a1] = interval(da, a.map((v) => dot(line, v)));
  const [b0, b1] = interval(db, b.map((v) => dot(line, v)));
  return a0 <= b1 && b0 <= a1;
}

function expected(mesh: Mesh): Check {
  let intersections = 0;
  for (let i = 0; i < mesh.tris.length; i++) {
    const s = mesh.tris[i]!;
    for (let j = i + 1; j < mesh.tris.length; j++) {
      const u = mesh.tris[j]!;
      if (s.some((x) => u.includes(x))) continue;
      if (intersect(s.map((k) => mesh.verts[k]!), u.map((k) => mesh.verts[k]!))) intersections++;
    }
  }
  const q = mesh.tris.map((t) => quality(mesh.verts[t[0]]!, mesh.verts[t[1]]!, mesh.verts[t[2]]!));
  return { intersections, flipped: 0, binOverflow: 0, needles: q.filter((x) => x < NEEDLE_QUALITY).length, minQuality: Math.min(...q) };
}

const merge = (...meshes: Mesh[]): Mesh => {
  const verts: Vec3[] = [];
  const tris: [number, number, number][] = [];
  for (const m of meshes) {
    const base = verts.length;
    verts.push(...m.verts);
    tris.push(...m.tris.map((t) => t.map((k) => k + base) as [number, number, number]));
  }
  return { verts, tris };
};
const shift = (m: Mesh, d: Vec3): Mesh => ({ verts: m.verts.map((v) => [v[0] + d[0], v[1] + d[1], v[2] + d[2]]), tris: m.tris });
const folded = (() => {
  const m = icosphere(0.5, 3);
  const v = m.verts[0]!;
  return { verts: m.verts.map((x, k) => (k === 0 ? ([-1.4 * v[0], -1.4 * v[1], -1.4 * v[2]] as Vec3) : x)), tris: m.tris };
})();
const strip: Mesh = (() => {
  const verts: Vec3[] = [];
  const tris: [number, number, number][] = [];
  for (let i = 0; i < 50; i++) {
    const y = 0.0005 + (0.03 * i) / 49;
    const z = -0.4 + (0.8 * i) / 49;
    verts.push([-0.01, 0, z], [0.01, 0, z], [0, y, z]);
    tris.push([3 * i, 3 * i + 1, 3 * i + 2]);
  }
  return { verts, tris };
})();

let failures = 0;
console.log("część 1: siatki z CPU");
console.log("siatka            res  przecięcia GPU  CPU   igły GPU  CPU   min q GPU   CPU      przepełnienia");
for (const [name, mesh] of [
  ["icosfera", icosphere(0.5, 3)],
  // Bez symetrii względem x = 0: lustrzane icosfery miałyby wspólne punkty, czyli tylko styki.
  ["dwie icosfery", merge(shift(icosphere(0.3, 2), [-0.15, 0.011, 0.023]), shift(icosphere(0.3, 2), [0.137, -0.017, 0.006]))],
  ["wywinięta", folded],
  ["pas igieł", strip],
] as const) {
  const want = expected(mesh);
  for (const res of [64, 128]) {
    const timing: Timing = new Map();
    await buildMud(timing, mesh, res, 0.02);
    await uploadFoil(timing, mesh);
    const got = await check(timing, res);
    // Pary niemal stykające się f32 na GPU i f64 na CPU rozstrzygają różnie: tolerancja 1 % liczby przecięć.
    const ok = got.binOverflow === 0 && Math.abs(got.intersections - want.intersections) <= Math.ceil(0.01 * want.intersections) && got.needles === want.needles && Math.abs(got.minQuality - want.minQuality) < 1e-4;
    if (!ok) failures++;
    console.log(
      `${name.padEnd(16)} ${String(res).padStart(4)}  ${String(got.intersections).padStart(14)} ${String(want.intersections).padStart(4)}  ${String(got.needles).padStart(9)} ${String(want.needles).padStart(4)}   ` +
        `${got.minQuality.toFixed(4).padStart(8)} ${want.minQuality.toFixed(4).padStart(7)}  ${String(got.binOverflow).padStart(12)}` + (ok ? "" : "  FAIL"),
    );
  }
}

console.log("\nczęść 2: folie z Surface Nets (adaptacyjne: płaskość 0.5 h, widoczność 1, dociąganie i relaksacja)");
console.log("model            res  mesh        F  przecięcia  odwrócone  igły  min q   przepełnienia");
for (const shape of [shapes.sphere, shapes.cube, shapes.merged, { name: "tube", mesh: () => tube(0.5, 0.25, 0.8) }]) {
  const mesh = shape.mesh(0.02);
  const visible = new Float32Array(mesh.tris.length).fill(1);
  for (const res of [64, 128]) {
    for (const levels of [0, ADAPT_LEVELS]) {
      const timing: Timing = new Map();
      await buildMud(timing, mesh, res, 0.02);
      device.queue.writeBuffer(r.targetVisibility.gpu, 0, visible);
      await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
      await buildSurface(timing, res, levels, levels > 0, levels > 0);
      const got = await check(timing, res);
      const counts = (await r.counts.readback({ dropIfBusy: false })) as { triCount: number };
      const ok = got.intersections === 0 && got.flipped === 0 && got.binOverflow === 0;
      if (!ok) failures++;
      console.log(
        `${shape.name.padEnd(15)} ${String(res).padStart(4)}  ${(levels ? "adaptive" : "uniform").padEnd(8)} ${String(counts.triCount).padStart(7)} ` +
          `${String(got.intersections).padStart(10)} ${String(got.flipped).padStart(10)} ${String(got.needles).padStart(5)} ${got.minQuality.toFixed(3).padStart(6)} ${String(got.binOverflow).padStart(14)}` + (ok ? "" : "  FAIL"),
      );
    }
  }
}
console.log("\nczęść 3: długa rura obrócona o 45°, błotko z rzutów (ściany wyrzeźbione w poprzek otworu)");
{
  const s = Math.SQRT1_2;
  const base = tube(0.4, 0.15, 2);
  const mesh: Mesh = { verts: base.verts.map(([x, y, z]) => [x * s + z * s, y, -x * s + z * s] as Vec3), tris: base.tris };
  const visible = new Float32Array(mesh.tris.length).fill(1);
  for (const res of [64, 128]) {
    for (const pull of [false, true]) {
      const timing: Timing = new Map();
      await buildMud(timing, mesh, res, 0.02, { mud: "views" });
      device.queue.writeBuffer(r.targetVisibility.gpu, 0, visible);
      await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
      await buildSurface(timing, res, 0, pull, pull);
      const got = await check(timing, res);
      // Ściany z rzutów leżą daleko od celu, gdzie pole odległości nie wskazuje strony: kierunek na zewnątrz
      // daje obsadzenie błotka.
      const ok = got.intersections === 0 && got.flipped === 0 && got.binOverflow === 0;
      if (!ok) failures++;
      console.log(`long tube 45°   ${String(res).padStart(4)}  ${pull ? "pull+relax" : "bez dociągania"}  przecięcia ${got.intersections}  odwrócone ${got.flipped}  igły ${got.needles}` + (ok ? "" : "  FAIL"));
    }
  }
}
console.log("\nczęść 4: icosfera na poziomie skinu wokół sfery, co dziesiąty trójkąt odwrócony");
for (const res of [64, 128]) {
  const target = icosphere(0.5, 4);
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, target, res, 0.02);
  const s = Math.max(0.02, 0.6 * h);
  const shell = icosphere(0.5 + s, 3);
  const tris = shell.tris.map((t, k) => (k % 10 === 0 ? ([t[0], t[2], t[1]] as [number, number, number]) : t));
  const want = tris.filter((_, k) => k % 10 === 0).length;
  await uploadFoil(timing, { verts: shell.verts, tris });
  const got = await check(timing, res);
  const ok = got.flipped === want;
  if (!ok) failures++;
  console.log(`${String(res).padStart(4)}  odwrócone GPU ${got.flipped}  oczekiwane ${want}` + (ok ? "" : "  FAIL"));
}
console.log("\nczęść 5: naprawa lokalnego zagięcia (wierzchołek icosfery przesunięty za sąsiada)");
for (const res of [64, 128]) {
  const target = icosphere(0.5, 4);
  const timing: Timing = new Map();
  const { h } = await buildMud(timing, target, res, 0.02);
  const shell = 0.5 + Math.max(0.02, 0.6 * h);
  const base = icosphere(shell, 3);
  const neighbour = base.tris.find((t) => t.includes(0))!.find((k) => k !== 0)!;
  const v = base.verts[0]!;
  const n = base.verts[neighbour]!;
  const moved = [0, 1, 2].map((k) => v[k]! + 1.6 * (n[k]! - v[k]!));
  const scale = shell / Math.hypot(...moved);
  const mesh: Mesh = { verts: base.verts.map((x, k) => (k === 0 ? (moved.map((c) => c * scale) as Vec3) : x)), tris: base.tris };
  const before = expected(mesh).intersections;
  await run(timing, [["clearMesh", (pass) => pass.run(p.clearMesh, { items: 1 })]]);
  await uploadFoil(timing, mesh);
  await run(timing, repairPasses(res));
  const got = await check(timing, res);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const repaired = ((await r.meshStats.readback({ dropIfBusy: false })) as { repaired: number }).repaired;
  const chi = counts.vertCount - counts.edgeCount + counts.triCount;
  const ok = before > 0 && got.intersections === 0 && got.flipped === 0 && chi === 2 && 2 * counts.edgeCount === 3 * counts.triCount && repaired > 0 && repaired < 20;
  if (!ok) failures++;
  console.log(`${String(res).padStart(4)}  przecięcia przed ${before}  po ${got.intersections}  odwrócone po ${got.flipped}  naprawione wierzchołki ${repaired}  χ ${chi}` + (ok ? "" : "  FAIL"));
}
console.log(failures ? `${failures} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failures ? 1 : 0);
