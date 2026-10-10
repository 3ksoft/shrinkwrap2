// Arkusz rzutów z generatora (przód, tył, bok) jako tekstura celu. Opis w `<model>.sheet.json` obok
// modelu (`packages/assets/sheet-spec.ts`): obraz arkusza, kierunek kamery każdego rzutu (od modelu do
// kamery, glTF: przód +Z), obwiednia sylwetki w pikselach (x, y, szerokość, wysokość) i kotwica pozioma.
// Rzut jest ortograficzny, więc dopasowanie to skala z wysokości modelu do wysokości sylwetki, spód do
// spodu, a w poziomie kotwica do kotwicy: średnia kolumna sylwetki w dolnej połowie (biodra i nogi,
// poniżej rąk) ↔ średnie u wierzchołków modelu z tego samego pasa wysokości. Środki obwiedni wyznaczają
// rozłożone ręce, które w modelu i na obrazie leżą inaczej.

export type Vec3 = [number, number, number];

export interface SheetSpec {
  image: string;
  views: { name: string; camera: Vec3; rect: [number, number, number, number]; anchor?: number }[];
}

/** Rekord `SheetView`: baza rzutu i odwzorowanie płaszczyzny rzutu na piksele arkusza. */
export interface SheetViewRecord {
  right: Vec3;
  scale: number;
  forward: Vec3;
  enabled: number;
  pixel: [number, number];
  plane: [number, number];
}

export const SHEET_VIEWS = 3;
export const DISABLED: SheetViewRecord = { right: [1, 0, 0], scale: 0, forward: [0, 0, -1], enabled: 0, pixel: [0, 0], plane: [0, 0] };

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Dopasowanie rzutów do modelu: `positions` to model w [-1, 1]³ (Y w górę). */
export function registerSheet(positions: Float32Array, spec: SheetSpec): SheetViewRecord[] {
  return Array.from({ length: SHEET_VIEWS }, (_, k) => {
    const view = spec.views[k];
    if (!view) return DISABLED;
    const l = Math.hypot(...view.camera);
    const forward: Vec3 = [-view.camera[0] / l, -view.camera[1] / l, -view.camera[2] / l];
    const r = cross(forward, [0, 1, 0]);
    const rl = Math.hypot(...r);
    const right: Vec3 = [r[0] / rl, r[1] / rl, r[2] / rl];
    let uMin = Infinity;
    let uMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const u = dot([positions[i]!, positions[i + 1]!, positions[i + 2]!], right);
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
      yMin = Math.min(yMin, positions[i + 1]!);
      yMax = Math.max(yMax, positions[i + 1]!);
    }
    // Pas 10–50 % wysokości od dołu to na obrazie wiersze 50–90 % od góry sylwetki.
    let sum = 0;
    let n = 0;
    const [lo, hi] = [yMin + 0.1 * (yMax - yMin), yMin + 0.5 * (yMax - yMin)];
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i + 1]! < lo || positions[i + 1]! > hi) continue;
      sum += dot([positions[i]!, positions[i + 1]!, positions[i + 2]!], right);
      n++;
    }
    const [x, y, w, h] = view.rect;
    const anchored = view.anchor !== undefined && n > 0;
    return {
      right,
      scale: h / (yMax - yMin),
      forward,
      enabled: 1,
      pixel: [anchored ? view.anchor! : x + w / 2, y + h],
      plane: [anchored ? sum / n : (uMin + uMax) / 2, yMin],
    };
  });
}
