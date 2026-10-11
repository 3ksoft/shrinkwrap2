  // Rzeźbienie z rzutu carvePass.view: powietrze to komórki, które kamera rzutu (w nieskończoności, po
  // stronie visView) widzi po linii prostej przez komórki z d > s. Linię prowadzi komórka startowa, czyli
  // ta, której poprzednik w kierunku promienia leży poza kratką. Krok po przekątnej (ujęcia izometryczne)
  // wymaga wolnej schodkowej ścieżki przez sąsiadów po ścianach i oznacza ją jako powietrze, więc
  // powietrze jest spójne po ścianach, a promień nie przemyka przez cienką ściankę po narożniku. Promień idzie tylko
  // przez komórki wolne razem z sąsiadami (`wide`), a komórki przy celu oddaje potem `widenAir`.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let dir = visView(carvePass.view);
  let step = vec3<i32>(-sign(dir));
  var cur = vec3<i32>(gid);
  if (inGrid(cur - step)) { return; }
  let axes = vec3<i32>(abs(step));
  let diagonal = axes.x + axes.y + axes.z > 1;
  for (var k = 0u; k < 3u * params.res; k++) {
    if (!inGrid(cur) || !wide(cur)) { return; }
    air[cellIndex(vec3<u32>(cur))] = 1u;
    let next = cur + step;
    if (diagonal) {
      // Sześć schodkowych ścieżek cur → next przez dwie komórki pośrednie; pierwsza wolna wygrywa.
      var found = false;
      for (var order = 0u; order < 6u && !found; order++) {
        let a = order / 2u;
        let b = (a + 1u + (order & 1u)) % 3u;
        let first = cur + axisVector(a) * step;
        let second = first + axisVector(b) * step;
        if (inGrid(first) && inGrid(second) && wide(first) && wide(second)) {
          air[cellIndex(vec3<u32>(first))] = 1u;
          air[cellIndex(vec3<u32>(second))] = 1u;
          found = true;
        }
      }
      if (!found) { return; }
    }
    cur = next;
  }
