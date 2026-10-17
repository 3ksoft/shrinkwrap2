  // Nowe liczniki siatki po rundzie naprawy; liczba napraw to ubytek wierzchołków.
  if (gid.x != 0u) { return; }
  let removed = atomicLoad(&counts.vertCount) - compactCounts.verts;
  atomicAdd(&meshStats.repaired, removed);
  if (removed > 0u) { atomicAdd(&meshStats.repairRounds, 1u); }
  atomicStore(&counts.vertCount, compactCounts.verts);
  atomicStore(&counts.edgeCount, compactCounts.edges);
  atomicStore(&counts.triCount, compactCounts.tris);
