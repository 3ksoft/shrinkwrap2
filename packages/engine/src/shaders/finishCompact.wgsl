  // Nowe liczniki siatki; liczba kolapsów to ubytek wierzchołków.
  if (gid.x != 0u) { return; }
  atomicAdd(&meshStats.collapses, atomicLoad(&counts.vertCount) - compactCounts.verts);
  atomicStore(&counts.vertCount, compactCounts.verts);
  atomicStore(&counts.edgeCount, compactCounts.edges);
  atomicStore(&counts.triCount, compactCounts.tris);
