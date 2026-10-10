  if (gid.x != 0u) { return; }
  atomicStore(&visStats.cells, 0u);
  atomicStore(&visStats.visibleCells, 0u);
  atomicStore(&visStats.minVisible, 0x7f800000u);
  atomicStore(&visStats.maxVisible, 0u);
  atomicStore(&visStats.sumVisible, 0u);
