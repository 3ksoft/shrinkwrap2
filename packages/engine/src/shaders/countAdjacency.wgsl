  // Stopień wierzchołka: każda krawędź (zapisana raz) liczy się u obu końców.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  atomicAdd(&vertDegree[edges[k].a], 1u);
  atomicAdd(&vertDegree[edges[k].b], 1u);
