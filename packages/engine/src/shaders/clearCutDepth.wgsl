  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= params.res * params.res) { return; }
  atomicStore(&cutDepth[i], INF_BITS);
