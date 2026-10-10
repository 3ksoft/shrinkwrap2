  // Kontrola CSR: każda krawędź na liście obu końców.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  for (var side = 0u; side < 2u; side++) {
    let v = select(edges[k].a, edges[k].b, side == 1u);
    let adj = adjacency[v];
    var found = false;
    for (var s = adj.start; s < adj.start + adj.count; s++) {
      if (vertEdges[s] == k) { found = true; }
    }
    if (!found) { atomicAdd(&checkStats.adjacencyErrors, 1u); }
  }
