/**
 * Barwa obrazu rzutu z tekstury celu (`toneToTexture`, ostatni krok `align.ts`): w OKLab niskie częstotliwości L, a, b
 * obrazu zastąpione niskimi częstotliwościami tekstury Trellisa w tym samym rzucie (`renderTexture`), wysokie zostają
 * z obrazu. Tekstura jest albedo bez światła i to ją folia pokazuje poza rzutem, więc z obrazu znika resztka cieniowania,
 * a ton na brzegu rzutu zgadza się z teksturą obok. Przesunięcie liczy się w siatce pracy: różnica rozmyć gaussem SIGMA
 * w maskach (wnętrze obrazu i jego część z teksturą), ważona pokryciem wnętrza teksturą (pełna od połowy pokrycia),
 * i idzie do obrazu w pełnej rozdzielczości dwuliniowo.
 * Brzeg: piksele o alfie poniżej OPAQUE mają w barwie tło (szare z BiRefNetu, a po `bake` to, co leżało pod
 * przezroczystymi pikselami), a GUI kryje rzutem od alfy 0.6, więc rozciągały się na ślizgowych bokach w jasne pasma.
 * Biorą barwę wnętrza obok (rozmycie wnętrza gaussem EDGE_SIGMA) i to samo przesunięcie.
 */

export const SIGMA = 9.5;
export const EDGE_SIGMA = 2;
export const OPAQUE = 0.98;

export const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => {
  const v = Math.min(1, Math.max(0, c));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
};

/** sRGB 0–255 → OKLab. */
export function toLab(r8: number, g8: number, b8: number): [number, number, number] {
  const [r, g, b] = [toLinear(r8 / 255), toLinear(g8 / 255), toLinear(b8 / 255)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** OKLab → sRGB 0–255 (bez zaokrąglenia, przycięte do zakresu). */
export function fromLab(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    255 * toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    255 * toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    255 * toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Rozmycie gaussa osobno w osiach, przycięte na brzegu siatki. */
function gauss(values: Float32Array, w: number, h: number, sigma: number) {
  const radius = Math.ceil(3 * sigma);
  const kernel = Float32Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-0.5 * ((i - radius) / sigma) ** 2));
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = Math.max(-radius, -x); k <= Math.min(radius, w - 1 - x); k++) s += kernel[k + radius]! * values[y * w + x + k]!;
      tmp[y * w + x] = s;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = Math.max(-radius, -y); k <= Math.min(radius, h - 1 - y); k++) s += kernel[k + radius]! * tmp[(y + k) * w + x]!;
      out[y * w + x] = s;
    }
  }
  return out;
}

/** Rozmycie w masce: blur(v · m) / blur(m) i sam blur(m) (waga, 1 głęboko w masce). */
export function maskedBlur(values: Float32Array, mask: Float32Array, w: number, h: number, sigma: number) {
  const weight = gauss(mask, w, h, sigma);
  const sum = gauss(Float32Array.from(values, (v, i) => v * mask[i]!), w, h, sigma);
  return { value: Float32Array.from(sum, (v, i) => (weight[i]! > 1e-6 ? v / weight[i]! : 0)), weight };
}

/** Średnia pól RGBA (0–255) w siatce `w`×`h`, barwa ważona alfą, żeby tło przezroczystych pikseli nie wchodziło. */
export function downsample(rgba: ArrayLike<number>, W: number, H: number, w: number, h: number) {
  const sums = new Float64Array(w * h * 5);
  for (let y = 0; y < H; y++) {
    const k0 = Math.min(h - 1, Math.floor((y * h) / H)) * w;
    for (let x = 0; x < W; x++) {
      const k = k0 + Math.min(w - 1, Math.floor((x * w) / W));
      const i = 4 * (y * W + x);
      const a = rgba[i + 3]!;
      sums[5 * k]! += rgba[i]! * a;
      sums[5 * k + 1]! += rgba[i + 1]! * a;
      sums[5 * k + 2]! += rgba[i + 2]! * a;
      sums[5 * k + 3]! += a;
      sums[5 * k + 4]! += 1;
    }
  }
  const out = new Float32Array(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    const a = sums[5 * k + 3]!;
    for (let c = 0; c < 3; c++) out[4 * k + c] = a > 0 ? sums[5 * k + c]! / a : 0;
    out[4 * k + 3] = a / Math.max(1, sums[5 * k + 4]!);
  }
  return out;
}

/** Dwuliniowo z pola `w`×`h` w punkcie pełnej rozdzielczości (środki pikseli obu siatek). */
const bilinear = (field: Float32Array, w: number, h: number, fx: number, fy: number) => {
  const x = Math.min(Math.max(fx - 0.5, 0), w - 1);
  const y = Math.min(Math.max(fy - 0.5, 0), h - 1);
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [x1, y1] = [Math.min(x0 + 1, w - 1), Math.min(y0 + 1, h - 1)];
  const [tx, ty] = [x - x0, y - y0];
  return (1 - ty) * ((1 - tx) * field[y0 * w + x0]! + tx * field[y0 * w + x1]!) + ty * ((1 - tx) * field[y1 * w + x0]! + tx * field[y1 * w + x1]!);
};

/**
 * Obraz RGBA `W`×`H` (0–255) z niskimi częstotliwościami barwy tekstury `texture` (RGBA `w`×`h`, alfa 255 tam, gdzie
 * jest cel). Zwraca nowy obraz RGBA (0–255, Float32) i średnią długość przesunięcia OKLab w części wspólnej.
 */
export function toneToTexture(image: ArrayLike<number>, W: number, H: number, texture: Uint8Array, w: number, h: number) {
  const small = downsample(image, W, H, w, h);
  const inside = new Float32Array(w * h);
  const covered = new Float32Array(w * h);
  const imageLab = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  const textureLab = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let k = 0; k < w * h; k++) {
    if (small[4 * k + 3]! < OPAQUE * 255) continue;
    inside[k] = 1;
    const q = toLab(small[4 * k]!, small[4 * k + 1]!, small[4 * k + 2]!);
    for (let c = 0; c < 3; c++) imageLab[c]![k] = q[c]!;
    if (texture[4 * k + 3] !== 255) continue;
    covered[k] = 1;
    const t = toLab(texture[4 * k]!, texture[4 * k + 1]!, texture[4 * k + 2]!);
    for (let c = 0; c < 3; c++) textureLab[c]![k] = t[c]!;
  }
  const coverage = maskedBlur(covered, inside, w, h, SIGMA).value;
  const shift = [0, 1, 2].map((c) => {
    const low = maskedBlur(imageLab[c]!, inside, w, h, SIGMA);
    const target = maskedBlur(textureLab[c]!, covered, w, h, SIGMA).value;
    return Float32Array.from(low.value, (v, k) => (low.weight[k]! > 1e-3 ? Math.min(1, 2 * coverage[k]!) * (target[k]! - v) : 0));
  });
  const inner = [0, 1, 2].map((c) => maskedBlur(imageLab[c]!, inside, w, h, EDGE_SIGMA));
  let moved = 0;
  let count = 0;
  for (let k = 0; k < w * h; k++) {
    if (!covered[k]) continue;
    moved += Math.hypot(shift[0]![k]!, shift[1]![k]!, shift[2]![k]!);
    count++;
  }

  const out = new Float32Array(W * H * 4);
  const [kx, ky] = [w / W, h / H];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x);
      const alpha = image[i + 3]!;
      out[i + 3] = alpha;
      if (alpha === 0) continue;
      const [fx, fy] = [(x + 0.5) * kx, (y + 0.5) * ky];
      let lab = toLab(image[i]!, image[i + 1]!, image[i + 2]!);
      if (alpha < OPAQUE * 255 && bilinear(inner[0]!.weight, w, h, fx, fy) > 0.05) lab = [0, 1, 2].map((c) => bilinear(inner[c]!.value, w, h, fx, fy)) as typeof lab;
      const [r, g, b] = fromLab(Math.max(0, lab[0] + bilinear(shift[0]!, w, h, fx, fy)), lab[1] + bilinear(shift[1]!, w, h, fx, fy), lab[2] + bilinear(shift[2]!, w, h, fx, fy));
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
    }
  }
  return { image: out, meanShift: count ? moved / count : 0 };
}
