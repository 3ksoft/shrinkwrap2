// Obróbka alfy obrazów z generatora: próg alfy, usuwanie plam i wycinanie tła chroma key.

/** ImageMagick: zmienna MAGICK albo `magick` z PATH (np. `nix shell nixpkgs#imagemagick`) — ścieżka w /nix/store znika po GC. */
export const MAGICK = process.env["MAGICK"] ?? Bun.which("magick") ?? "magick";
/** Tło z promptu „transparent background” ma alfę ~1–5, nie 0. */
export const ALPHA_FLOOR = 8;

export const magick = (...args: string[]) => {
  const proc = Bun.spawnSync([MAGICK, ...args]);
  if (proc.exitCode !== 0) throw new Error(`magick ${args.join(" ")}: ${proc.stderr.toString()}`);
  return proc.stdout.toString();
};
/** Alfa ≤ ALPHA_FLOOR → 0, reszta bez zmian. */
export const floorAlpha = (file: string) =>
  magick(file, "(", "+clone", "-alpha", "extract", "-black-threshold", `${((ALPHA_FLOOR + 1) / 256) * 100}%`, ")", "-alpha", "off", "-compose", "CopyOpacity", "-composite", file);

/**
 * Plamy w tle: qwen potrafi zostawić obok postaci drobne nieprzezroczyste kawałki, które Trellis
 * zrobiłby geometrią. Zostają spójne kawałki maski (alfa > ALPHA_FLOOR, 8-sąsiedztwo) o polu
 * co najmniej 5 % największego, więc trzy sylwetki arkusza przeżyją, a plamy nie.
 */
export function dropSpecks(file: string) {
  const [w, h] = magick("identify", "-format", "%w %h", file).split(" ").map(Number) as [number, number];
  const rgba = new Uint8Array(Bun.spawnSync([MAGICK, file, "-depth", "8", "rgba:-"]).stdout);
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (label[start] !== -1 || rgba[4 * start + 3]! <= ALPHA_FLOOR) continue;
    const id = sizes.length;
    let size = 0;
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          if (label[n] !== -1 || rgba[4 * n + 3]! <= ALPHA_FLOOR) continue;
          label[n] = id;
          stack.push(n);
        }
      }
    }
    sizes.push(size);
  }
  const keep = 0.05 * Math.max(...sizes, 0);
  let dropped = 0;
  for (let i = 0; i < w * h; i++) {
    const id = label[i]!;
    if (id >= 0 && sizes[id]! < keep) {
      rgba[4 * i + 3] = 0;
      dropped++;
    }
  }
  const proc = Bun.spawnSync([MAGICK, "-size", `${w}x${h}`, "-depth", "8", "rgba:-", file], { stdin: rgba });
  if (proc.exitCode !== 0) throw new Error(`magick: ${proc.stderr.toString()}`);
  console.log(`  ${file.split("/").pop()}: ${sizes.length} kawałków maski, usunięte piksele plam: ${dropped}`);
}

/**
 * Tło chroma key (#00FF00) → alfa. „Zieloność” g − max(r, b) to ~1 na tle, ujemna na postaci (granat,
 * skóra, złoto); alfa schodzi do 0 między 0.08 a 0.3, więc ciemniejsza zieleń cienia pod stopami też
 * wypada. Despill: tam, gdzie piksel zostaje, zielony obcięty do max(r, b), żeby brzegi nie zieleniały.
 */
export function chromaKey(file: string) {
  const [w, h] = magick("identify", "-format", "%w %h", file).split(" ").map(Number) as [number, number];
  const rgba = new Uint8Array(Bun.spawnSync([MAGICK, file, "-depth", "8", "rgba:-"]).stdout);
  const [lo, hi] = [0.08, 0.3];
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = [rgba[4 * i]!, rgba[4 * i + 1]!, rgba[4 * i + 2]!];
    const green = (g - Math.max(r, b)) / 255;
    const t = Math.min(Math.max((green - lo) / (hi - lo), 0), 1);
    const alpha = 1 - t * t * (3 - 2 * t);
    rgba[4 * i + 3] = Math.round(255 * alpha);
    if (green > 0) rgba[4 * i + 1] = Math.max(r, b);
  }
  const proc = Bun.spawnSync([MAGICK, "-size", `${w}x${h}`, "-depth", "8", "rgba:-", file], { stdin: rgba });
  if (proc.exitCode !== 0) throw new Error(`magick: ${proc.stderr.toString()}`);
}
