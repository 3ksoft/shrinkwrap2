  // Rzeźbienie linią kierunku carvePass.view (`carveDirection`): komórka jest błotkiem, dopóki nie przejdzie przez nią linia
  // na wylot, czyli od brzegu do brzegu kratki przez komórki z d > s, nigdzie nie dotykając modelu. Taka linia cała staje
  // się powietrzem, a linia, która trafia w model, nie rzeźbi nic: wnęka widoczna tylko z jednej strony (dno misy, wnętrze
  // kotła, ślepy otwór) zostaje zamknięta, a otwór na wylot się otwiera. Linie kierunku startują ze środków komórek ścian
  // kratki, przez które wchodzą, i idą krokami po ścianach komórek (DDA), więc powietrze jest spójne po ścianach, a linia
  // nie przemyka przez cienką ściankę po narożniku. Linia idzie tylko przez komórki wolne razem z sąsiadami (`wideMask`), a
  // komórki przy celu oddaje potem `widenAir`. Pierwszy przebieg sprawdza, czy linia wychodzi na wylot, drugi ją oznacza.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  // Kierunki od CARVE_LINES w górę: te same linie przez wąskie szczeliny (komórki tylko wolne, bez korytarza), też tylko
  // na wylot: szpara między palcami przechodzi na wylot, ale jest węższa niż korytarz.
  let need = select(2u, 1u, carvePass.view >= CARVE_LINES);
  let dir = carveDirection(carvePass.view % CARVE_LINES);
  let start = vec3<i32>(gid);
  let last = i32(params.res) - 1;
  var entry = false;
  for (var a = 0u; a < 3u; a++) {
    entry = entry || (dir[a] > 1e-6 && start[a] == 0) || (dir[a] < -1e-6 && start[a] == last);
  }
  if (!entry) { return; }
  let step = vec3<i32>(sign(dir));
  let inv = 1.0 / max(abs(dir), vec3f(1e-9));
  for (var pass_ = 0u; pass_ < 2u; pass_++) {
    var cur = start;
    var next = 0.5 * inv;
    var through = false;
    for (var k = 0u; k < 3u * params.res; k++) {
      if (!inGrid(cur)) {
        through = true;
        break;
      }
      if (wideMask[cellIndex(vec3<u32>(cur))] < need) { break; }
      if (pass_ == 1u) { air[cellIndex(vec3<u32>(cur))] = 1u; }
      var axis = 0u;
      if (next.y < next[axis]) { axis = 1u; }
      if (next.z < next[axis]) { axis = 2u; }
      cur[axis] += step[axis];
      next[axis] += inv[axis];
    }
    if (!through) { return; }
  }
