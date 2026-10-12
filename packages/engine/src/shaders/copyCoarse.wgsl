  // Po przebiegu zgrubnym (kratka res / COARSE) jego powietrze staje się szablonem dla kratki pełnej.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= params.res * params.res * params.res) { return; }
  coarseAir[i] = select(0u, 1u, air[i] != 0u);
