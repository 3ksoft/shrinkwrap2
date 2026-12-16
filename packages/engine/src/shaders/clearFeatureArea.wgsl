  if (any(gid >= vec3u(params.res))) { return; }
  atomicStore(&featureArea[cellIndex(gid)], 0u);
