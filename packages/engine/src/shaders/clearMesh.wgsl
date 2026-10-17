  if (gid.x != 0u) { return; }
  atomicStore(&counts.vertCount, 0u);
  atomicStore(&counts.edgeCount, 0u);
  atomicStore(&counts.triCount, 0u);
  atomicStore(&meshStats.nonManifoldEdges, 0u);
  atomicStore(&meshStats.openQuads, 0u);
  atomicStore(&meshStats.overflow, 0u);
  atomicStore(&meshStats.flips, 0u);
  atomicStore(&meshStats.collapses, 0u);
  atomicStore(&meshStats.simplified, 0u);
  atomicStore(&meshStats.repaired, 0u);
  atomicStore(&meshStats.repairRounds, 0u);
  meshStats.area = 0.0;
  meshStats.volume = 0.0;
