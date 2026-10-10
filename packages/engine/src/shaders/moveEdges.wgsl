  // Żywa krawędź na nowe miejsce w `edgesScratch`, z końcami po nowych indeksach wierzchołków.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  let slot = edgeIndex[k];
  if (slot == DEAD) { return; }
  var e = edges[k];
  e.a = vertIndex[e.a];
  e.b = vertIndex[e.b];
  edgesScratch[slot] = e;
