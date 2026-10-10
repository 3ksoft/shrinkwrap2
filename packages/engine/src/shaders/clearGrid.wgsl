  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  atomicStore(&dist[i], INF_BITS);
  air[i] = 0u;
  skin[i] = skinMax();
  atomicStore(&nearTri[i], NO_IDX);
  if (all(gid == vec3<u32>(0u))) {
    atomicStore(&mudStats.floodChanges, 0u);
    atomicStore(&mudStats.repairs, 0u);
    mudStats.area = 0.0;
    mudStats.volume = 0.0;
  }
