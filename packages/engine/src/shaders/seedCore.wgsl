  // Rdzeń powietrza: komórki z głębokością K, do których flood (`floodCore`) dojdzie od brzegu kratki przez takie same
  // komórki, i obszar za płaszczyzną odcięcia (zawsze powietrze). Przeloty szersze niż ok. 2K komórek należą do rdzenia,
  // a wnęka dostępna tylko przez wąski przelot nie.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let last = params.res - 1u;
  let onBorder = any(gid == vec3<u32>(0u)) || any(gid == vec3<u32>(last));
  let i = cellIndex(gid);
  air[i] = select(0u, 1u, cutCell(gid) || (onBorder && airDepth[i] >= params.tunnelRadius));
