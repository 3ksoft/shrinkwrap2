  // Liczniki po kompaktowaniu lustra (bez statystyki kolapsów, jak w `finishCompact`).
  if (gid.x != 0u) { return; }
  atomicStore(&counts.vertCount, compactCounts.verts);
  atomicStore(&counts.edgeCount, compactCounts.edges);
  atomicStore(&counts.triCount, compactCounts.tris);
