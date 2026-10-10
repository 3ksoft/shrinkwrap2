/**
 * Generator fontu bitmapowego dla nakładek rysowanych na GPU.
 *
 * Font żyje jako stała w WGSL, nie jako tekstura: bez samplera, bind grupy
 * i assetu do wczytania. Glify są tu ASCII-artem, bo w tej postaci da się je
 * poprawić okiem; `bun scripts/gen-font.ts` przepisuje je na spakowane u32.
 *
 * Komórka ma 5×8 pikseli: rzędy 0–6 to wysokość liter, rząd 7 to zejścia (g, p,
 * q, y, j). Każdy glif to dwa u32 — po jednym bajcie na rząd, bit 0 = lewy
 * piksel.
 */
const GLYPHS: Record<string, string> = {
  "0": ".###.|#...#|#..##|#.#.#|##..#|#...#|.###.|.....",
  "1": "..#..|.##..|..#..|..#..|..#..|..#..|.###.|.....",
  "2": ".###.|#...#|....#|...#.|..#..|.#...|#####|.....",
  "3": "#####|...#.|..#..|...#.|....#|#...#|.###.|.....",
  "4": "...#.|..##.|.#.#.|#..#.|#####|...#.|...#.|.....",
  "5": "#####|#....|####.|....#|....#|#...#|.###.|.....",
  "6": "..##.|.#...|#....|####.|#...#|#...#|.###.|.....",
  "7": "#####|....#|...#.|..#..|.#...|.#...|.#...|.....",
  "8": ".###.|#...#|#...#|.###.|#...#|#...#|.###.|.....",
  "9": ".###.|#...#|#...#|.####|....#|...#.|.##..|.....",
  a: ".....|.....|.###.|....#|.####|#...#|.####|.....",
  b: "#....|#....|####.|#...#|#...#|#...#|####.|.....",
  c: ".....|.....|.####|#....|#....|#....|.####|.....",
  d: "....#|....#|.####|#...#|#...#|#...#|.####|.....",
  e: ".....|.....|.###.|#...#|#####|#....|.###.|.....",
  f: "..##.|.#..#|.#...|####.|.#...|.#...|.#...|.....",
  g: ".....|.....|.####|#...#|#...#|.####|....#|.###.",
  h: "#....|#....|####.|#...#|#...#|#...#|#...#|.....",
  i: "..#..|.....|.##..|..#..|..#..|..#..|.###.|.....",
  j: "...#.|.....|..##.|...#.|...#.|...#.|#..#.|.##..",
  k: "#....|#....|#..#.|#.#..|##...|#.#..|#..#.|.....",
  l: ".##..|..#..|..#..|..#..|..#..|..#..|.###.|.....",
  m: ".....|.....|##.#.|#.#.#|#.#.#|#.#.#|#.#.#|.....",
  n: ".....|.....|####.|#...#|#...#|#...#|#...#|.....",
  o: ".....|.....|.###.|#...#|#...#|#...#|.###.|.....",
  p: ".....|.....|####.|#...#|#...#|####.|#....|#....",
  q: ".....|.....|.####|#...#|#...#|.####|....#|....#",
  r: ".....|.....|#.##.|##..#|#....|#....|#....|.....",
  s: ".....|.....|.####|#....|.###.|....#|####.|.....",
  t: ".#...|.#...|####.|.#...|.#...|.#..#|..##.|.....",
  u: ".....|.....|#...#|#...#|#...#|#..##|.##.#|.....",
  v: ".....|.....|#...#|#...#|#...#|.#.#.|..#..|.....",
  w: ".....|.....|#.#.#|#.#.#|#.#.#|#.#.#|.###.|.....",
  x: ".....|.....|#...#|.#.#.|..#..|.#.#.|#...#|.....",
  y: ".....|.....|#...#|#...#|#...#|.####|....#|.###.",
  z: ".....|.....|#####|...#.|..#..|.#...|#####|.....",
  ".": ".....|.....|.....|.....|.....|.##..|.##..|.....",
  ":": ".....|.##..|.##..|.....|.##..|.##..|.....|.....",
  "%": "##...|##..#|...#.|..#..|.#...|#..##|...##|.....",
  "/": "....#|....#|...#.|..#..|.#...|#....|#....|.....",
  "-": ".....|.....|.....|.....|#####|.....|.....|.....",
  "+": ".....|..#..|..#..|#####|..#..|..#..|.....|.....",
  "<": "...#.|..#..|.#...|#....|.#...|..#..|...#.|.....",
  ">": ".#...|..#..|...#.|....#|...#.|..#..|.#...|.....",
};

const FIRST = 32,
  LAST = 126;
const words: number[] = [];
for (let code = FIRST; code <= LAST; code++) {
  const art = GLYPHS[String.fromCharCode(code)];
  const rows = art ? art.split("|") : [];
  if (art && rows.length !== 8) throw new Error(`glif ${code} ma ${rows.length} rzędów`);
  for (const half of [0, 4]) {
    let w = 0;
    for (let r = 0; r < 4; r++) {
      let bits = 0;
      const row = rows[half + r] ?? ".....";
      for (let x = 0; x < 5; x++) if (row[x] === "#") bits |= 1 << x;
      w |= bits << (r * 8);
    }
    words.push(w >>> 0);
  }
}

const hex = words.map((w) => `0x${w.toString(16).padStart(8, "0")}u`);
const lines: string[] = [];
for (let i = 0; i < hex.length; i += 8) lines.push("    " + hex.slice(i, i + 8).join(", ") + ",");

const out = `// WYGENEROWANE przez scripts/gen-font.ts — nie edytuj ręcznie, popraw glify tam.
//
// Font bitmapowy 5×8 dla nakładek diagnostycznych. ASCII ${FIRST}–${LAST}, po dwa
// u32 na znak (bajt na rząd, bit 0 = lewy piksel). Znaki bez glifu są puste.

const FONT_FIRST: u32 = ${FIRST}u;
const FONT_W: u32 = 5u;
const FONT_H: u32 = 8u;

const FONT: array<u32, ${words.length}> = array<u32, ${words.length}>(
${lines.join("\n")}
);

/** Czy piksel (x, y) glifu znaku \`code\` jest zapalony. */
fn glyphBit(code: u32, x: u32, y: u32) -> bool {
    if (code < FONT_FIRST || code > ${LAST}u || x >= FONT_W || y >= FONT_H) { return false; }
    let word = FONT[(code - FONT_FIRST) * 2u + y / 4u];
    return ((word >> ((y % 4u) * 8u + x)) & 1u) != 0u;
}
`;
await Bun.write(new URL("../src/shaders/font.wgsl", import.meta.url), out);
console.log(`font.wgsl: ${words.length} u32, ${Object.keys(GLYPHS).length} glifów`);
