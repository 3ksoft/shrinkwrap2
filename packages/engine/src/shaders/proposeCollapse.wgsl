  // Kandydat na kolaps krawędzi (a, b) z trójkątami (a, b, c) i (b, a, d) do środka m: krawędź krótsza niż
  // COLLAPSE_EDGE · h; wspólni sąsiedzi a i b to tylko c i d (warunek łącza: inaczej kolaps skleiłby dwa
  // płaty); c i d mają stopień ≥ 5 (w rundzie tracą najwyżej połowę krawędzi), a nowy wierzchołek ≥ 3;
  // trójkąty wokół a i b zachowują orientację.
  // Klucz (krótsza krawędź wyżej, potem hash środka) trafia do `edgeFlip`.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTriCount) || atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let e = edges[k];
  let pa = verts[e.a].pos;
  let pb = verts[e.b].pos;
  let len = distance(pa, pb);
  let limit = COLLAPSE_EDGE * params.h;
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
  if (!fanKeeps(e.a, t0, t1, m) || !fanKeeps(e.b, t0, t1, m)) { return; }
  edgeFlip[k] = collapseKey(len, limit, m);
