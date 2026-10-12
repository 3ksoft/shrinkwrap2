  // Szablon zgrubny wyłączony: wszystkie komórki zgrubne to powietrze (`allowed` zawsze prawda).
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= arrayLength(&coarseAir)) { return; }
  coarseAir[i] = 1u;
