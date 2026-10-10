// Topologia siatki celu: spójne składowe, domknięcie, orientacja, genus.
//
// Wierzchołki są najpierw spawane po pozycji: GLB dubluje je na szwach UV, a bez
// spawania każdy szew wyglądałby jak brzeg. Krawędź z jednym trójkątem to brzeg,
// z więcej niż dwoma nierozmaitościowa, z dwoma w tym samym kierunku niespójnie
// zorientowana. Składowa jest zamknięta, gdy nie ma ani brzegu, ani krawędzi
// nierozmaitościowych.

export interface ComponentStats {
  tris: number;
  verts: number;
  edges: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  misorientedEdges: number;
  closed: boolean;
  /** χ = V − E + F. */
  euler: number;
  /** (2 − χ) / 2 dla zamkniętej, spójnie zorientowanej składowej; inaczej null. */
  genus: number | null;
  area: number;
  /** Objętość ze znakiem (dodatnia przy normalnych na zewnątrz); sensowna tylko dla zamkniętej. */
  volume: number;
}

export interface MeshStats {
  rawVerts: number;
  weldedVerts: number;
  tris: number;
  degenerateTris: number;
  duplicateTris: number;
  components: ComponentStats[];
}

/** Spawanie z tolerancją względną do rozmiaru modelu. */
export function meshStats(positions: Float32Array, indices: Uint32Array, weldTolerance = 1e-6): MeshStats {
  const rawVerts = positions.length / 3;
  let extent = 0;
  for (let i = 0; i < positions.length; i++) extent = Math.max(extent, Math.abs(positions[i]!));
  const cell = Math.max(extent, 1e-12) * weldTolerance;

  const weldOf = new Uint32Array(rawVerts);
  const keyToId = new Map<string, number>();
  const welded: number[] = [];
  for (let v = 0; v < rawVerts; v++) {
    const x = Math.round(positions[3 * v]! / cell);
    const y = Math.round(positions[3 * v + 1]! / cell);
    const z = Math.round(positions[3 * v + 2]! / cell);
    const key = `${x},${y},${z}`;
    let id = keyToId.get(key);
    if (id === undefined) {
      id = welded.length / 3;
      keyToId.set(key, id);
      welded.push(positions[3 * v]!, positions[3 * v + 1]!, positions[3 * v + 2]!);
    }
    weldOf[v] = id;
  }
  const weldedVerts = welded.length / 3;

  // Trójkąty po spawaniu, bez zdegenerowanych i bez duplikatów (ten sam zbiór wierzchołków).
  const tris: [number, number, number][] = [];
  let degenerateTris = 0;
  let duplicateTris = 0;
  const seen = new Set<string>();
  for (let t = 0; t < indices.length / 3; t++) {
    const a = weldOf[indices[3 * t]!]!;
    const b = weldOf[indices[3 * t + 1]!]!;
    const c = weldOf[indices[3 * t + 2]!]!;
    if (a === b || b === c || a === c) {
      degenerateTris++;
      continue;
    }
    const key = [a, b, c].sort((p, q) => p - q).join(",");
    if (seen.has(key)) {
      duplicateTris++;
      continue;
    }
    seen.add(key);
    tris.push([a, b, c]);
  }

  // Składowe: union-find po wierzchołkach trójkątów.
  const parent = new Uint32Array(weldedVerts).map((_, i) => i);
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]!]!;
      v = parent[v]!;
    }
    return v;
  };
  for (const [a, b, c] of tris) {
    parent[find(b)] = find(a);
    parent[find(c)] = find(a);
  }

  // Krawędzie: liczba trójkątów i suma kierunków (+1 dla a→b przy a < b, −1 odwrotnie).
  const edgeCount = new Map<number, number>();
  const edgeDir = new Map<number, number>();
  for (const [a, b, c] of tris) {
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const key = u < v ? u * weldedVerts + v : v * weldedVerts + u;
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
      edgeDir.set(key, (edgeDir.get(key) ?? 0) + (u < v ? 1 : -1));
    }
  }

  const byRoot = new Map<number, ComponentStats & { vertSet: Set<number> }>();
  const component = (root: number) => {
    let entry = byRoot.get(root);
    if (!entry) {
      entry = {
        tris: 0, verts: 0, edges: 0, boundaryEdges: 0, nonManifoldEdges: 0, misorientedEdges: 0,
        closed: false, euler: 0, genus: null, area: 0, volume: 0, vertSet: new Set(),
      };
      byRoot.set(root, entry);
    }
    return entry;
  };
  const p = (v: number): [number, number, number] => [welded[3 * v]!, welded[3 * v + 1]!, welded[3 * v + 2]!];
  for (const [a, b, c] of tris) {
    const entry = component(find(a));
    entry.tris++;
    entry.vertSet.add(a).add(b).add(c);
    const [pa, pb, pc] = [p(a), p(b), p(c)];
    const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    entry.area += Math.hypot(u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!) / 2;
    entry.volume +=
      (pa[0] * (pb[1] * pc[2] - pb[2] * pc[1]) - pa[1] * (pb[0] * pc[2] - pb[2] * pc[0]) + pa[2] * (pb[0] * pc[1] - pb[1] * pc[0])) / 6;
  }
  for (const [key, count] of edgeCount) {
    const entry = component(find(Math.floor(key / weldedVerts)));
    entry.edges++;
    if (count === 1) entry.boundaryEdges++;
    else if (count > 2) entry.nonManifoldEdges++;
    else if (edgeDir.get(key) !== 0) entry.misorientedEdges++;
  }

  const components = [...byRoot.values()].map(({ vertSet, ...entry }) => {
    entry.verts = vertSet.size;
    entry.closed = entry.boundaryEdges === 0 && entry.nonManifoldEdges === 0;
    entry.euler = entry.verts - entry.edges + entry.tris;
    entry.genus = entry.closed && entry.misorientedEdges === 0 ? (2 - entry.euler) / 2 : null;
    return entry;
  });
  components.sort((x, y) => y.area - x.area);
  return { rawVerts, weldedVerts, tris: indices.length / 3, degenerateTris, duplicateTris, components };
}
