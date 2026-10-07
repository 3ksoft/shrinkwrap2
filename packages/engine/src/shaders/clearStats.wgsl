  if (gid.x != 0u) { return; }
  atomicStore(&stats.maxResidual, 0u);
  atomicStore(&stats.sumResidual, 0u);
