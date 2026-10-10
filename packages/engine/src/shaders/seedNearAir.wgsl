  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  nearAir[i] = select(NO_IDX, i, air[i] != 0u);
  if (all(gid == vec3<u32>(0u))) {
    atomicStore(&wrapStats.maxBurial, 0u);
    atomicStore(&wrapStats.cells, 0u);
    atomicStore(&wrapStats.unreached, 0u);
  }
