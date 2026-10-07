  if (any(gid >= vec3<u32>(grid.res))) { return; }
  let i = cellIndex(gid);
  atomicStore(&dist[i], INF_BITS);
  air[i] = 0u;
  if (all(gid == vec3<u32>(0u))) {
    atomicStore(&mudStats.floodChanges, 0u);
    mudStats.area = 0.0;
    mudStats.volume = 0.0;
  }
