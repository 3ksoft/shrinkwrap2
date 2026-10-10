  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  atomicStore(&foilDist[i], INF_BITS);
  atomicStore(&foilTri[i], NO_IDX);
  if (all(gid == vec3<u32>(0u))) {
    atomicStore(&gapStats.maxDist, 0u);
    atomicStore(&gapStats.unreached, 0u);
    for (var k = 0u; k < GAP_HIST_BINS; k++) { atomicStore(&gapHistogram[k], 0u); }
  }
