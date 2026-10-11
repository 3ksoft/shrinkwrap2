// Wyrównanie siatki obrazu do sylwetki celu (`alignMesh`) na maskach o znanym wyniku, siatka 1024².
// Tożsamość: obraz i cel to ten sam dysk, wierzchołki stoją: najwyżej o tolerancję uproszczenia obrysu (0.75 px)
// i ćwierć piksela, bo brzeg siatki dochodzi do krawędzi pikseli maski. Dysk powiększony o 6 %, elipsa
// (osie ×1.15 i ×0.95) i przesunięcie o 20 px: po wyrównaniu pole celu poza siatką i siatki poza celem najwyżej 1 %,
// bez trójkątów odwróconych. Rozciągnięcie promieniowe w pasach promienia przy dysku to pomiar: idealnie wszędzie ×1.06
// (więzy krawędzi i pól trzymają rozmiar trójkątów, więc mogłoby zostać przy brzegu; wychodzi ×1.056–1.058 w każdym pasie).
import { alignMesh, coverage, rasterize } from "../align";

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
console.log(failed ? `${failed} przypadków nie przeszło` : "wszystko przeszło");
process.exit(failed ? 1 : 0);
