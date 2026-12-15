  // Zamykanie tuneli (`Params.tunnelRadius` = K komórek, 0 wyłącza) po floodzie albo liniach na wylot i po płaszczyźnie
  // odcięcia: otwarcie powietrza z kontrolą topologii. Głębokość komórki powietrza to odległość od błotka w krokach
  // kratki (Czebyszew), najwyżej K; błotko ma 0. Tu start: powietrze K, błotko 0, potem K rund `erodeAir`.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  airDepth[i] = select(0u, params.tunnelRadius, air[i] != 0u);
