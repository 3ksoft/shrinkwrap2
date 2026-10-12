  // Promień `ray` (z PROBE_RAYS, Fibonacci na sferze) sondy z kostki `slot`: idzie od komórki sondy krokami po ścianach
  // komórek (DDA) przez komórki wolne z sąsiadami (`wide`), najwyżej PROBE_REACH komórek. Linia staje się powietrzem tylko,
  // gdy promień wychodzi z kratki albo kończy się przy trójkącie celu, który rzuty widzą (`targetVisibility` ≥ PROBE_SEEN,
  // najbliższy trójkąt komórki stopu albo jej sąsiada, `nearTri`): sonda czyści kąty wklęsłe przy widocznym celu, a nie
  // wnętrze płaszcza pod połą ani głębokie otwory, które rzeźbienie z rzutów zapycha. Sonda leży w powietrzu połączonym z
  // brzegiem kratki, a krok po ścianie zostawia nowe powietrze połączone, więc folia nie dostaje wewnętrznych powłok.
  // Szablon zgrubny jak w `carveView`: linia idzie do ostatniej komórki przy powietrzu zgrubnym przed stopem.
  let t = gid.y * nwg.x * 64u + gid.x;
  let blocks = (params.res + PROBE_BLOCK - 1u) / PROBE_BLOCK;
  let slot = t / PROBE_RAYS;
  if (slot >= blocks * blocks * blocks) { return; }
  let key = atomicLoad(&probeSlots[slot]);
  if (key == 0u) { return; }
  let local = key & 63u;
  let b = vec3<u32>(slot % blocks, (slot / blocks) % blocks, slot / (blocks * blocks));
  let start = vec3<i32>(b * PROBE_BLOCK + vec3<u32>(local % PROBE_BLOCK, (local / PROBE_BLOCK) % PROBE_BLOCK, local / (PROBE_BLOCK * PROBE_BLOCK)));
  let k = f32(t % PROBE_RAYS) + 0.5;
  let z = 1.0 - 2.0 * k / f32(PROBE_RAYS);
  let phi = 2.399963 * k;
  let r = sqrt(max(0.0, 1.0 - z * z));
  let dir = vec3f(r * cos(phi), r * sin(phi), z);
  let step = vec3<i32>(sign(dir));
  let inv = 1.0 / max(abs(dir), vec3f(1e-9));
  // Pierwszy przebieg: dokąd promień dochodzi i czy linię wolno wyrzeźbić.
  var cur = start;
  var next = 0.5 * inv;
  var steps = 0u;
  var commit = 0u;
  var carve = false;
  for (; steps < 3u * params.res; steps++) {
    var axis = 0u;
    if (next.y < next[axis]) { axis = 1u; }
    if (next.z < next[axis]) { axis = 2u; }
    if (next[axis] > PROBE_REACH) { return; }
    cur[axis] += step[axis];
    next[axis] += inv[axis];
    if (!inGrid(cur)) {
      carve = true;
      break;
    }
    if (!wide(cur)) {
      carve = seenNear(cur);
      break;
    }
    if (allowed(cur)) { commit = steps + 1u; }
    else if (steps >= commit + COARSE_THROUGH) { break; }
  }
  if (!carve) { return; }
  // Drugi przebieg: ta sama linia do komórki przed stopem.
  cur = start;
  next = 0.5 * inv;
  for (var s = 0u; s < commit; s++) {
    var axis = 0u;
    if (next.y < next[axis]) { axis = 1u; }
    if (next.z < next[axis]) { axis = 2u; }
    cur[axis] += step[axis];
    next[axis] += inv[axis];
    // Komórka z sąsiadami po ścianach (wolnymi, bo `wide`): linia schodkowa szerokości komórki zostawiała w błotku
    // konfiguracje krytyczne, których naprawa przed rzeźbieniem już nie widzi (krawędzie nierozmaitościowe).
    air[cellIndex(vec3<u32>(cur))] = 1u;
    for (var n = 0u; n < 6u; n++) {
      let q = cur + axisVector(n / 2u) * select(-1, 1, n % 2u == 0u);
      if (inGrid(q)) { air[cellIndex(vec3<u32>(q))] = 1u; }
    }
  }
