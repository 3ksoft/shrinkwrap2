  // Runda zasięgu odrostu: minimum z 26 sąsiadów + 1 po dawnym powietrzu, w miejscu jak `erodeAir`; po K rundach
  // dokładnie min(odległość od rdzenia, K + 1).
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  var d = airDepth[i];
  if (d == 0u || d == NO_IDX) { return; }
  let c = vec3<i32>(gid);
  for (var k = 0u; k < 27u; k++) {
    if (k == 13u) { continue; }
    let n = c + vec3<i32>(i32(k % 3u) - 1, i32((k / 3u) % 3u) - 1, i32(k / 9u) - 1);
    if (!inGrid(n)) { continue; }
    let e = airDepth[cellIndex(vec3<u32>(n))];
    if (e != NO_IDX) { d = min(d, e + 1u); }
  }
  airDepth[i] = d;
