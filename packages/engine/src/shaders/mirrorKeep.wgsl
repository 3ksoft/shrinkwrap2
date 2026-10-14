  // Wierzchołek szwu bez żywej krawędzi (używała go tylko zaślepka) wylatuje. Po `mirrorEdges`.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount) || !mirrorFits()) { return; }
  if (!onSeam(i)) { return; }
  let adj = adjacency[i];
  for (var s = adj.start; s < adj.start + adj.count; s++) {
    if (edges[vertEdges[s]].a != DEAD) { return; }
  }
  verts[i].id = DEAD;
