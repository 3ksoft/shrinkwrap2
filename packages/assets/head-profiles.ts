#!/usr/bin/env bun
/**
 * Boki głowy Eleny mv4: rzuty `left` i `right` ograniczone do głowy (`fadeY`), dopisane do wyrównanego przodu i tyłu.
 *
 * Źródło `turnaround` (domyślne): boczne widoki arkusza turnaroundu (`alignedFrom.image`), z których Trellis zbudował
 * model, więc gogle, elektronika przy uchu i obrys włosów leżą tam, gdzie siatka. Skala z wysokości sylwetki
 * (jak `registerSheet`), potem skala i położenie z najlepszego IoU sylwetki modelu i maski obrazu w pasie głowy.
 * Barwa boków jak przodu i tyłu wyrównanego arkusza: niskie częstotliwości OKLab z kolorów wierzchołków PLY w rzucie
 * boku (`toneToTexture`). Siatka pracy `--work` w px na szerokość arkusza, domyślnie pełna (rozmycie 9.5 px obrazu):
 * przód i tył zgadzają się z PLY w rozmyciu 10 px do 0.012–0.02 w L, a boki przy 1024 (38 px) tylko do 0.04 na głowie,
 * przy pełnej do 0.015.
 * Źródło `ideogram`: osobne zbliżenia profili 768² z ręczną rejestracją.
 *
 *   MAGICK=… bun head-profiles.ts out/elena-vex-kovar-kcd1i/elena-vex-kovar-kcd1i_mv4.sheet.json [--source turnaround|ideogram]
 */
import { readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseModel } from "../gui/src/mesh";
import { registerSheet, sheetPixel, type SheetSpec } from "../gui/src/sheet";
import { MAGICK, magick } from "./alpha";
import { toneToTexture } from "./tone";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { source: { type: "string", default: "turnaround" }, work: { type: "string", default: "4128" } },
});
const path = positionals[0];
const source = values.source!;
if (source !== "turnaround" && source !== "ideogram") throw new Error("--source turnaround albo ideogram");
if (!path || basename(path) !== "elena-vex-kovar-kcd1i_mv4.sheet.json") throw new Error("Kalibracja dotyczy Eleny mv4");
const dir = dirname(path);
const name = basename(path, ".sheet.json");
const sheet: SheetSpec = await Bun.file(path).json();
const [front, back] = sheet.views;
const outputs = { turnaround: name + "_heads.png", ideogram: name + "_profiles.png" };
const image = outputs[source];
if (front?.name !== "front" || back?.name !== "back" || sheet.depth || !sheet.alignedFrom ||
    (sheet.views.length !== 2 && !Object.values(outputs).includes(sheet.image))) throw new Error("Wymagany wyrównany przód i tył bez mapy głębi");
const aligned = join(dir, name + "_aligned.png");
const dims = (file: string) => magick("identify", "-format", "%wx%h", file);
if (dims(aligned) !== "4128x1000" || Number(magick(aligned, "-crop", "2064x1000+2064+0", "-alpha", "extract", "-format", "%[max]", "info:")) !== 0)
  throw new Error("Oczekiwano arkusza 4128×1000 z wolną prawą połową");
/** Od żuchwy w górę: szyja i kaptur zostają z przodu i tyłu. */
const FADE_Y: [number, number] = [0.74, 0.78];
sheet.views = [front, back];

if (source === "ideogram") {
  // Dwa osobne pola z marginesem na końcu arkusza. Maskujemy neutralne tło
  // profili, żeby piksele spoza włosów nie trafiały do koloru folii.
  const args = [aligned, "-background", "none", "-gravity", "NorthWest"];
  for (const [side, sign, x] of [["left", 1, 2196], ["right", -1, 3228]] as const) {
    const file = join(dir, "ideogram_canvas_" + side + ".png");
    if (dims(file) !== "768x768") throw new Error("Oczekiwano profilu 768×768");
    args.push("(", file, "-fuzz", "10%", "-transparent", "#d6d4d8", ")", "-geometry", `+${x}+116`, "-composite");
    sheet.views.push({
      name: side, camera: [sign, 0, 0], rect: [x, 116, 768, 768],
      // Czubek głowy Y=1 odpowiada rzędowi 39 profilu, środek głowy przesunięty ku +Z.
      perspective: { distance: 0, scale: 1400, pixel: [x + 384, 500], plane: [-sign * 0.024, 0.754] },
      fadeY: FADE_Y,
    });
  }
  magick(...args, "PNG32:" + join(dir, image));
} else {
  const turn = join(dir, sheet.alignedFrom.image);
  if (dims(turn) !== "4128x1000") throw new Error("Oczekiwano turnaroundu 4128×1000");
  const [W, H] = [4128, 1000];
  const alpha = new Uint8Array(Bun.spawnSync([MAGICK, turn, "-alpha", "extract", "-depth", "8", "gray:-"]).stdout);
  if (alpha.length !== W * H) throw new Error("Nie udało się odczytać alfy turnaroundu");
  const solid = (x: number, y: number) => alpha[y * W + x]! > 127;

  // Sylwetki w prawej połowie: kolumny z pikselami postaci, kolejno lewy i prawy bok.
  const runs: [number, number][] = [];
  for (let x = W / 2; x < W; ) {
    let n = 0;
    for (let y = 0; y < H; y++) if (alpha[y * W + x]! > 8) n++;
    if (n <= 2) { x++; continue; }
    const start = x;
    for (; x < W; x++) {
      let m = 0;
      for (let y = 0; y < H; y++) if (alpha[y * W + x]! > 8) m++;
      if (m <= 2) break;
    }
    if (x - start >= 8) runs.push([start, x - 1]);
  }
  if (runs.length !== 2) throw new Error(`W prawej połowie turnaroundu ${runs.length} sylwetek zamiast 2`);

  const modelPath = join(dir, name + ".ply");
  const bytes = readFileSync(modelPath);
  const { positions, colors } = parseModel(modelPath, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  if (!colors) throw new Error("PLY bez kolorów wierzchołków");
  const rgba = Float32Array.from(new Uint8Array(Bun.spawnSync([MAGICK, turn, "-depth", "8", "rgba:-"]).stdout));
  if (rgba.length !== 4 * W * H) throw new Error("Nie udało się odczytać turnaroundu");

  for (const [k, [side, sign]] of ([["left", 1], ["right", -1]] as const).entries()) {
    const [x0, x1] = runs[k]!;
    let y0 = H;
    let y1 = -1;
    for (let y = 0; y < H; y++) for (let x = x0; x <= x1; x++) if (alpha[y * W + x]! > 8) { y0 = Math.min(y0, y); y1 = y; break; }
    const rect: [number, number, number, number] = [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
    const camera: [number, number, number] = [sign, 0, 0];
    const base = registerSheet(positions, { image, views: [{ name: side, camera, rect }] })[0]!;
    const { right, up } = base;

    // Kotwica rzutu: środek głowy w poziomie i czubek głowy w pionie (model), tak że skala zmienia się wokół głowy.
    let top = -Infinity;
    let [uMin, uMax] = [Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      const v = positions[i]! * up[0] + positions[i + 1]! * up[1] + positions[i + 2]! * up[2];
      top = Math.max(top, v);
      if (positions[i + 1]! < FADE_Y[1]) continue;
      const u = positions[i]! * right[0] + positions[i + 1]! * right[1] + positions[i + 2]! * right[2];
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
    }
    const plane: [number, number] = [(uMin + uMax) / 2, top];
    const start: [number, number] = [base.pixel[0] + (plane[0] - base.plane[0]) * base.scale, base.pixel[1] - (plane[1] - base.plane[1]) * base.scale];

    // Okno porównania: wiersze od nad czubkiem głowy do fadeY[0] przy rejestracji z obwiedni, kolumny wokół głowy.
    const pad = 24;
    const wy0 = Math.max(0, Math.floor(start[1]) - pad);
    const wy1 = Math.ceil(start[1] + (top - FADE_Y[0]) * base.scale);
    const wx0 = Math.max(0, Math.floor(start[0] + (uMin - plane[0]) * base.scale) - 2 * pad);
    const wx1 = Math.min(W - 1, Math.ceil(start[0] + (uMax - plane[0]) * base.scale) + 2 * pad);
    const [ww, wh] = [wx1 - wx0 + 1, wy1 - wy0 + 1];
    const target = new Uint8Array(ww * wh);
    for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) target[y * ww + x] = solid(wx0 + x, wy0 + y) ? 1 : 0;

    // Sylwetka modelu: wierzchołki gęstego PLY w pikselach (krawędź < 1 px), domknięta o piksel, w oknie
    // poszerzonym o zakres przesunięć. Przesunięcie o całe piksele to przesunięcie indeksu, więc raster jest raz na skalę.
    const [MX, MY] = [24, 16];
    const [sw, sh] = [ww + 2 * MX, wh + 2 * MY];
    const silhouette = (scale: number) => {
      const raw = new Uint8Array(sw * sh);
      for (let i = 0; i < positions.length; i += 3) {
        const [x, y, z] = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
        const px = Math.round(start[0] + (x * right[0] + y * right[1] + z * right[2] - plane[0]) * scale) - wx0 + MX;
        const py = Math.round(start[1] - (x * up[0] + y * up[1] + z * up[2] - plane[1]) * scale) - wy0 + MY;
        if (px >= 0 && px < sw && py >= 0 && py < sh) raw[py * sw + px] = 1;
      }
      const out = new Uint8Array(sw * sh);
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        if (!raw[y * sw + x]) continue;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const [a, b] = [x + dx, y + dy];
          if (a >= 0 && a < sw && b >= 0 && b < sh) out[b * sw + a] = 1;
        }
      }
      return out;
    };
    /** IoU z maską obrazu przy kotwicy przesuniętej o (dx, dy) pikseli. */
    const iou = (mask: Uint8Array, dx: number, dy: number) => {
      let both = 0;
      let any = 0;
      for (let y = 0; y < wh; y++) {
        const row = (y + MY - dy) * sw + MX - dx;
        for (let x = 0; x < ww; x++) {
          const m = mask[row + x]!;
          const t = target[y * ww + x]!;
          both += m & t;
          any += m | t;
        }
      }
      return both / any;
    };
    let best = { iou: -1, scale: base.scale, pixel: start };
    const before = iou(silhouette(base.scale), 0, 0);
    for (let f = 0.9; f <= 1.1001; f += 0.01) {
      const scale = base.scale * f;
      const mask = silhouette(scale);
      for (let dy = -MY; dy <= MY; dy++) for (let dx = -MX; dx <= MX; dx++) {
        const score = iou(mask, dx, dy);
        if (score > best.iou) best = { iou: score, scale, pixel: [start[0] + dx, start[1] + dy] };
      }
    }
    console.log(`${side}: rect [${rect.join(", ")}], skala ${base.scale.toFixed(1)} → ${best.scale.toFixed(1)}, przesunięcie ${(best.pixel[0] - start[0]).toFixed(0)}, ${(best.pixel[1] - start[1]).toFixed(0)} px, IoU głowy ${(100 * before).toFixed(1)} → ${(100 * best.iou).toFixed(1)} %`);
    const round = (v: number, d: number) => Number(v.toFixed(d));
    const entry = {
      name: side, camera, rect,
      perspective: { distance: 0, scale: round(best.scale, 2), pixel: [round(best.pixel[0], 2), round(best.pixel[1], 2)] as [number, number], plane: [round(plane[0], 5), round(plane[1], 5)] as [number, number] },
      fadeY: FADE_Y,
    };
    sheet.views.push(entry);

    // Barwa: panel boku (ćwiartka arkusza) z niskimi częstotliwościami kolorów wierzchołków w tym samym rzucie.
    // Wierzchołki gęstego PLY w siatce pracy (komórka ok. 4 px obrazu), bliższy kamerze wygrywa.
    const view = registerSheet(positions, { image, views: [entry] })[0]!;
    const [px0, pw] = [W / 2 + (k * W) / 4, W / 4];
    const work = Number(values.work);
    const [w, h] = [Math.round((pw * work) / W), Math.round((H * work) / W)];
    const rendered = new Uint8Array(w * h * 4);
    const nearest = new Float32Array(w * h).fill(-Infinity);
    for (let i = 0; i < positions.length / 3; i++) {
      const [x, y, z] = [positions[3 * i]!, positions[3 * i + 1]!, positions[3 * i + 2]!];
      const [sx, sy] = sheetPixel(view, x, y, z);
      const [gx, gy] = [Math.floor(((sx - px0) * w) / pw), Math.floor((sy * h) / H)];
      if (gx < 0 || gx >= w || gy < 0 || gy >= h) continue;
      const toward = -(x * view.forward[0] + y * view.forward[1] + z * view.forward[2]);
      const g = gy * w + gx;
      if (toward <= nearest[g]!) continue;
      nearest[g] = toward;
      const c = colors[i]!;
      rendered.set([c & 255, (c >>> 8) & 255, (c >>> 16) & 255, 255], 4 * g);
    }
    const panel = new Float32Array(pw * H * 4);
    for (let y = 0; y < H; y++) panel.set(rgba.subarray(4 * (y * W + px0), 4 * (y * W + px0 + pw)), 4 * y * pw);
    const tone = toneToTexture(panel, pw, H, rendered, w, h);
    for (let y = 0; y < H; y++) rgba.set(tone.image.subarray(4 * y * pw, 4 * (y + 1) * pw), 4 * (y * W + px0));
    console.log(`${side}: barwa z kolorów PLY, średnie przesunięcie OKLab ${tone.meanShift.toFixed(3)}`);
  }
  const toned = join(dir, name + "_heads_sides.rgba");
  await Bun.write(toned, Uint8Array.from(rgba, (v) => Math.round(Math.min(Math.max(v, 0), 255))));
  magick(aligned, "(", "-size", `${W}x${H}`, "-depth", "8", "rgba:" + toned, "-crop", "2064x1000+2064+0", "+repage", ")", "-geometry", "+2064+0", "-compose", "Copy", "-composite", "PNG32:" + join(dir, image));
  rmSync(toned);
}
sheet.image = image;
await Bun.write(path, JSON.stringify(sheet, null, 2) + "\n");
