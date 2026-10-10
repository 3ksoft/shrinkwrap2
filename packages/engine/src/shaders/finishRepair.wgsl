  // Nowe liczniki siatki po rundzie naprawy; liczba napraw to ubytek wierzchołków.
  if (gid.x != 0u) { return; }
  atomicAdd(&meshStats.repaired, atomicLoad(&counts.vertCount) - compactCounts.verts);
  atomicStore(&counts.vertCount, compactCounts.verts);
  atomicStore(&counts.edgeCount, compactCounts.edges);
  atomicStore(&counts.triCount, compactCounts.tris);
