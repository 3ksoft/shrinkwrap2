  // Wynik rundy wygładzania (`smoothAir`) staje się powietrzem.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  air[i] = airNext[i];
