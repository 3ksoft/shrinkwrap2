  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  visibility[i] = -1.0;
  let h = params.h;
  let d = bitcast<f32>(atomicLoad(&dist[i]));
  // Przy celu, ale nie na nim: tam gradient pola bez znaku jest pewny i wskazuje stronę komórki.
  // Po każdej stronie powierzchni jest komórka w tym przedziale (najbliższa w [0, h), następna h dalej).
  if (d <= 0.5 * h || d > 1.5 * h) { return; }
  let c = vec3<i32>(gid);
  if (any(c < vec3<i32>(1)) || any(c >= vec3<i32>(i32(params.res) - 1))) { return; }
  let g = fieldGradient(c);
  if (length(g) < 1e-6 * h) { return; }
  // Komórka mierzy widoczność swojej strony powierzchni: wewnątrz zamkniętego celu wychodzi 0.
  // Różnice centralne w komórce sięgają za załamanie pola bez znaku (|d − h|) i na skośnej powierzchni
  // przekrzywiają kierunek, więc normalna to gradient trójliniowy h dalej od powierzchni, gdzie cały
  // szablon leży po jednej stronie.
  let rough = normalize(g);
  let refined = fieldGradientAt(cellCenter(gid) + rough * h);
  let n = select(rough, normalize(refined), length(refined) > 0.2 * h);
  let p = cellCenter(gid) - d * n;
  // Widoczność z rzutów: promienie stożka tolerancji ważone cosinusem kąta do normalnej, czyli tak, jak
  // powierzchnia wygląda w rzucie. Rzut normalizuje suma cosinusów do osi, więc powierzchnia zwrócona prosto
  // do kamery i niczym niezasłonięta ma w nim 1, widziana ślizgowo mało, zasłonięta 0. v = średnia po
  // rzutach: z ilu stron i jak dobrze punkt widać. `bakeVisibility` dzieli ją przez maksimum po komórkach
  // (`visStats.maxVisible`), więc najlepiej widoczny punkt modelu ma 1.
  var v = 0.0;
  for (var view = 0u; view < VIS_VIEW_COUNT; view++) {
    var seen = 0.0;
    var norm = 0.0;
    for (var k = 0u; k < VIS_VIEW_RAYS; k++) {
      let dir = viewDirection(view, k);
      norm += dot(dir, visView(view));
      let c = dot(dir, n);
      if (c > 0.0 && rayEscapes(cellCenter(gid), p, dir, n)) { seen += c; }
    }
    v += seen / norm / f32(VIS_VIEW_COUNT);
  }
  visibility[i] = v;
  atomicAdd(&visStats.cells, 1u);
  atomicMax(&visStats.maxVisible, bitcast<u32>(v));
  atomicAdd(&visStats.sumVisible, u32(round(v * 1000.0)));
  if (v > 0.0) {
    atomicAdd(&visStats.visibleCells, 1u);
    atomicMin(&visStats.minVisible, bitcast<u32>(v));
  }
