  if (any(gid >= vec3<u32>(params.res - 1u))) { return; }
  var open = 0u;
  for (var k = 0u; k < 8u; k++) {
    if (!solid(gid + cornerOffset(k))) { open |= 1u << k; }
  }
  if (open == 0u || open == 255u) { return; }
  // Konfiguracje krytyczne kostki 2×2×2: szachownica na ścianie albo para przeciwległych
  // narożników różna od pozostałych sześciu. Bez nich komórka ma jeden płat powierzchni.
  // Naprawa tylko dopycha błotko: powietrze z konfiguracji staje się ścianą floodu przez podniesienie
  // lokalnego skinu do odległości (s = d). `dist` zostaje czystą odległością od celu. Czyta wyłącznie
  // `air`, a pisze wyłącznie `skin`, więc wynik nie zależy od kolejności wątków. `air` odbudowuje
  // następny seed i flood.
  let flip = criticalCorners(open);
  if (flip == 0u) { return; }
  var count = 0u;
  for (var k = 0u; k < 8u; k++) {
    if ((flip & (1u << k)) == 0u) { continue; }
    let i = cellIndex(gid + cornerOffset(k));
    skin[i] = max(skin[i], bitcast<f32>(atomicLoad(&dist[i])));
    count++;
  }
  atomicAdd(&mudStats.repairs, count);
