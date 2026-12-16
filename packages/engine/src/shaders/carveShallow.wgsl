  // Płytkie kopanie po rzeźbieniu na wylot: linia kierunku carvePass.view mod CARVE_LINES (zwrot z carvePass.view /
  // CARVE_LINES), która trafia w model, kopie od ostatniej komórki powietrza na wylot do celu, gdy błotka po drodze jest
  // najwyżej `params.carveDepth` kroków: płytkie wklęsłości (oczodoły, fałdy) się otwierają, głębokie (dno misy, wnętrze
  // kotła) zostają zamknięte. Czyta tylko powietrze na wylot (1), pisze AIR_SHALLOW, więc nie zależy od kolejności wątków.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let dir = carveDirection(carvePass.view % CARVE_LINES) * select(1.0, -1.0, carvePass.view >= CARVE_LINES);
  let start = vec3<i32>(gid);
  let last = i32(params.res) - 1;
  var entry = false;
  for (var a = 0u; a < 3u; a++) {
    entry = entry || (dir[a] > 1e-6 && start[a] == 0) || (dir[a] < -1e-6 && start[a] == last);
  }
  if (!entry) { return; }
  // Promień wchodzący do kratki po odciętej stronie może dotrzeć do zachowanej
  // części tylko przez pokrywkę. Ukośne wejście z zachowanego boku nadal kopie.
  if (params.digLid != 0u && cutCell(gid)) { return; }
  let step = vec3<i32>(sign(dir));
  let inv = 1.0 / max(abs(dir), vec3f(1e-9));
  // Pierwszy przebieg: ostatnie powietrze na wylot przed celem i krok, na którym linia staje przy celu.
  var cur = start;
  var next = 0.5 * inv;
  var begin = 0u;
  var stop = 0u;
  for (var k = 0u; k < 3u * params.res; k++) {
    if (!inGrid(cur)) { return; }
    if (wideMask[cellIndex(vec3<u32>(cur))] < 2u) {
      stop = k;
      break;
    }
    if (air[cellIndex(vec3<u32>(cur))] == 1u) { begin = k + 1u; }
    var axis = 0u;
    if (next.y < next[axis]) { axis = 1u; }
    if (next.z < next[axis]) { axis = 2u; }
    cur[axis] += step[axis];
    next[axis] += inv[axis];
  }
  if (begin == 0u || stop <= begin || f32(stop - begin) > params.carveDepth) { return; }
  // Drugi przebieg: komórki błotka od `begin` do celu.
  cur = start;
  next = 0.5 * inv;
  for (var k = 0u; k < stop; k++) {
    if (k >= begin) {
      let i = cellIndex(vec3<u32>(cur));
      if (air[i] == 0u) { air[i] = AIR_SHALLOW; }
    }
    var axis = 0u;
    if (next.y < next[axis]) { axis = 1u; }
    if (next.z < next[axis]) { axis = 2u; }
    cur[axis] += step[axis];
    next[axis] += inv[axis];
  }
