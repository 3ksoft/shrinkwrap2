// Arkusz rzutów z generatora (przód, tył, bok) jako tekstura celu. Opis w `<model>.sheet.json` obok
// modelu (`packages/assets/sheet-spec.ts`): obraz arkusza, kierunek kamery każdego rzutu (od modelu do
// kamery, glTF: przód +Z), obwiednia sylwetki w pikselach (x, y, szerokość, wysokość) i kotwica pozioma.
// Rzut jest ortograficzny, więc dopasowanie to skala z wysokości modelu do wysokości sylwetki, spód do
// spodu, a w poziomie kotwica do kotwicy: średnia kolumna sylwetki w dolnej połowie (biodra i nogi,
// poniżej rąk) ↔ średnie u wierzchołków modelu z tego samego pasa wysokości. Środki obwiedni wyznaczają
// rozłożone ręce, które w modelu i na obrazie leżą inaczej. Obraz ujęty z innej kamery (generator w trybie asset)
// dostaje pozę z sylwetki (`fitSheetPose`): kąty kamery z osią pionową `up`, skalę, środek i perspektywę z Depth Pro.

export type Vec3 = [number, number, number];

export interface SheetSpec {
  image: string;
  views: {
    name: string;
    camera: Vec3;
    rect: [number, number, number, number];
    anchor?: number;
    /** Profil głowy: początek i koniec narastania wagi w osi Y modelu. */
    fadeY?: [number, number];
    /** Kąt widzenia ujęcia z Depth Pro (`assets/depth-pro.py`), w stopniach. */
    fov?: number;
    /** Rejestracja perspektywiczna z `assets/perspective.ts`: zastępuje dopasowanie ortograficzne z obwiedni. */
    perspective?: { distance: number; scale: number; pixel: [number, number]; plane: [number, number] };
    /**
     * Poza z `assets/pose.ts` (`fitSheetPose`): zastępuje rejestrację z obwiedni i `perspective`; `focal` (px obrazu,
     * 0 ortograficznie) i IoU sylwetek przed i po dopasowaniu zapisane razem z nią.
     */
    pose?: SheetPose & { focal: number; iouBefore: number; iou: number };
  }[];
  /**
   * Głębia obrazu (`assets/depth-pro.py`): uint16 LE, 0 najdalej, 65535 najbliżej, w siatce obrazu, liniowa w odległości
   * od `far` do `near` (m, percentyle 1–99 % sylwetki); poziomy kąt widzenia `fov` (stopnie) i ogniskowa `focal` (px obrazu).
   */
  depth?: { file: string; width: number; height: number; fov?: number; focal?: number; near?: number; far?: number };
  /** Obraz i głębia przed wyrównaniem do sylwetki modelu (`assets/align.ts`). */
  alignedFrom?: { image: string; depth?: string };
}

/** Rekord `SheetView`: baza rzutu i odwzorowanie płaszczyzny rzutu na piksele arkusza. */
export interface SheetViewRecord {
  fadeY?: [number, number];
  right: Vec3;
  scale: number;
  forward: Vec3;
  enabled: number;
  pixel: [number, number];
  plane: [number, number];
  /** Oś pionowa obrazu w świecie (prostopadła do `right` i `forward`): piksel w dół to −up. */
  up: Vec3;
  /** 1, gdy arkusz ma głębię obrazu: rzut porównuje ją z głębią folii; w buforze renderer wpisuje tu tolerancję testu. */
  depth: number;
  /**
   * Odległość kamery od płaszczyzny rzutu (przez środek modelu) w jednostkach modelu; 0 rzut ortograficzny. Przy
   * perspektywie `scale` to skala w tej płaszczyźnie, a w głębokości z (ku kamerze) scale · distance / (distance − z).
   */
  distance: number;
}

export const SHEET_VIEWS = 4;
export const DISABLED: SheetViewRecord = { right: [1, 0, 0], scale: 0, forward: [0, 0, -1], enabled: 0, pixel: [0, 0], plane: [0, 0], up: [0, 1, 0], depth: 0, distance: 0 };

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Dopasowanie rzutów do modelu: `positions` to model w [-1, 1]³ (Y w górę). */
export function registerSheet(positions: Float32Array, spec: SheetSpec): SheetViewRecord[] {
  return Array.from({ length: SHEET_VIEWS }, (_, k) => {
    const view = spec.views[k];
    if (!view) return DISABLED;
    if (view.pose) {
      const { pose, ...rest } = view;
      const base = registerSheet(positions, { ...spec, views: spec.views.map((v, j) => (j === k ? rest : v)) })[k]!;
      return poseView(base, pose, pose.focal);
    }
    const l = Math.hypot(...view.camera);
    const forward: Vec3 = [-view.camera[0] / l, -view.camera[1] / l, -view.camera[2] / l];
    const r = cross(forward, [0, 1, 0]);
    const rl = Math.hypot(...r);
    const right: Vec3 = [r[0] / rl, r[1] / rl, r[2] / rl];
    const up = cross(right, forward);
    if (view.perspective) {
      const { distance, scale, pixel, plane } = view.perspective;
      return { right, scale, forward, enabled: 1, pixel, plane, up, depth: spec.depth ? 1 : 0, distance, ...(view.fadeY && { fadeY: view.fadeY }) };
    }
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
      ...(view.fadeY && { fadeY: view.fadeY }),
      scale: h / (yMax - yMin),
      forward,
      enabled: 1,
      pixel: [anchored ? view.anchor! : x + w / 2, y + h],
      plane: [anchored ? sum / n : (uMin + uMax) / 2, yMin],
      up,
      depth: spec.depth ? 1 : 0,
      distance: 0,
    };
  });
}

/** Piksel arkusza punktu modelu w rzucie, jak `sheetUv` w rendererze (z perspektywą przy `distance` > 0). */
export function sheetPixel(view: SheetViewRecord, x: number, y: number, z: number): [number, number] {
  const u = x * view.right[0] + y * view.right[1] + z * view.right[2];
  const v = x * view.up[0] + y * view.up[1] + z * view.up[2];
  const toward = -(x * view.forward[0] + y * view.forward[1] + z * view.forward[2]);
  const scale = view.distance > 0 ? (view.scale * view.distance) / (view.distance - toward) : view.scale;
  return [view.pixel[0] + (u - view.plane[0]) * scale, view.pixel[1] - (v - view.plane[1]) * scale];
}

/** Siatki pracy dopasowania pozy (dłuższy bok obrazu w pikselach): przegląd kątów i spadek. */
const POSE_COARSE = 256;
const POSE_WORK = 512;
/** Przegląd pozy wokół kamery z opisu: pitch i yaw w stopniach (krok, zasięg w obie strony), potem spadek z krokami malejącymi o połowę. */
const POSE_PITCH = { step: 5, reach: 30 };
const POSE_YAW = { step: 5, reach: 10 };
/** Przegląd dla ujęcia bez znanej strony (3/4 z obrazu wejściowego Trellisa): yaw dookoła, pitch ±30° co 10°. */
export const POSE_SWEEP_WIDE = { pitch: { step: 10, reach: 30 }, yaw: { step: 15, reach: 180 } };
const POSE_ROUNDS = 4;
/** Roll z osi głównej sylwetki tylko przy stosunku wartości własnych kowariancji maski ponad tyle (inaczej oś jest nieokreślona). */
const POSE_ANISOTROPY = 1.2;

/** Poza rzutu: kąty kamery (stopnie; pitch > 0 kamera wyżej), skala (px obrazu na jednostkę) i piksel środka modelu. */
export interface SheetPose { yaw: number; pitch: number; roll: number; scale: number; pixel: [number, number] }

/** Rekord rzutu z pozy; przy `focal` > 0 (px obrazu) perspektywa z odległością focal / scale. */
export function poseView(base: SheetViewRecord, pose: SheetPose, focal: number): SheetViewRecord {
  const rad = Math.PI / 180;
  const c: Vec3 = [Math.sin(pose.yaw * rad) * Math.cos(pose.pitch * rad), Math.sin(pose.pitch * rad), Math.cos(pose.yaw * rad) * Math.cos(pose.pitch * rad)];
  const r0 = cross([-c[0], -c[1], -c[2]], [0, 1, 0]);
  const l = Math.hypot(...r0);
  const r: Vec3 = [r0[0] / l, r0[1] / l, r0[2] / l];
  const u = cross(c, r);
  const [cr, sr] = [Math.cos(pose.roll * rad), Math.sin(pose.roll * rad)];
  const right: Vec3 = [cr * r[0] + sr * u[0], cr * r[1] + sr * u[1], cr * r[2] + sr * u[2]];
  const up: Vec3 = [cr * u[0] - sr * r[0], cr * u[1] - sr * r[1], cr * u[2] - sr * r[2]];
  return { ...base, right, up, forward: [-c[0], -c[1], -c[2]], scale: pose.scale, pixel: pose.pixel, plane: [0, 0], distance: focal > 0 ? focal / pose.scale : 0 };
}

/** Poza z rekordu: kąty z kierunku kamery i osi, piksel środka modelu (płaszczyzna rzutu przez środek). */
function viewPose(view: SheetViewRecord): SheetPose {
  const deg = 180 / Math.PI;
  const c: Vec3 = [-view.forward[0], -view.forward[1], -view.forward[2]];
  const yaw = Math.atan2(c[0], c[2]) * deg;
  const pitch = Math.asin(Math.max(-1, Math.min(1, c[1]))) * deg;
  const level = poseView(view, { yaw, pitch, roll: 0, scale: 1, pixel: [0, 0] }, 0);
  const roll = Math.atan2(dot(view.right, level.up), dot(view.right, level.right)) * deg;
  return { yaw, pitch, roll, scale: view.scale, pixel: [view.pixel[0] - view.plane[0] * view.scale, view.pixel[1] + view.plane[1] * view.scale] };
}

/** Sylwetka celu w rzucie i maska obrazu w siatce pracy jednego poziomu (dłuższy bok `size` px). */
function poseLevel(positions: Float32Array, indices: Uint32Array, view: SheetViewRecord, mask: { width: number; height: number; data: Uint8Array; rect?: [number, number, number, number] }, focal: number, size: number) {
  const { width: w, height: h, rect } = mask;
  const pad = rect ? Math.round(0.15 * Math.max(rect[2], rect[3])) : 0;
  const ox0 = rect ? Math.max(0, Math.floor(rect[0] - pad)) : 0;
  const oy0 = rect ? Math.max(0, Math.floor(rect[1] - pad)) : 0;
  const cw = rect ? Math.min(w, Math.ceil(rect[0] + rect[2] + pad)) - ox0 : w;
  const ch = rect ? Math.min(h, Math.ceil(rect[1] + rect[3] + pad)) - oy0 : h;
  const rx0 = rect ? Math.max(0, Math.floor(rect[0])) : 0;
  const ry0 = rect ? Math.max(0, Math.floor(rect[1])) : 0;
  const rx1 = rect ? Math.min(w, Math.ceil(rect[0] + rect[2])) : w;
  const ry1 = rect ? Math.min(h, Math.ceil(rect[1] + rect[3])) : h;
  const k = size / Math.max(cw, ch);
  const [gw, gh] = [Math.round(cw * k), Math.round(ch * k)];
  const n = positions.length / 3;
  const cells = gw * gh;
  // Maska: udział pikseli obrazu z alfą ≥ 0.5 w pikselu pracy, rozmyty 3 × 3 (`blur`).
  const area = new Float32Array(cells);
  const count = new Float32Array(cells);
  for (let y = oy0; y < oy0 + ch; y++) {
    const row = Math.min(gh - 1, Math.floor((y - oy0) * k)) * gw;
    const inY = y >= ry0 && y < ry1;
    for (let x = ox0; x < ox0 + cw; x++) {
      const q = row + Math.min(gw - 1, Math.floor((x - ox0) * k));
      count[q]! += 1;
      if (inY && x >= rx0 && x < rx1 && mask.data[y * w + x]! >= 128) area[q]! += 1;
    }
  }
  for (let q = 0; q < cells; q++) area[q] = count[q]! > 0 ? area[q]! / count[q]! : 0;
  const tmp = new Float32Array(cells);
  const blur = (src: Float32Array, dst: Float32Array) => {
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const q = y * gw + x;
      tmp[q] = (src[q]! + (x > 0 ? src[q - 1]! : 0) + (x < gw - 1 ? src[q + 1]! : 0)) / 3;
    }
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const q = y * gw + x;
      dst[q] = (tmp[q]! + (y > 0 ? tmp[q - gw]! : 0) + (y < gh - 1 ? tmp[q + gw]! : 0)) / 3;
    }
  };
  const work = new Float32Array(cells);
  blur(area, work);
  let [mx0, mx1, my0, my1] = [gw, 0, gh, 0];
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (area[y * gw + x]! >= 0.5) [mx0, mx1, my0, my1] = [Math.min(mx0, x), Math.max(mx1, x + 1), Math.min(my0, y), Math.max(my1, y + 1)];

  // Nawinięcie ścian z objętości ze znakiem: przy dodatniej (glTF, przeciwnie do wskazówek z zewnątrz) przednia ściana
  // ma w osiach obrazu (y w dół) ujemne pole. Sylwetkę zamkniętej siatki dają same przednie ściany.
  // Dla bardzo gęstych surowych siatek PLY (> 500 tys. trójkątów, wierzchołki gęściej niż piksel siatki pracy) same
  // wierzchołki + domknięcie o piksel dają tę samą sylwetkę bez rasteryzacji milionów mikrotrojkatów.
  const dense = indices.length > 1_500_000;
  let volume = 0;
  if (!dense) {
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [3 * indices[t]!, 3 * indices[t + 1]!, 3 * indices[t + 2]!];
      volume += positions[a]! * (positions[b + 1]! * positions[c + 2]! - positions[b + 2]! * positions[c + 1]!)
        - positions[a + 1]! * (positions[b]! * positions[c + 2]! - positions[b + 2]! * positions[c]!)
        + positions[a + 2]! * (positions[b]! * positions[c + 1]! - positions[b + 1]! * positions[c]!);
    }
  }
  const back = volume >= 0 ? 1 : -1;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  /** Wierzchołki w pikselach pracy, jak `sheetPixel`. */
  const project = (v: SheetViewRecord) => {
    const [r0, r1, r2] = v.right;
    const [u0, u1, u2] = v.up;
    const [f0, f1, f2] = v.forward;
    const [ox, oy, pu, pv, d] = [v.pixel[0], v.pixel[1], v.plane[0], v.plane[1], v.distance];
    for (let i = 0; i < n; i++) {
      const x = positions[3 * i]!;
      const y = positions[3 * i + 1]!;
      const z = positions[3 * i + 2]!;
      const s = d > 0 ? (v.scale * d) / (d + x * f0 + y * f1 + z * f2) : v.scale;
      px[i] = (ox - ox0 + (x * r0 + y * r1 + z * r2 - pu) * s) * k;
      py[i] = (oy - oy0 - (x * u0 + y * u1 + z * u2 - pv) * s) * k;
    }
  };
  // Sylwetka: przednie trójkąty wierszami (środki pikseli), plus piksele wierzchołków i domknięcie o piksel na trójkąty mniejsze
  // od piksela; potem rozmycie 3 × 3. Miara to miękkie IoU (Σ min / Σ max) obu rozmytych: gładsza niż IoU masek
  // binarnych, w których krok półpiksela na brzegu zatrzymywał spadek.
  const silhouette = new Uint8Array(cells);
  const grown = new Uint8Array(cells);
  const closed = new Float32Array(cells);
  const soft = new Float32Array(cells);
  const render = (v: SheetViewRecord) => {
    project(v);
    silhouette.fill(0);
    for (let i = 0; i < n; i++) {
      const x = Math.floor(px[i]!);
      const y = Math.floor(py[i]!);
      if (x >= 0 && y >= 0 && x < gw && y < gh) silhouette[y * gw + x] = 1;
    }
    if (!dense) for (let t = 0; t < indices.length; t += 3) {
      // Wierzchołki po y bez alokacji: a najwyżej, c najniżej.
      let a = indices[t]!;
      let b = indices[t + 1]!;
      let c = indices[t + 2]!;
      if (back * ((px[b]! - px[a]!) * (py[c]! - py[a]!) - (py[b]! - py[a]!) * (px[c]! - px[a]!)) > 0) continue;
      let swap = 0;
      if (py[b]! < py[a]!) { swap = a; a = b; b = swap; }
      if (py[c]! < py[b]!) { swap = b; b = c; c = swap; }
      if (py[b]! < py[a]!) { swap = a; a = b; b = swap; }
      const ya = py[a]!;
      const yb = py[b]!;
      const yc = py[c]!;
      if (yc - ya < 1 && Math.floor(ya - 0.5) === Math.floor(yc - 0.5)) continue;
      const y0 = Math.max(0, Math.ceil(ya - 0.5));
      const y1 = Math.min(gh - 1, Math.floor(yc - 0.5));
      for (let y = y0; y <= y1; y++) {
        const yy = y + 0.5;
        // Krawędź a–c i krawędź a–b albo b–c w wierszu yy.
        const xac = yc > ya ? px[a]! + ((px[c]! - px[a]!) * (yy - ya)) / (yc - ya) : px[a]!;
        const xo = yy < yb ? (yb > ya ? px[a]! + ((px[b]! - px[a]!) * (yy - ya)) / (yb - ya) : px[a]!) : yc > yb ? px[b]! + ((px[c]! - px[b]!) * (yy - yb)) / (yc - yb) : px[b]!;
        const x0 = Math.max(0, Math.ceil(Math.min(xac, xo) - 0.5));
        const x1 = Math.min(gw - 1, Math.floor(Math.max(xac, xo) - 0.5));
        for (let q = y * gw + x0; q <= y * gw + x1; q++) silhouette[q] = 1;
      }
    }
    grown.fill(0);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const q = y * gw + x;
      grown[q] = silhouette[q]! | (x > 0 ? silhouette[q - 1]! : 0) | (x < gw - 1 ? silhouette[q + 1]! : 0) | (y > 0 ? silhouette[q - gw]! : 0) | (y < gh - 1 ? silhouette[q + gw]! : 0);
    }
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const q = y * gw + x;
      closed[q] = grown[q]! & (x > 0 ? grown[q - 1]! : 0) & (x < gw - 1 ? grown[q + 1]! : 0) & (y > 0 ? grown[q - gw]! : 0) & (y < gh - 1 ? grown[q + gw]! : 0);
    }
  };
  const iou = (v: SheetViewRecord) => {
    render(v);
    blur(closed, soft);
    let [both, any] = [0, 0];
    for (let q = 0; q < cells; q++) {
      both += Math.min(soft[q]!, work[q]!);
      any += Math.max(soft[q]!, work[q]!);
    }
    return both / Math.max(any, 1e-9);
  };
  // Skala i piksel z obwiedni: środek obwiedni wierzchołków do środka obwiedni maski, skala z sumy boków.
  const fitBox = (p: SheetPose, f = focal) => {
    let cur = p;
    for (let it = 0; it < 3; it++) {
      project(poseView(view, cur, f));
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = 0; i < n; i++) [x0, x1, y0, y1] = [Math.min(x0, px[i]!), Math.max(x1, px[i]!), Math.min(y0, py[i]!), Math.max(y1, py[i]!)];
      const s = (mx1 - mx0 + my1 - my0) / (x1 - x0 + y1 - y0);
      const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
      cur = { ...cur, scale: cur.scale * s, pixel: [ox0 + ((mx0 + mx1) / 2 + ((cur.pixel[0] - ox0) * k - cx) * s) / k, oy0 + ((my0 + my1) / 2 + ((cur.pixel[1] - oy0) * k - cy) * s) / k] };
    }
    return cur;
  };
  // Momenty pola: pole, środek i kąt osi głównej (stopnie, osie obrazu: x w prawo, y w dół), anizotropia (stosunek
  // wartości własnych kowariancji).
  const moments = (field: Float32Array) => {
    let [a, sx, sy] = [0, 0, 0];
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const m = field[y * gw + x]!;
      [a, sx, sy] = [a + m, sx + m * (x + 0.5), sy + m * (y + 0.5)];
    }
    const [cx, cy] = [sx / a, sy / a];
    let [xx, yy, xy] = [0, 0, 0];
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const m = field[y * gw + x]!;
      const [dx, dy] = [x + 0.5 - cx, y + 0.5 - cy];
      [xx, yy, xy] = [xx + m * dx * dx, yy + m * dy * dy, xy + m * dx * dy];
    }
    const root = Math.hypot((xx - yy) / 2, xy);
    const [l1, l2] = [(xx + yy) / 2 + root, (xx + yy) / 2 - root];
    return { a, cx, cy, angle: (0.5 * Math.atan2(2 * xy, xx - yy) * 180) / Math.PI, anisotropy: l1 / Math.max(l2, 1e-9) };
  };
  const target = moments(area);
  // Po obwiedni dwie iteracje: skala z pola, środek ze środka masy, roll z osi głównej (dodatni roll obraca obraz
  // zgodnie z osiami obrazu), gdy sylwetka obrazu jest wyraźnie wydłużona. Sama obwiednia bez rollu dawała w przeglądzie
  // miarę skaczącą między sąsiednimi kątami (bryła testu z rollem 1.5°: yaw ze złym znakiem).
  const fitMoments = (p: SheetPose, f = focal) => {
    let cur = fitBox(p, f);
    for (let it = 0; it < 2; it++) {
      render(poseView(view, cur, f));
      const m = moments(closed);
      const s = Math.sqrt(target.a / m.a);
      const turn = target.anisotropy > POSE_ANISOTROPY ? ((((target.angle - m.angle + 90) % 180) + 180) % 180) - 90 : 0;
      const [c, sn] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
      const [dx, dy] = [(m.cx - (cur.pixel[0] - ox0) * k) * s, (m.cy - (cur.pixel[1] - oy0) * k) * s];
      cur = { ...cur, roll: cur.roll + turn, scale: cur.scale * s, pixel: [ox0 + (target.cx - (c * dx - sn * dy)) / k, oy0 + (target.cy - (sn * dx + c * dy)) / k] };
    }
    return cur;
  };
  return { k, iou: (p: SheetPose, f = focal) => iou(poseView(view, p, f)), iouView: iou, fitBox, fitMoments };
}

/**
 * Poza rzutu dopasowana do sylwetki obrazu: najlepsze miękkie IoU sylwetki celu w rzucie i maski wycinka (alfa ≥ 0.5).
 * Przegląd pitch × yaw wokół kamery `view` w siatce POSE_COARSE, skala, piksel i roll z obwiedni i momentów sylwetki,
 * potem w siatce POSE_WORK spadek po yaw, pitch, roll, skali i pikselu z krokami malejącymi o połowę. Perspektywa
 * z ogniskowej `focal` (px obrazu, z Depth Pro), odległość kamery idzie za skalą; przy `fitFov = true` spadek
 * dobiera też odwrotność odległości kamery `1/distance` (0 ortograficznie) bez potrzeby głębi. `sweep` zmienia zasięg
 * przeglądu (POSE_SWEEP_WIDE dla ujęcia z nieznanej strony).
 */
export async function fitSheetPose(
  positions: Float32Array,
  indices: Uint32Array,
  view: SheetViewRecord,
  mask: { width: number; height: number; data: Uint8Array; rect?: [number, number, number, number] },
  focal: number,
  sweep = { pitch: POSE_PITCH, yaw: POSE_YAW },
  fitFov = false,
): Promise<{ view: SheetViewRecord; pose: SheetPose; focal: number; iouBefore: number; iou: number }> {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
  const coarse = poseLevel(positions, indices, view, mask, focal, POSE_COARSE);
  const start = viewPose(view);
  let best = start;
  let bestIou = coarse.iouView(view);
  for (let pitch = -sweep.pitch.reach; pitch <= sweep.pitch.reach; pitch += sweep.pitch.step) {
    for (let yaw = -sweep.yaw.reach; yaw <= sweep.yaw.reach; yaw += sweep.yaw.step) {
      const p = coarse.fitMoments({ ...start, yaw: start.yaw + yaw, pitch: start.pitch + pitch });
      const score = coarse.iou(p);
      if (score > bestIou) [best, bestIou] = [p, score];
    }
    await pause();
  }
  const fine = poseLevel(positions, indices, view, mask, focal, POSE_WORK);
  const iouBefore = fine.iouView(view);
  let invDist = focal > 0 ? best.scale / focal : 0;
  const curFocal = (p: SheetPose, id: number) => (fitFov ? (id > 1e-4 ? p.scale / id : 0) : focal);
  bestIou = fine.iou(best, curFocal(best, invDist));
  if (fitFov) {
    const seed = best;
    for (const id of [0, 0.08, 0.14, 0.22, 0.35]) {
      const f = id > 0 ? seed.scale / id : 0;
      const p = fine.fitMoments(seed, f);
      const score = fine.iou(p, id > 0 ? p.scale / id : 0);
      if (score > bestIou) [best, invDist, bestIou] = [p, id, score];
    }
  }
  const steps = fitFov ? [2, 2, 1, 0.02, 4 / fine.k, 4 / fine.k, 0.04] : [2, 2, 1, 0.02, 4 / fine.k, 4 / fine.k];
  const moved = (p: SheetPose, id: number, d: number, delta: number): [SheetPose, number] => {
    if (d === 6) {
      const next = Math.max(0, Math.min(0.65, id + delta));
      return [fine.fitBox(p, next > 1e-4 ? p.scale / next : 0), next];
    }
    return d === 0 ? [{ ...p, yaw: p.yaw + delta }, id]
      : d === 1 ? [{ ...p, pitch: p.pitch + delta }, id]
      : d === 2 ? [{ ...p, roll: p.roll + delta }, id]
      : d === 3 ? [{ ...p, scale: p.scale * (1 + delta) }, id]
      : d === 4 ? [{ ...p, pixel: [p.pixel[0] + delta, p.pixel[1]] }, id]
      : [{ ...p, pixel: [p.pixel[0], p.pixel[1] + delta] }, id];
  };
  for (let round = 0; round < POSE_ROUNDS; round++) {
    let improved = true;
    while (improved) {
      improved = false;
      for (let d = 0; d < steps.length; d++) {
        for (const sign of [-1, 1]) {
          const [p, id] = moved(best, invDist, d, (sign * steps[d]!) / 2 ** round);
          const score = fine.iou(p, curFocal(p, id));
          if (score > bestIou) [best, invDist, bestIou, improved] = [p, id, score, true];
        }
      }
      await pause();
    }
  }
  const finalFocal = curFocal(best, invDist);
  return { view: poseView(view, best, finalFocal), pose: best, focal: finalFocal, iouBefore, iou: bestIou };
}
