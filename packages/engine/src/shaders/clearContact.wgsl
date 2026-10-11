  if (gid.x != 0u) { return; }
  atomicStore(&contactStats.minDist, 0x7f800000u);
  atomicStore(&contactStats.maxDist, 0u);
  atomicStore(&contactStats.frozen, 0u);
