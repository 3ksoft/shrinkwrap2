  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  nearCell[i] = select(NO_IDX, i, atomicLoad(&nearTri[i]) != NO_IDX);
