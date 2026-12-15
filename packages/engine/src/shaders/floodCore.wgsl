  // Flood rdzenia jak `floodAxis`, ale przechodzi tylko przez komórki z głębokością K i obszar za płaszczyzną odcięcia;
  // przy pokrywce obszar za płaszczyzną jest powietrzem z `seedCore`, ale floodu nie przepuszcza (`lidCell`), inaczej
  // rdzeń wszedłby od spodu do wnętrza, do którego flood dotarł tylko wąskimi przelotami.
  if (gid.x >= params.res || gid.y >= params.res) { return; }
  var step = vec3<u32>(1u, 0u, 0u);
  var base = vec3<u32>(0u, gid.x, gid.y);
  if (sweep.axis == 1u) {
    step = vec3<u32>(0u, 1u, 0u);
    base = vec3<u32>(gid.x, 0u, gid.y);
  } else if (sweep.axis == 2u) {
    step = vec3<u32>(0u, 0u, 1u);
    base = vec3<u32>(gid.x, gid.y, 0u);
  }
  var changes = 0u;
  var carry = false;
  for (var k = 0u; k < params.res; k++) {
    let c = base + step * k;
    let i = cellIndex(c);
    if (lidCell(c) || (airDepth[i] < params.tunnelRadius && !cutCell(c))) { carry = false; continue; }
    if (air[i] != 0u) { carry = true; continue; }
    if (carry) { air[i] = 1u; changes++; }
  }
  carry = false;
  for (var k = params.res; k > 0u; k--) {
    let c = base + step * (k - 1u);
    let i = cellIndex(c);
    if (lidCell(c) || (airDepth[i] < params.tunnelRadius && !cutCell(c))) { carry = false; continue; }
    if (air[i] != 0u) { carry = true; continue; }
    if (carry) { air[i] = 1u; changes++; }
  }
  if (changes > 0u) { atomicAdd(&mudStats.floodChanges, changes); }
