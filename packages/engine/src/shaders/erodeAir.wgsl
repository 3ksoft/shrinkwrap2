  // Runda głębokości powietrza: minimum z 26 sąsiadów + 1 (poza kratką powietrze, nie ogranicza). W miejscu: wartości
  // tylko maleją i nie spadają poniżej prawdziwej odległości, a każda runda jest co najmniej krokiem Jacobiego, więc po
  // K rundach wynik to dokładnie min(odległość, K), niezależnie od kolejności wątków.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  var d = airDepth[i];
  if (d == 0u) { return; }
  let c = vec3<i32>(gid);
  for (var k = 0u; k < 27u; k++) {
    if (k == 13u) { continue; }
    let n = c + vec3<i32>(i32(k % 3u) - 1, i32((k / 3u) % 3u) - 1, i32(k / 9u) - 1);
    if (!inGrid(n)) { continue; }
    d = min(d, airDepth[cellIndex(vec3<u32>(n))] + 1u);
  }
  airDepth[i] = d;
