  // Nowe liczniki siatki po rundzie upraszczania; liczba uproszczeń to ubytek wierzchołków.
  if (gid.x != 0u) { return; }
  atomicAdd(&meshStats.simplified, atomicLoad(&counts.vertCount) - compactCounts.verts);
  atomicStore(&counts.vertCount, compactCounts.verts);
  atomicStore(&counts.edgeCount, compactCounts.edges);
  atomicStore(&counts.triCount, compactCounts.tris);
