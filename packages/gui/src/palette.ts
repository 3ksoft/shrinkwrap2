// Paleta ze starego projektu (renderCommon.wgsl), jedna definicja dla modelu i wykresu: kod WGSL
// renderera powstaje z tych samych stałych co funkcje TS dla HUD. Rozjazd dwóch kopii wygląda
// jak błąd danych, a jest błędem kopii.
import { COVER_HIST_LOG2 } from "@shrinkwrap/engine";

export type Rgb = [number, number, number];

/** Brak pomiaru. */
export const UNKNOWN: Rgb = [0.25, 0.25, 0.25];
/** Cel głębiej pod folią niż pas pomiaru odległości. */
export const DEEP: Rgb = [0.6, 0.2, 0.75];
/** Odległość od celu do folii ponad skin, przy której kolor dochodzi do czerwieni, w h. */
export const GAP_COLOR_H = 4;
/** Jasność strony poniżej progu: ta sama skala barw, przygaszona. */
export const BELOW = 0.45;
/** Kontrola folii; trójkąt z kilkoma wadami ma kolor ostatniej z listy: igła, samoprzecięcie, odwrócony. */
export const CHECK_OK: Rgb = [0.55, 0.58, 0.62];
export const NEEDLE: Rgb = [1, 0.6, 0.15];
export const INTERSECTION: Rgb = [0.95, 0.15, 0.15];
export const FLIPPED: Rgb = [0.65, 0.25, 0.85];
/** Pokrycie folii na skali log₂ w [−COVER_HIST_LOG2, COVER_HIST_LOG2]: mało celu pod trójkątem, tyle co trójkąt, dużo. */
export const COVER_LOW: Rgb = [0.2, 0.45, 0.95];
export const COVER_ONE: Rgb = [0.62, 0.64, 0.68];
export const COVER_HIGH: Rgb = [0.95, 0.25, 0.2];

/**
 * Niezgodność głębi rzutu ze znakiem w tolerancjach, pełny kolor od DEPTH_COLOR_TOL: obraz bliżej niż widoczna powierzchnia
 * celu czerwony (pasmo włosów przed czołem), dalej niebieski (model ma coś przed obrazem, np. niższe rondo), zgodne zielone,
 * żeby nie myliło się z szarym „bez rzutu”.
 */
export const DEPTH_NEAR: Rgb = [0.95, 0.25, 0.2];
export const DEPTH_FAR: Rgb = [0.2, 0.45, 0.95];
export const DEPTH_MATCH: Rgb = [0.35, 0.8, 0.45];
export const DEPTH_COLOR_TOL = 2;

export function depthColor(signed: number): Rgb {
  const t = Math.min(Math.max(signed / DEPTH_COLOR_TOL, -1), 1);
  const [end, s] = t < 0 ? [DEPTH_FAR, -t] : [DEPTH_NEAR, t];
  return DEPTH_MATCH.map((x, k) => x + (end[k]! - x) * s) as Rgb;
}

/** Kolor pokrycia (pole celu / pole trójkąta folii); 0 jak najmniejsze. */
export function coverColor(ratio: number): Rgb {
  const t = ratio > 0 ? Math.min(Math.max(Math.log2(ratio) / COVER_HIST_LOG2, -1), 1) : -1;
  const [end, s] = t < 0 ? [COVER_LOW, -t] : [COVER_HIGH, t];
  return COVER_ONE.map((x, k) => x + (end[k]! - x) * s) as Rgb;
}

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

/** Flagi z foilCheck: 1 samoprzecięcie, 2 igła, 4 odwrócony. */
fn checkColor(flags: u32) -> vec3f {
    var c = ${vec(CHECK_OK)};
    if ((flags & 2u) != 0u) { c = ${vec(NEEDLE)}; }
    if ((flags & 1u) != 0u) { c = ${vec(INTERSECTION)}; }
    if ((flags & 4u) != 0u) { c = ${vec(FLIPPED)}; }
    return c;
}

fn depthColor(signed: f32) -> vec3f {
    let t = clamp(signed / ${DEPTH_COLOR_TOL.toFixed(1)}, -1.0, 1.0);
    return select(mix(${vec(DEPTH_MATCH)}, ${vec(DEPTH_NEAR)}, t), mix(${vec(DEPTH_MATCH)}, ${vec(DEPTH_FAR)}, -t), t < 0.0);
}

fn coverColor(ratio: f32) -> vec3f {
    let t = select(-1.0, clamp(log2(ratio) / ${COVER_HIST_LOG2.toFixed(1)}, -1.0, 1.0), ratio > 0.0);
    return select(mix(${vec(COVER_ONE)}, ${vec(COVER_HIGH)}, t), mix(${vec(COVER_ONE)}, ${vec(COVER_LOW)}, -t), t < 0.0);
}

fn visibilityColor(v: f32, threshold: f32, maxV: f32) -> vec3f {
    if (v < 0.0) { return ${vec(UNKNOWN)}; }
    return heat(v / maxV) * select(1.0, ${BELOW}, v < threshold);
}
`;
