  let n = targetBinRes();
  if (any(gid >= vec3<u32>(n))) { return; }
  atomicStore(&targetBinCount[targetBinIndex(gid)], 0u);
  if (all(gid == vec3<u32>(0u))) { atomicStore(&contactStats.binOverflow, 0u); }
