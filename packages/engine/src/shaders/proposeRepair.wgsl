  // Kandydat naprawy (znacznik z `markRepair`): kolaps krawędzi (a, b) z trójkątami (a, b, c), (b, a, d) do
  // środka, gdy krawędź jest najwyżej REPAIR_EDGE · h, wspólni sąsiedzi a i b to tylko c i d (warunek łącza),
  // c i d mają stopień ≥ 5 (w rundzie tracą najwyżej połowę krawędzi), nowy wierzchołek ≥ 3, a trójkąty
  // wachlarzy nie są zdegenerowane. Klucz (krótsza wyżej, hash środka) zastępuje znacznik w `edgeFlip`.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip) || edgeFlip[k] == 0u) { return; }
  edgeFlip[k] = 0u;
  let e = edges[k];
  let pa = verts[e.a].pos;
  let pb = verts[e.b].pos;
  let len = distance(pa, pb);
  let limit = REPAIR_EDGE * params.h;
  if (len >= limit) { return; }
  let t0 = edgeTris[2u * k];
  let t1 = edgeTris[2u * k + 1u];
  let c = thirdVertex(t0, e.a, e.b);
  let d = thirdVertex(t1, e.a, e.b);
  if (c == d || adjacency[c].count < 5u || adjacency[d].count < 5u || adjacency[e.a].count + adjacency[e.b].count < 7u) { return; }
  let adj = adjacency[e.a];
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let x = otherEnd(vertEdges[j], e.a);
    if (x != e.b && x != c && x != d && linked(e.b, x)) { return; }
  }
  let m = 0.5 * (pa + pb);
  if (!repairFanOk(e.a, t0, t1, m) || !repairFanOk(e.b, t0, t1, m)) { return; }
  edgeFlip[k] = collapseKey(len, limit, m);
