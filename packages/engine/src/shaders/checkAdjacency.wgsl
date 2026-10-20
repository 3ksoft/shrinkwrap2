  // Kontrola CSR: każda krawędź na liście obu końców, a na liście końca a dokładnie jedna krawędź do b
  // (zdublowana krawędź to nierozmaitość, np. po złym flipie). Stopień wierzchołka liczy pierwsza krawędź
  // jego listy: najwyższy i liczba wierzchołków powyżej SIMPLIFY_DEGREE.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  let a = edges[k].a;
  let b = edges[k].b;
  for (var side = 0u; side < 2u; side++) {
    let v = select(a, b, side == 1u);
    let other = select(b, a, side == 1u);
    let adj = adjacency[v];
    var found = false;
    var same = 0u;
    for (var s = adj.start; s < adj.start + adj.count; s++) {
      let e = edges[vertEdges[s]];
      if (vertEdges[s] == k) { found = true; }
      if ((e.a == v && e.b == other) || (e.a == other && e.b == v)) { same++; }
    }
    if (!found || same != 1u) { atomicAdd(&checkStats.adjacencyErrors, 1u); }
    if (adj.count > 0u && vertEdges[adj.start] == k) {
      atomicMax(&checkStats.maxDegree, adj.count);
      if (adj.count > SIMPLIFY_DEGREE) { atomicAdd(&checkStats.highDegree, 1u); }
    }
  }
