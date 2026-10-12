  // Sondy rzeźbienia: w każdej kostce PROBE_BLOCK³ komórek komórka powietrza najdalej od celu, w odległości od
  // PROBE_NEAR do PROBE_FAR h (atomowe maksimum klucza: odległość w 1/256 h, potem numer komórki w kostce).
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  if (air[i] == 0u) { return; }
  let d = bitcast<f32>(atomicLoad(&dist[i])) / params.h;
  if (d < PROBE_NEAR || d > PROBE_FAR) { return; }
  let blocks = (params.res + PROBE_BLOCK - 1u) / PROBE_BLOCK;
  let b = gid / PROBE_BLOCK;
  let local = gid % PROBE_BLOCK;
  let key = ((u32(d * 256.0) + 1u) << 6u) | ((local.z * PROBE_BLOCK + local.y) * PROBE_BLOCK + local.x);
  atomicMax(&probeSlots[(b.z * blocks + b.y) * blocks + b.x], key);
