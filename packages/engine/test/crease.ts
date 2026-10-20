// Flipy wzdłuż grani po owijaniu (`creasePasses`), na sześcianie obróconym względem kratki. Wierzchołek folii leży na
// ścianie, gdy tylko jedna współrzędna (w układzie sześcianu) wychodzi poza sześcian, a na grani, gdy dwie albo trzy.
// Krawędź między wierzchołkami dwóch różnych ścian przecina grań na skos (ząb piły); po wyrównaniu takich krawędzi nie
// ma, bo grań biegnie po wierzchołkach grani. Owijanie nie jest deterministyczne, więc przed i po flipach mierzymy na
// tej samej folii.
import { writeFileSync } from "node:fs";
import { CHECK_BIN, CELL_GROUP, LIMITS, PULL_OFFSET, WRAP_EDGE_OFFSET, wideWorkgroups } from "../src/layout";
import { buildMud, buildSurface, collapsePasses, creasePasses, cube, device, mapPasses, median, p, r, run, SAMPLES, wrapPasses, type Timing, type Vec3 } from "./common";

const SKIN = 1e-9;
const SIDE = 1;
const f32 = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]!;

/** Obrót wokół osi `axis` o `angle`: macierz wierszami. */
function rotation(axis: Vec3, angle: number): [Vec3, Vec3, Vec3] {
  const l = Math.hypot(...axis);
  const [x, y, z] = axis.map((c) => c / l) as Vec3;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}
const apply = (m: [Vec3, Vec3, Vec3], v: Vec3): Vec3 => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Vec3;
const applyT = (m: [Vec3, Vec3, Vec3], v: Vec3): Vec3 => [0, 1, 2].map((i) => m[0][i]! * v[0] + m[1][i]! * v[1] + m[2][i]! * v[2]) as Vec3;

const ROT = rotation([1, 2, 3], Number(process.env.CREASE_ANGLE ?? 0.4));

/** Kontrola folii i odczyt siatki w układzie sześcianu. */
async function measure(timing: Timing, res: number, h: number) {
  const bins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
  await run(timing, [
    ["clearCheck", (pass) => pass.run(p.clearCheck, { workgroups: [bins, bins, bins] })],
    ["measureQuality", (pass) => pass.run(p.measureQuality, { indirectBuffer: r.triDispatch })],
    ["countBins", (pass) => pass.run(p.countBins, { indirectBuffer: r.triDispatch })],
    ["scanBins", (pass) => pass.run(p.scanBins, { workgroups: [1, 1, 1] })],
    ["binFoil", (pass) => pass.run(p.binFoil, { indirectBuffer: r.triDispatch })],
    ["intersectFoil", (pass) => pass.run(p.intersectFoil, { workgroups: [bins, bins, bins] })],
    ["checkAdjacency", (pass) => pass.run(p.checkAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["clearFlips", (pass) => pass.run(p.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
    ["linkEdges", (pass) => pass.run(p.linkEdges, { indirectBuffer: r.triDispatch })],
    ["measureFolds", (pass) => pass.run(p.measureFolds, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) })],
  ]);
  const counts = (await r.counts.readback({ dropIfBusy: false })) as { vertCount: number; edgeCount: number; triCount: number };
  const verts = ((await r.verts.readback({ dropIfBusy: false, count: counts.vertCount })) as { pos: Vec3 }[]).map((v) => applyT(ROT, v.pos));
  const tris = ((await r.tris.readback({ dropIfBusy: false, count: counts.triCount })) as { a: number; b: number; c: number }[]).map((t) => [t.a, t.b, t.c]);
  const check = (await r.checkStats.readback({ dropIfBusy: false })) as Record<string, number>;
  const stats = (await r.meshStats.readback({ dropIfBusy: false })) as { flips: number };
  return { verts, tris, chi: counts.vertCount - counts.edgeCount + counts.triCount, check, flips: stats.flips, minQuality: f32(check.minQuality!), ...teeth(verts, tris, h) };
}

/** Ściana wierzchołka (oś·2 + znak) albo −1 na grani i w narożniku. */
function face(v: Vec3, eps: number) {
  const out = [0, 1, 2].filter((i) => Math.abs(v[i]!) > SIDE / 2 + eps);
  if (out.length !== 1) return -1;
  const i = out[0]!;
  return 2 * i + (v[i]! > 0 ? 1 : 0);
}

/**
 * Zęby: krawędzie między wierzchołkami dwóch różnych ścian, ich łączna długość w h i ile z nich ma naprzeciw dwa,
 * jeden albo zero wierzchołków grani (przy dwóch flip daje krawędź grani).
 */
function teeth(verts: Vec3[], tris: number[][], h: number) {
  const faces = verts.map((v) => face(v, 0.02 * h));
  const opposite = new Map<string, number[]>();
  for (const t of tris) for (let s = 0; s < 3; s++) {
    const key = `${Math.min(t[s]!, t[(s + 1) % 3]!)},${Math.max(t[s]!, t[(s + 1) % 3]!)}`;
    opposite.set(key, [...(opposite.get(key) ?? []), t[(s + 2) % 3]!]);
  }
  let count = 0;
  let length = 0;
  let crease = 0;
  const across = [0, 0, 0];
  for (const [key, opp] of opposite) {
    const [a, b] = key.split(",").map(Number) as [number, number];
    const fa = faces[a]!;
    const fb = faces[b]!;
    if (fa < 0 && fb < 0) crease++;
    if (fa < 0 || fb < 0 || fa === fb) continue;
    count++;
    length += Math.hypot(...([0, 1, 2].map((i) => verts[a]![i]! - verts[b]![i]!) as Vec3)) / h;
    across[2 - opp.filter((v) => faces[v]! < 0).length]!++;
  }
  // Podniesienie: p90 wysokości nad ścianą (h) wierzchołków ścian bliżej grani niż h; na offsecie wynosi offset.
  const near = verts.flatMap((v) => {
    const out = v.map((c) => Math.abs(c) - SIDE / 2);
    if (out.filter((x) => x > 0).length !== 1) return [];
    const i = out.findIndex((x) => x > 0);
    const toEdge = Math.min(...[0, 1, 2].filter((j) => j !== i).map((j) => -out[j]!));
    return toEdge < h ? [out[i]! / h] : [];
  }).sort((a, b) => a - b);
  const lift = near[Math.floor(0.9 * near.length)] ?? 0;
  // Płaskość: rozrzut p10–p90 wysokości nad ścianą (h) wierzchołków ścian dalej od grani niż 2 h.
  const far = verts.flatMap((v) => {
    const out = v.map((c) => Math.abs(c) - SIDE / 2).sort((x, y) => y - x);
    return out[0]! > 0 && out[1]! < -2 * h ? [out[0]! / h] : [];
  }).sort((a, b) => a - b);
  const flat = far.length ? far[Math.floor(0.9 * far.length)]! - far[Math.floor(0.1 * far.length)]! : 0;
  return { teeth: count, length, crease, across, lift, flat, onCrease: faces.filter((f) => f < 0).length };
}

function obj(path: string, verts: Vec3[], tris: number[][]) {
  writeFileSync(path, verts.map((v) => `v ${v.join(" ")}`).join("\n") + "\n" + tris.map((t) => `f ${t.map((i) => i + 1).join(" ")}`).join("\n") + "\n");
}

const mesh = (() => {
  const m = cube(SIDE, 48);
  return { verts: m.verts.map((v) => apply(ROT, v)), tris: m.tris };
})();
const dump = process.env.CREASE_OBJ;

// Tryby: owijanie albo dociąganie do najbliższego punktu (z relaksacją i flipami spłaszczonych trójkątów, jak w GUI
// bez wrap); offset jak domyślny i jak w GUI. Podniesienie w tabeli to nadwyżka ponad offset.
const MODES = (process.env.CREASE_MODES ?? `wrap:${PULL_OFFSET},wrap:0.1,wrap:0.05,pull:${PULL_OFFSET},pull:0.1`).split(",").map((s) => { const [mode, offset, edge] = s.split(":"); return [mode as "wrap" | "pull" | "map", Number(offset), edge === "e"] as const; });
console.log(`sześcian a${SIDE} obrócony o ${process.env.CREASE_ANGLE ?? 0.4} rad wokół (1, 2, 3); mediana z ${SAMPLES}`);
console.log("res  tryb  offset flipy     V  na grani  zęby (2/1/0 grani naprzeciw)  dł. h  p90 podn.  płask.  >60° >90°  przecięcia odwr.  min q  χ  flipy");
for (const res of (process.env.CREASE_RES ?? "16").split(",").map(Number)) {
  for (const [mode, offset, edge] of MODES) {
    const rows: Record<string, Awaited<ReturnType<typeof measure>>[]> = { bez: [], grań: [] };
    for (let sample = 0; sample < SAMPLES; sample++) {
      const timing: Timing = new Map();
      const { h } = await buildMud(timing, mesh, res, SKIN, { pullOffset: offset, pullEdge: edge ? WRAP_EDGE_OFFSET : 0 });
      device.queue.writeBuffer(r.targetVisibility.gpu, 0, new Float32Array(mesh.tris.length).fill(1));
      await run(timing, [["splatNearest", (pass) => pass.run(p.splatNearest, { workgroups: wideWorkgroups(mesh.tris.length) })]]);
      if (mode === "wrap" || mode === "map") {
        await buildSurface(timing, res);
        await run(timing, mode === "wrap" ? wrapPasses() : mapPasses());
        if (mode === "map" && process.env.CREASE_COLLAPSE) await run(timing, collapsePasses());
      } else await buildSurface(timing, res, 0, true, true, true);
      rows.bez!.push(await measure(timing, res, h));
      await run(timing, creasePasses());
      rows.grań!.push(await measure(timing, res, h));
      if (dump && sample === 0) {
        obj(`${dump}/crease${res}-${mode}${offset}${edge ? "e" : ""}-bez.obj`, rows.bez![0]!.verts, rows.bez![0]!.tris);
        obj(`${dump}/crease${res}-${mode}${offset}${edge ? "e" : ""}-gran.obj`, rows.grań![0]!.verts, rows.grań![0]!.tris);
      }
    }
    for (const [name, list] of Object.entries(rows)) {
      const m = (f: (s: (typeof list)[number]) => number) => median(list.map(f));
      const flips = name === "bez" ? 0 : median(list.map((s, k) => s.flips - rows.bez![k]!.flips));
      console.log(
        `${String(res).padStart(3)}  ${mode}${edge ? "+e" : "  "}  ${offset.toFixed(2)}  ${name.padEnd(5)} ${String(m((s) => s.verts.length)).padStart(5)} ${String(m((s) => s.onCrease)).padStart(9)} ` +
          `${String(m((s) => s.teeth)).padStart(5)} (${m((s) => s.across[0]!)}/${m((s) => s.across[1]!)}/${m((s) => s.across[2]!)})`.padEnd(30) +
          `${m((s) => s.length).toFixed(1).padStart(6)} ${(m((s) => s.lift) - offset).toFixed(2).padStart(10)} ${m((s) => s.flat).toFixed(3).padStart(7)} ${String(m((s) => s.check.folds!)).padStart(5)} ${String(m((s) => s.check.sharpFolds!)).padStart(4)} ` +
          `${String(m((s) => s.check.intersections!)).padStart(11)} ${String(m((s) => s.check.flipped!)).padStart(5)} ${m((s) => s.minQuality).toFixed(3)} ${String(m((s) => s.chi)).padStart(2)} ${String(flips).padStart(6)}`,
      );
    }
  }
}
process.exit(0);
