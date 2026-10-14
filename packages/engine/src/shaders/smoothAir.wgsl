  // Runda wygładzania powietrza po rzeźbieniu liniami (wynik do `airNext`, `commitAir` przepisuje): wolna komórka błotka
  // (d > s) z powietrzem po co najmniej SMOOTH_FACES ścianach staje się powietrzem (sterczące sześciany i grzbiety, piramidki na
  // pokrywie), a komórka powietrza z błotkiem po co najmniej SMOOTH_FACES ścianach błotkiem (ślepe dołki i rowki po płytkim
  // kopaniu). Skin przy celu (d ≤ s) zostaje błotkiem. Brzeg kratki liczy się jak powietrze.
  const SMOOTH_FACES = 4u;
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let c = vec3<i32>(gid);
  let i = cellIndex(gid);
  var open = 0u;
  for (var n = 0u; n < 6u; n++) {
    let q = c + axisVector(n / 2u) * select(-1, 1, n % 2u == 0u);
    if (!inGrid(q) || air[cellIndex(vec3<u32>(q))] != 0u) { open++; }
  }
  var a = air[i];
  if (a == 0u && open >= SMOOTH_FACES && free(c)) { a = 1u; }
  if (a != 0u && 6u - open >= SMOOTH_FACES) { a = 0u; }
  airNext[i] = a;
