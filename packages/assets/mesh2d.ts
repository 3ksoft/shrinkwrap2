/**
 * Siatka trójkątów 2D z bitmapy: obrysy po krawędziach pikseli, uproszczone Douglasem–Peuckerem, brzeg podzielony co
 * `spacing`, w środku przesunięta siatka punktów, Delaunay i trójkąty wewnątrz obrysu. Z salina
 * (packages/engine/src/core/Mesh.ts, Polygon.ts), okrojone; dochodzi uproszczenie (obrys po pikselach to schodki z
 * wierzchołkiem w każdym rogu) i flaga brzegu wierzchołka.
 */
import { Delaunay } from "d3-delaunay";

export interface Vec2 {
  x: number;
  y: number;
}

export interface Mesh2d {
  points: Vec2[];
  indices: number[];
  /** Wierzchołek leży na obrysie (zewnętrznym albo dziury). */
  boundary: boolean[];
}

export const polygonArea = (points: Vec2[]): number => {
  let area = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) area += points[j]!.x * points[i]!.y - points[i]!.x * points[j]!.y;
  return area / 2;
};

export const isPointInPolygon = (point: Vec2, polygon: Vec2[]): boolean => {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [pi, pj] = [polygon[i]!, polygon[j]!];
    if (pi.y > point.y !== pj.y > point.y && point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x) inside = !inside;
  }
  return inside;
};

function distToSegmentSquared(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len2 = dx * dx + dy * dy;
  const t = len2 < 1e-10 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const [ex, ey] = [p.x - a.x - t * dx, p.y - a.y - t * dy];
  return ex * ex + ey * ey;
}

/**
 * Obrysy maski (1 = pełne) po krawędziach pikseli: zewnętrzne CCW (pole > 0), dziury CW. Krawędź idzie z pełnym pikselem
 * po prawej (w osiach obrazu); kierunki 0 = +x, 1 = +y, 2 = −x, 3 = −y. W wierzchołku, w którym dwa pełne piksele
 * stykają się tylko rogiem, zaczynają się dwie krawędzie: obrys skręca wtedy w stronę bieżącego piksela (piksele po
 * przekątnej to osobne obrysy). Mapa jednej krawędzi na wierzchołek gubiła tam drugą i rwała obrys: włosy z wieloma
 * stykami po przekątnej wypadały z siatki razem z całą głową.
 */
export function bitmapToPolygons(mask: Uint8Array, W: number, H: number): Vec2[][] {
  const full = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] !== 0;
  const key = (x: number, y: number) => y * (W + 1) + x;
  const STEP = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
  // Wychodzące krawędzie wierzchołka: bit kierunku.
  const out = new Map<number, number>();
  const add = (x: number, y: number, dir: number) => out.set(key(x, y), (out.get(key(x, y)) ?? 0) | (1 << dir));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!full(x, y)) continue;
      if (!full(x, y - 1)) add(x, y, 0);
      if (!full(x + 1, y)) add(x + 1, y, 1);
      if (!full(x, y + 1)) add(x + 1, y + 1, 2);
      if (!full(x - 1, y)) add(x, y + 1, 3);
    }
  }
  const polygons: Vec2[][] = [];
  for (const [start, bits] of out) {
    for (let first = 0; first < 4; first++) {
      if (!(bits & (1 << first)) || !((out.get(start) ?? 0) & (1 << first))) continue;
      const poly: Vec2[] = [];
      let [at, dir] = [start, first];
      for (;;) {
        out.set(at, out.get(at)! & ~(1 << dir));
        const [x, y] = [at % (W + 1), Math.floor(at / (W + 1))];
        poly.push({ x, y });
        at = key(x + STEP[dir]![0], y + STEP[dir]![1]);
        const left = out.get(at) ?? 0;
        // Skręt w stronę piksela (w prawo w osiach obrazu), prosto, w lewo.
        const next = [(dir + 1) % 4, dir, (dir + 3) % 4].find((d) => left & (1 << d));
        if (next === undefined) break;
        dir = next;
      }
      if (poly.length >= 3) polygons.push(poly);
    }
  }
  return polygons;
}

/** Douglas–Peucker na zamkniętym wielokącie: punkty dalej niż `tolerance` od cięciwy zostają. */
export function simplifyRing(ring: Vec2[], tolerance: number): Vec2[] {
  if (ring.length < 4) return ring;
  // Zamknięty pierścień dzielimy na dwa łuki w najdalszych od siebie punktach (pierwszy i najdalszy od niego).
  let far = 0;
  let best = -1;
  for (let i = 1; i < ring.length; i++) {
    const d = (ring[i]!.x - ring[0]!.x) ** 2 + (ring[i]!.y - ring[0]!.y) ** 2;
    if (d > best) { best = d; far = i; }
  }
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[far] = 1;
  const tol2 = tolerance * tolerance;
  const stack: [number, number][] = [[0, far], [far, ring.length]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const pa = ring[a]!;
    const pb = ring[b % ring.length]!;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegmentSquared(ring[i]!, pa, pb);
      if (d > worst) { worst = d; at = i; }
    }
    if (at >= 0 && worst > tol2) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return ring.filter((_, i) => keep[i]);
}

function subdivideRing(ring: Vec2[], spacing: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [p0, p1] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const segs = Math.max(1, Math.ceil(Math.hypot(p1.x - p0.x, p1.y - p0.y) / spacing));
    for (let k = 0; k < segs; k++) out.push({ x: p0.x + ((p1.x - p0.x) * k) / segs, y: p0.y + ((p1.y - p0.y) * k) / segs });
  }
  return out;
}

/**
 * Siatka jednego obrysu zewnętrznego z dziurami: brzeg co `spacing`, w środku siatka punktów co `spacing` z
 * naprzemiennym przesunięciem (bez niego Delaunay na regularnej siatce ma remisy), punkty bliżej brzegu niż pół
 * `spacing` odpadają. Trójkąt zostaje, gdy krawędzie są krótsze niż 2.5 `spacing`, a środek leży w obrysie i poza
 * dziurami; nawinięcie CCW.
 */
function meshPolygon(outer: Vec2[], holes: Vec2[][], spacing: number): Mesh2d {
  const rings = [subdivideRing(outer, spacing), ...holes.map((h) => subdivideRing(h, spacing))];
  const boundaryPoints = rings.flat();
  const segments: [Vec2, Vec2][] = rings.flatMap((ring) => ring.map((p, i): [Vec2, Vec2] => [p, ring[(i + 1) % ring.length]!]));
  const cell = 2 * spacing;
  const bucket = new Map<string, [Vec2, Vec2][]>();
  const near = spacing / 2;
  for (const seg of segments) {
    const [a, b] = seg;
    for (let cx = Math.floor((Math.min(a.x, b.x) - near) / cell); cx <= Math.floor((Math.max(a.x, b.x) + near) / cell); cx++) {
      for (let cy = Math.floor((Math.min(a.y, b.y) - near) / cell); cy <= Math.floor((Math.max(a.y, b.y) + near) / cell); cy++) {
        const k = `${cx},${cy}`;
        bucket.set(k, [...(bucket.get(k) ?? []), seg]);
      }
    }
  }
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of outer) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const interior: Vec2[] = [];
  let row = 0;
  for (let y = minY + spacing / 2; y < maxY; y += spacing, row++) {
    let col = 0;
    for (let x = minX + spacing / 2; x < maxX; x += spacing, col++) {
      const shift = (row + col) % 2 === 0 ? spacing * 0.01 : -spacing * 0.01;
      const p = { x: x + shift, y: y + shift };
      if (!isPointInPolygon(p, outer) || holes.some((h) => isPointInPolygon(p, h))) continue;
      const close = bucket.get(`${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`)?.some(([a, b]) => distToSegmentSquared(p, a, b) < near * near);
      if (!close) interior.push(p);
    }
  }
  const all = [...boundaryPoints, ...interior];
  if (all.length < 3) return { points: [], indices: [], boundary: [] };
  const delaunay = Delaunay.from(all, (p) => p.x, (p) => p.y);
  const points: Vec2[] = [];
  const boundary: boolean[] = [];
  const indices: number[] = [];
  const remap = new Map<number, number>();
  const at = (i: number) => {
    let j = remap.get(i);
    if (j === undefined) {
      j = points.length;
      remap.set(i, j);
      points.push(all[i]!);
      boundary.push(i < boundaryPoints.length);
    }
    return j;
  };
  const maxEdge2 = (2.5 * spacing) ** 2;
  for (let t = 0; t < delaunay.triangles.length; t += 3) {
    const [i, j, k] = [delaunay.triangles[t]!, delaunay.triangles[t + 1]!, delaunay.triangles[t + 2]!];
    const [a, b, c] = [all[i]!, all[j]!, all[k]!];
    if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > maxEdge2 || (b.x - c.x) ** 2 + (b.y - c.y) ** 2 > maxEdge2 || (c.x - a.x) ** 2 + (c.y - a.y) ** 2 > maxEdge2) continue;
    const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
    if (!isPointInPolygon(centroid, outer) || holes.some((h) => isPointInPolygon(centroid, h))) continue;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-4) continue;
    const [ia, ib, ic] = [at(i), at(j), at(k)];
    indices.push(...(area > 0 ? [ia, ib, ic] : [ia, ic, ib]));
  }
  return { points, indices, boundary };
}

/**
 * Siatka maski: obrysy (`bitmapToPolygons`), uproszczone z tolerancją `tolerance`, każdy obrys zewnętrzny z dziurami,
 * których prostopadłościan go przecina. Współrzędne w pikselach maski (rogi pikseli).
 */
export function meshFromMask(mask: Uint8Array, W: number, H: number, spacing: number, tolerance: number): Mesh2d {
  const rings = bitmapToPolygons(mask, W, H).map((r) => simplifyRing(r, tolerance)).filter((r) => r.length >= 3);
  const outers = rings.filter((r) => polygonArea(r) > 0);
  const holes = rings.filter((r) => polygonArea(r) < 0);
  const box = (r: Vec2[]) => r.reduce((b, p) => [Math.min(b[0]!, p.x), Math.max(b[1]!, p.x), Math.min(b[2]!, p.y), Math.max(b[3]!, p.y)], [Infinity, -Infinity, Infinity, -Infinity]);
  const out: Mesh2d = { points: [], indices: [], boundary: [] };
  for (const outer of outers) {
    const ob = box(outer);
    const own = holes.filter((h) => {
      const hb = box(h);
      return hb[0]! <= ob[1]! && hb[1]! >= ob[0]! && hb[2]! <= ob[3]! && hb[3]! >= ob[2]!;
    });
    const mesh = meshPolygon(outer, own, spacing);
    const offset = out.points.length;
    out.points.push(...mesh.points);
    out.boundary.push(...mesh.boundary);
    out.indices.push(...mesh.indices.map((i) => i + offset));
  }
  return out;
}
