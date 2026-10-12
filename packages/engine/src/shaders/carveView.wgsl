  // Rzeźbienie z rzutu carvePass.view: powietrze to komórki, które kamera rzutu (w nieskończoności, po
  // stronie visView) widzi po linii prostej przez komórki z d > s. Linię prowadzi komórka startowa, czyli
  // ta, której poprzednik w kierunku promienia leży poza kratką. Krok po przekątnej (ujęcia izometryczne)
  // wymaga wolnej schodkowej ścieżki przez sąsiadów po ścianach i oznacza ją jako powietrze, więc
  // powietrze jest spójne po ścianach, a promień nie przemyka przez cienką ściankę po narożniku. Promień idzie tylko
  // przez komórki wolne razem z sąsiadami (`wide`), a komórki przy celu oddaje potem `widenAir`.
  // Szablon zgrubny (`allowed`): odcinek linii przez komórki z dala od powietrza zgrubnego wchodzi tylko wtedy, gdy linia
  // wychodzi z niego z powrotem do dozwolonej komórki w COARSE_THROUGH krokach (otwór na wylot przez ściankę);
  // kończący się w nim (otwór ślepy) albo dłuższy (przejście przez wnętrze bryły) odpada.
  // Pierwszy przebieg liczy, ile kroków linii przyjąć, drugi je oznacza.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let dir = visView(carvePass.view);
  let step = vec3<i32>(-sign(dir));
  let start = vec3<i32>(gid);
  if (inGrid(start - step)) { return; }
  let axes = vec3<i32>(abs(step));
  let diagonal = axes.x + axes.y + axes.z > 1;
  var commit = 0u;
  for (var pass_ = 0u; pass_ < 2u; pass_++) {
    var cur = start;
    for (var k = 0u; k < 3u * params.res; k++) {
      if (pass_ == 1u && k >= commit) { return; }
      if (!inGrid(cur) || !wide(cur)) { break; }
      if (pass_ == 0u) {
        if (allowed(cur)) { commit = k + 1u; }
        else if (k >= commit + COARSE_THROUGH) { break; }
      }
      if (pass_ == 1u) { air[cellIndex(vec3<u32>(cur))] = 1u; }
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
            if (pass_ == 1u) {
              air[cellIndex(vec3<u32>(first))] = 1u;
              air[cellIndex(vec3<u32>(second))] = 1u;
            }
            found = true;
          }
        }
        if (!found) { break; }
      }
      cur = next;
    }
    if (commit == 0u) { return; }
  }
