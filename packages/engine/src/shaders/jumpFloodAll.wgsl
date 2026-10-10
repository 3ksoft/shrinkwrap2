  if (any(gid >= vec3<u32>(params.res))) { return; }
  nearDst[cellIndex(gid)] = jumpNearest(gid, i32(jump.step));
