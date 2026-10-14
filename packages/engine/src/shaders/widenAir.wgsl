  // Runda carvePass.view (0…CARVE_WIDTH − 1) poszerzenia powietrza po rzeźbieniu: wolna komórka bez powietrza z sąsiadem
  // po ścianie, który jest powietrzem z rzeźbienia (1 albo AIR_SHALLOW) albo z wcześniejszej rundy (air w 2…runda + 1),
  // dostaje runda + 2.
  // Wartości z bieżącej rundy się nie czyta, więc wynik nie zależy od kolejności wątków. Oddaje komórki przy celu, przez
  // które promień nie szedł, bo ich sąsiad nie jest wolny (`wide`).
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let c = vec3<i32>(gid);
  let i = cellIndex(gid);
  if (air[i] != 0u || !free(c)) { return; }
  let round = carvePass.view;
  for (var n = 0u; n < 6u; n++) {
    let q = c + axisVector(n / 2u) * select(-1, 1, n % 2u == 0u);
    if (!inGrid(q)) { continue; }
    let a = air[cellIndex(vec3<u32>(q))];
    if (a != 0u && (a <= round + 1u || a == AIR_SHALLOW)) {
      air[i] = round + 2u;
      return;
    }
  }
