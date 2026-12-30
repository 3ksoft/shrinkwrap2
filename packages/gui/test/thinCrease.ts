// Flipy wzdłuż grani (`proposeCrease`) na częściach cieńszych od kratki: res 32, ścieżka GUI z ustawieniami ze zgłoszenia
// (rzeźbienie liniami z kopaniem, owijanie, dociąganie 0, bez naprawy). Folia owinięta wokół pręta grubości 0.4 h ma na
// nim wypukłe krawędzie zgięte o 140–170°, a dwa trójkąty takiej krawędzi leżą po dwóch stronach pręta. Flip takiej
// krawędzi kładzie przekątną pod prętem i wycina w folii ząbki, więc `CREASE_FOLD` nie dopuszcza flipu krawędzi wypukłej
// zgiętej o więcej niż 60°.
// Pręt 0.4 h × 0.4 h i płyta grubości 0.4 h: prostopadłościan jest wypukły, a folia przy dociąganiu 0 leży na nim, więc
// spod folii wychodzą tylko narożniki ścięte cięciwą (0.04 h); najgłębszy punkt celu poza folią (mediana z 3 budów) do
// 0.1 h. Bez warunku pręt wychodzi spod folii o 0.16 h, płyta o 0.18 h.
// Pistolet ze zgłoszenia (7_atompistol, pręt na górze: |x| < 0.03, y > 0.715, z 0.3–0.69): flipy grani nie wyciągają
// pręta spod folii głębiej niż samo owijanie (do 0.02 h). Bez warunku pręt wychodzi o 0.31 h zamiast 0.18 h.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { cube } from "../../engine/test/shapes";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const RES = 32;
const RUNS = 3;
const h = 2 / (RES - 8);
/** Procent rozmiaru modelu (2) w h, jak w GUI. */
const pctToH = (pct: number) => ((pct / 100) * 2) / h;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1]!;

const sw = await createEngine();
sw.setMud("views");
sw.setNarrow(true);
sw.setAdaptive(true);
sw.setWrap(true);
sw.setPullEdge(false);
sw.setStrain(true);
sw.setMap(true);
sw.setMembrane(true);
sw.setHold(false);
sw.setRelax(true);
sw.setCollapse(true);
sw.setRepair(0);
sw.setSimplify(true);
sw.setFlip(true);
sw.setFaceBias(0);
sw.setPull(0);
sw.setAdaptTolerance(0);
sw.setMinFeature(0);
sw.setTunnel(0);
sw.setCarveDepth(pctToH(25));
sw.setSmooth(Math.round(pctToH(6)));
sw.setVisibilityThreshold(0);
sw.setCut(null);

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

/** Najbliższy punkt trójkąta (Ericson, Real-Time Collision Detection 5.1.5). */
function closest(p: number[], a: number[], b: number[], c: number[]): number[] {
  const sub = (u: number[], v: number[]) => u.map((x, i) => x - v[i]!);
  const dot = (u: number[], v: number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return a.map((x, i) => x + (d1 / (d1 - d3)) * ab[i]!);
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return a.map((x, i) => x + (d2 / (d2 - d6)) * ac[i]!);
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return b.map((x, i) => x + ((d4 - d3) / (d4 - d3 + (d5 - d6))) * (c[i]! - x));
  const denom = 1 / (va + vb + vc);
  return a.map((x, i) => x + ab[i]! * vb * denom + ac[i]! * vc * denom);
}

/** Najgłębszy z punktów poza folią w h: parzystość przecięć promienia +x i odległość do najbliższego trójkąta folii. */
async function deepestOutside(points: number[][]) {
  const { positions, indices } = await sw.readFoil();
  const P = (k: number) => [positions[3 * k]!, positions[3 * k + 1]!, positions[3 * k + 2]!];
  const tris = Array.from({ length: indices.length / 3 }, (_, f) => [P(indices[3 * f]!), P(indices[3 * f + 1]!), P(indices[3 * f + 2]!)] as const);
  let worst = 0;
  for (const p of points) {
    // Przesunięcie promienia z dala od krawędzi i wierzchołków folii.
    const y = p[1]! + 1.234e-7;
    const z = p[2]! + 2.345e-7;
    let crossings = 0;
    for (const [a, b, c] of tris) {
      const d = (b[1]! - a[1]!) * (c[2]! - a[2]!) - (c[1]! - a[1]!) * (b[2]! - a[2]!);
      if (d === 0) continue;
      const u = ((y - a[1]!) * (c[2]! - a[2]!) - (c[1]! - a[1]!) * (z - a[2]!)) / d;
      const v = ((b[1]! - a[1]!) * (z - a[2]!) - (y - a[1]!) * (b[2]! - a[2]!)) / d;
      if (u >= 0 && v >= 0 && u + v <= 1 && a[0]! + u * (b[0]! - a[0]!) + v * (c[0]! - a[0]!) > p[0]!) crossings++;
    }
    if (crossings % 2 === 1) continue;
    let best = Infinity;
    for (const [a, b, c] of tris) best = Math.min(best, Math.hypot(...closest(p, a, b, c).map((x, i) => x - p[i]!)));
    worst = Math.max(worst, best / h);
  }
  return worst;
}

const t = 0.4 * h;
sw.setCrease(true);
for (const [name, size] of [["pręt 0.4 h × 0.4 h × 1.4", [t, t, 1.4]], ["płyta 0.4 h × 1 × 1.4", [t, 1, 1.4]]] as const) {
  // Ściany podzielone co ~0.25 h: splat odległości przechodzi po całym prostopadłościanie trójkąta.
  const box = cube(1, Math.ceil(Math.max(...size) / (0.25 * h)));
  const points = box.verts.map((v) => v.map((x, i) => x * size[i]!));
  sw.loadTarget({ positions: Float32Array.from(points.flat()), indices: Uint32Array.from(box.tris.flat()) });
  await sw.analyzeTarget();
  const depths: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    await sw.buildFoil(RES);
    depths.push(await deepestOutside(points));
  }
  check(median(depths) <= 0.1,`${name} przy ${RES}: najgłębszy punkt celu poza folią ${median(depths).toFixed(2)} h (${depths.map((d) => d.toFixed(2)).join(", ")})`);
}

{
  const name = "slanprops/7_atompistol.ply";
  const file = resolve(import.meta.dir, "../public/models", name);
  const target = parseModel(file, readFileSync(file).buffer as ArrayBuffer);
  sw.loadTarget(target);
  await sw.analyzeTarget();
  const rod: number[][] = [];
  for (let i = 0; i < target.positions.length / 3; i += 4) {
    const p = [target.positions[3 * i]!, target.positions[3 * i + 1]!, target.positions[3 * i + 2]!];
    if (Math.abs(p[0]!) < 0.03 && p[1]! > 0.715 && p[2]! > 0.3 && p[2]! < 0.69) rod.push(p);
  }
  const depth = async (crease: boolean) => {
    sw.setCrease(crease);
    const depths: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      await sw.buildFoil(RES);
      depths.push(await deepestOutside(rod));
    }
    return median(depths);
  };
  const wrapped = await depth(false);
  const creased = await depth(true);
  check(creased <= wrapped + 0.02, `${name} przy ${RES}, pręt (${rod.length} punktów): najgłębiej poza folią ${creased.toFixed(2)} h z flipami grani, ${wrapped.toFixed(2)} h bez nich`);
}

sw.device.destroy();
if (failures.length > 0) process.exit(1);
