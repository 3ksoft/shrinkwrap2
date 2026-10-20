  // Koniec rundy wygładzania skali: średnia z `spreadScale` staje się skalą.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  wrapVerts[i].scale = wrapVerts[i].offset;
