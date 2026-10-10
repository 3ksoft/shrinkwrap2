// Paleta ze starego projektu (renderCommon.wgsl), jedna definicja dla modelu i wykresu: kod WGSL
// renderera powstaje z tych samych stałych co funkcje TS dla HUD. Rozjazd dwóch kopii wygląda
// jak błąd danych, a jest błędem kopii.

export type Rgb = [number, number, number];

/** Brak pomiaru. */
export const UNKNOWN: Rgb = [0.25, 0.25, 0.25];
/** Cel głębiej pod folią niż pas pomiaru odległości. */
export const DEEP: Rgb = [0.6, 0.2, 0.75];
/** Odległość od celu do folii ponad skin, przy której kolor dochodzi do czerwieni, w h. */
export const GAP_COLOR_H = 4;
/** Jasność strony poniżej progu: ta sama skala barw, przygaszona. */
export const BELOW = 0.45;

/** Turbo-podobna: niebieski przy zerze, przez zielony, czerwony przy jedynce. */
export function heat(t: number): Rgb {
  const x = Math.min(Math.max(t, 0), 1);
  const c = (k: number) => Math.min(Math.max(1.5 - Math.abs(4 * x - k), 0), 1);
  return [c(3), c(2), c(1)];
}

/** Widoczność na skali [0, max] w `heat`; poniżej progu przygaszona, brak pomiaru szary. */
export function visibilityColor(v: number, threshold: number, max: number): Rgb {
  if (v < 0) return UNKNOWN;
  const c = heat(v / max);
  return v < threshold ? (c.map((x) => BELOW * x) as Rgb) : c;
}

export const css = ([r, g, b]: Rgb) => `rgb(${Math.round(255 * r)}, ${Math.round(255 * g)}, ${Math.round(255 * b)})`;

const vec = ([r, g, b]: Rgb) => `vec3f(${r}, ${g}, ${b})`;

/** Te same funkcje w WGSL dla renderera. */
export const PALETTE_WGSL = /* wgsl */ `
fn heat(t: f32) -> vec3f {
    let x = clamp(t, 0.0, 1.0);
    return clamp(vec3f(1.5 - abs(4.0 * x - 3.0), 1.5 - abs(4.0 * x - 2.0), 1.5 - abs(4.0 * x - 1.0)), vec3f(0.0), vec3f(1.0));
}

/** Odległość od celu do folii ponad skin w h na skali [0, GAP_COLOR_H]; nieosiągnięte (głębiej niż pas) fioletowe. */
fn gapColor(d: f32, s: f32, h: f32) -> vec3f {
    if (d < 0.0) { return ${vec(DEEP)}; }
    return heat((d - s) / (${GAP_COLOR_H} * h));
}

fn visibilityColor(v: f32, threshold: f32, maxV: f32) -> vec3f {
    if (v < 0.0) { return ${vec(UNKNOWN)}; }
    return heat(v / maxV) * select(1.0, ${BELOW}, v < threshold);
}
`;
