  if (any(gid >= vec3u(params.res))) { return; }
  let i = cellIndex(gid);
  fineAir[i] = air[i];
