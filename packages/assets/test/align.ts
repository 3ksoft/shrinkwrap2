// Wyrównanie siatki obrazu do sylwetki celu (`alignMesh`) na maskach o znanym wyniku, siatka 1024².
// Tożsamość: obraz i cel to ten sam dysk, wierzchołki stoją: najwyżej o tolerancję uproszczenia obrysu (0.75 px)
// i ćwierć piksela, bo brzeg siatki dochodzi do krawędzi pikseli maski. Dysk powiększony o 6 %, elipsa
// (osie ×1.15 i ×0.95) i przesunięcie o 20 px: po wyrównaniu pole celu poza siatką i siatki poza celem najwyżej 1 %,
// bez trójkątów odwróconych. Rozciągnięcie promieniowe w pasach promienia przy dysku to pomiar: idealnie wszędzie ×1.06
// (więzy krawędzi i pól trzymają rozmiar trójkątów, więc mogłoby zostać przy brzegu; wychodzi ×1.056–1.058 w każdym pasie).
// Przepływ (`refineByFlow`, RAFT na GPU przez uv): ta sama sylwetka, a pas w teksturze celu niżej o SHIFT px, w innych
// barwach i rozmyty. Środek pasa w wypieczonym obrazie ma wylądować na środku pasa tekstury, obrys zostać na celu.
import { bitmapToPolygons, meshFromMask } from "../mesh2d";
import { alignMesh, bakeRgba, baseRelief, coverage, formatFlow, rasterize, refineByFlow, regularizeFlow, symmetryAxis } from "../align";

const S = 1024;
const ellipse = (cx: number, cy: number, a: number, b: number) => {
  const m = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (((x + 0.5 - cx) / a) ** 2 + ((y + 0.5 - cy) / b) ** 2 <= 1) m[y * S + x] = 1;
  return m;
};
const R = 200;
const image = ellipse(512, 512, R, R);
let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failed++;
};
for (const c of [
  { name: "tożsamość", target: image },
  { name: "dysk ×1.06", target: ellipse(512, 512, 1.06 * R, 1.06 * R), scale: 1.06 },
  { name: "elipsa ×1.15 / ×0.95", target: ellipse(512, 512, 1.15 * R, 0.95 * R) },
  { name: "przesunięcie 20 px", target: ellipse(532, 512, R, R) },
]) {
  const t0 = performance.now();
  const a = alignMesh(image, c.target, S, S);
  const mask = new Uint8Array(S * S);
  rasterize(a.x, a.indices, S, S, mask);
  const cov = coverage(mask, c.target);
  const moved = Math.max(...a.x.map((p, i) => Math.hypot(p.x - a.rest[i]!.x, p.y - a.rest[i]!.y)));
  const ok = cov.onlyTarget <= 0.01 && cov.onlyImage <= 0.01 && a.flipped === 0 && (c.target !== image || moved <= 1);
  check(ok, `${c.name}: pole celu poza siatką ${(100 * cov.onlyTarget).toFixed(2)} %, siatki poza celem ${(100 * cov.onlyImage).toFixed(2)} %, odwrócone ${a.flipped}, największe przesunięcie ${moved.toFixed(2)} px, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  if (c.scale) {
    // Rozciągnięcie promieniowe w pasach promienia przed odkształceniem.
    const bands = [0, 0.25, 0.5, 0.75, 1.01].map((f) => f * R);
    const parts = bands.slice(0, -1).map((lo, k) => {
      const ratios = a.rest.flatMap((p, i) => {
        const r0 = Math.hypot(p.x - 512, p.y - 512);
        return r0 >= Math.max(lo, 10) && r0 < bands[k + 1]! ? [Math.hypot(a.x[i]!.x - 512, a.x[i]!.y - 512) / r0] : [];
      });
      return `${(lo / R).toFixed(2)}–${(bands[k + 1]! / R).toFixed(2)} r: ×${(ratios.reduce((s, v) => s + v, 0) / ratios.length).toFixed(4)}`;
    });
    console.log(`     rozciągnięcie promieniowe (idealnie ×${c.scale}): ${parts.join(", ")}`);
  }
}
{
  // Obraz: wzór na całym dysku (bez niego RAFT nie ma czego się trzymać) i ciemny pas. Tekstura: ten sam obraz
  // przesunięty w dół polem d(y) = SHIFT · exp(−((y − środek pasa) / WIDTH)²), w innych barwach i z miękkim brzegiem pasa.
  const SHIFT = 12;
  const WIDTH = 80;
  const [stripe, band] = [470, 20];
  const mid = stripe + band / 2;
  const shade = (x: number, y: number, edge: number) => {
    const pattern = 20 * Math.sin(x / 7) * Math.sin(y / 9);
    const inStripe = edge > 0 ? Math.min(1, Math.max(0, Math.min(y - stripe, stripe + band - y) / edge + 0.5)) : Number(y >= stripe && y < stripe + band);
    return { pattern, inStripe };
  };
  const paint = (displace: (y: number) => number, body: number[], dark: number[], edge: number) => {
    const out = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (!image[y * S + x]) continue;
        const { pattern, inStripe } = shade(x + 0.5, y + 0.5 - displace(y + 0.5), edge);
        out.set([0, 1, 2].map((c) => Math.round(body[c]! + pattern + inStripe * (dark[c]! - body[c]!))).concat(255), 4 * (y * S + x));
      }
    }
    return out;
  };
  const source = paint(() => 0, [200, 180, 150], [70, 50, 40], 0);
  const texture = paint((y) => SHIFT * Math.exp(-(((y - mid) / WIDTH) ** 2)), [170, 160, 140], [90, 70, 60], 4);
  const t0 = performance.now();
  const flows: string[] = [];
  let scale = 1;
  const a = refineByFlow(image, image, S, S, alignMesh(image, image, S, S), Float32Array.from(source), S, S, texture, (round, _, stats) => { flows.push(`${round}: ${formatFlow(stats)}`); scale = Math.min(scale, stats.scale); });
  // Środek pasa w kolumnach środka dysku: średnia wiersza ważona ciemnieniem ponad wzór, mediana po kolumnach. Wzór
  // w pasie przesuwa średnią, więc przesunięcie liczy się względem środka pasa w obrazie źródłowym tą samą miarą.
  const stripeCenter = (img: ArrayLike<number>) => {
    const centers: number[] = [];
    for (let x = 412; x < 612; x++) {
      let [sum, weight] = [0, 0];
      for (let y = stripe - 30; y < stripe + band + SHIFT + 30; y++) {
        const dark = Math.max(0, 150 - img[4 * (y * S + x)]!);
        sum += dark * (y + 0.5); weight += dark;
      }
      centers.push(sum / weight);
    }
    centers.sort((p, q) => p - q);
    return centers[centers.length >> 1]!;
  };
  const before = stripeCenter(source);
  const center = stripeCenter(bakeRgba(a, S, S, Float32Array.from(source), S, S));
  // Punkt źródła y trafia do y' z y' − d(y') = y: przy środku pasa d ≈ SHIFT · exp(−(SHIFT / WIDTH)²).
  let expected = before + SHIFT;
  for (let k = 0; k < 20; k++) expected = before + SHIFT * Math.exp(-(((expected - mid) / WIDTH) ** 2));
  const mask = new Uint8Array(S * S);
  rasterize(a.x, a.indices, S, S, mask);
  const cov = coverage(mask, image);
  // Rozmycie przepływu (6 px) skraca przesunięcie o ok. 0.4 px; przy braku pamięci GPU flow.py liczy w połowie
  // rozdzielczości i pas przesuwa się o ok. 2.3 px za mało.
  const tolerance = scale < 1 ? 2.5 : 2;
  check(Math.abs(center - expected) <= tolerance && cov.onlyTarget <= 0.01 && cov.onlyImage <= 0.01 && a.flipped === 0,
    `przepływ, pas niżej o ${SHIFT} px: środek pasa ${center.toFixed(2)} (oczekiwany ${expected.toFixed(2)} ± ${tolerance}, przed ${before.toFixed(2)}, przepływ w ${scale} rozdzielczości), pole celu poza siatką ${(100 * cov.onlyTarget).toFixed(2)} %, siatki poza celem ${(100 * cov.onlyImage).toFixed(2)} %, odwrócone ${a.flipped}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const line of flows) console.log(`     runda ${line}`);
}
{
  // Oś symetrii: elipsa ze środkiem w x = 300.5 (granica pikseli) daje kolumnę 300.5. Odbicie: pole symetryczne
  // F = (s · (x − a), t · y) zostaje, a szum parzysty względem osi w składowej x (N(2a − x) = N(x)) znika dokładnie.
  // Rozmycie: pole stałe zostaje stałe (do brzegu ważności).
  const [w, h] = [600, 200];
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (((x + 0.5 - 300.5) / 150) ** 2 + ((y + 0.5 - 100) / 80) ** 2 <= 1) mask[y * w + x] = 1;
  const axis = symmetryAxis(mask, w, h);
  check(axis === 300.5, `oś symetrii elipsy: kolumna ${axis} (oczekiwana 300.5)`);
  const plane = w * h;
  const flow = new Float32Array(3 * plane);
  const truth = (x: number, y: number) => [0.02 * (x + 0.5 - axis), 0.01 * (y + 0.5)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (!mask[k]) continue;
      const noise = 3 * Math.sin(Math.abs(x + 0.5 - axis) / 5) * Math.cos(y / 7);
      const [fx, fy] = truth(x, y);
      [flow[k], flow[plane + k], flow[2 * plane + k]] = [fx! + noise, fy!, 1];
    }
  }
  const sym = regularizeFlow(flow, w, h, axis, 0);
  let worst = 0;
  for (let k = 0; k < plane; k++) if (sym[2 * plane + k]) { const [fx, fy] = truth(k % w, Math.floor(k / w)); worst = Math.max(worst, Math.abs(sym[k]! - fx!), Math.abs(sym[plane + k]! - fy!)); }
  check(worst < 1e-4, `odbicie przepływu: pole symetryczne zostaje, szum parzysty znika (błąd ${worst.toExponential(1)} px)`);
  const constant = new Float32Array(3 * plane);
  for (let k = 0; k < plane; k++) if (mask[k]) [constant[k], constant[plane + k], constant[2 * plane + k]] = [2, -1, 1];
  const blurred = regularizeFlow(constant, w, h, null, 6);
  let drift = 0;
  for (let k = 0; k < plane; k++) if (blurred[2 * plane + k]) drift = Math.max(drift, Math.abs(blurred[k]! - 2), Math.abs(blurred[plane + k]! + 1));
  check(drift < 1e-4, `rozmycie przepływu: pole stałe zostaje (błąd ${drift.toExponential(1)} px)`);
}
{
  // Obrysy przy stykach po przekątnej: dysk z szachownicą 2 × 2 px na brzegu (pasma włosów). Suma pól obrysów
  // (zewnętrzne dodatnie, dziury ujemne) to liczba pełnych pikseli, a siatka maski pokrywa środek dysku.
  const [w, h] = [400, 400];
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x + 0.5 - 200, y + 0.5 - 200);
      if (r < 120 || (r < 150 && (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0)) mask[y * w + x] = 1;
    }
  }
  const area = (ring: { x: number; y: number }[]) => ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]!; return sum + p.x * q.y - q.x * p.y; }, 0) / 2;
  const rings = bitmapToPolygons(mask, w, h);
  const total = rings.reduce((sum, ring) => sum + area(ring), 0);
  const pixels = mask.reduce((sum, v) => sum + v, 0);
  const mesh = meshFromMask(mask, w, h, 6, 0.75);
  const covered = new Uint8Array(w * h);
  rasterize(mesh.points, mesh.indices, w, h, covered);
  let missing = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x + 0.5 - 200, y + 0.5 - 200) < 118 && !covered[y * w + x]) missing++;
  check(total === pixels && missing <= 5, `obrysy przy stykach po przekątnej: ${rings.length} obrysów, pole ${total} = ${pixels} pikseli, środek dysku poza siatką ${missing} px`);
}
{
  // Relief nad płaszczyzną bazową: pochylony front 100 + 30 x + 10 y (x, y w szerokościach) na 60 % prostokąta, garb
  // +20 na 15 %, nogi −40 pod frontem na 10 %, przesłaniacz +5…+65 (gradient) na reszcie, tło NaN. Relief: garb 20,
  // gradient swój, front i nogi 0.
  const [w, h] = [300, 200];
  const depth = new Float32Array(w * h).fill(Number.NaN);
  const expected = new Float32Array(w * h).fill(Number.NaN);
  for (let y = 20; y < 180; y++) {
    for (let x = 20; x < 280; x++) {
      const k = y * w + x;
      const base = 100 + (30 * x) / w + (10 * y) / w;
      const extra = x >= 200 && y < 100 ? 20 : y >= 164 ? -40 : x >= 250 ? 5 + (60 * (y - 20)) / 160 : 0;
      depth[k] = base + extra;
      expected[k] = Math.max(0, extra);
    }
  }
  const relief = baseRelief(depth, w);
  let worst = 0;
  for (let k = 0; k < w * h; k++) worst = Math.max(worst, Number.isNaN(expected[k]!) ? (Number.isNaN(relief[k]!) ? 0 : Infinity) : Math.abs(relief[k]! - expected[k]!));
  check(worst < 1e-3, `relief nad płaszczyzną bazową: garb 20, nogi 0, front 0 (błąd ${worst.toExponential(1)})`);
}
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
