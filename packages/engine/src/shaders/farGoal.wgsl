  // Cel dociągania odwzorowaniem poza zasięgiem kubełków celu, przed `mapGoal`, który nadpisuje go dokładnym celem, gdy
  // cel jest w zasięgu. Zasięg kubełków (`targetBinReach()`) przy res < 64 jest krótszy niż TARGET_REACH · h, a przy res 32
  // i 16 krótszy niż skin, więc bez tego folia przy niskiej rozdzielczości zostawała na skinie. Wierzchołek z masą bliżej
  // celu niż TARGET_REACH · h (tyle widzą kubełki przy res ≥ 64, więc tam nic się tu nie dzieje) idzie w stronę punktu celu
  // z `nearTri` (`nearestTargetPoint`) o dolne ograniczenie odległości od celu minus offset. Odległość do porównania z
  // TARGET_REACH · h to pole `dist` trójliniowo: wierzchołek Surface Nets na powierzchni błotka leży na jego izopowierzchni
  // (skin), a odległość do punktu z `nearTri` przy trójkątach celu dużo mniejszych od komórki bywa o h za duża i zostawiała
  // takie wierzchołki na skinie. Dolne ograniczenie: zasięg kubełków (nic w nim nie ma) albo pole w ośmiu komórkach wokół
  // (dokładne w pasie `reach()`, odległość jest 1-Lipschitz), więc krok nie schodzi bliżej celu niż offset. Ono trafia też
  // do `wrapVerts.dist` (zapas kroku kontaktu cięciw). Reszta dostaje krok 0.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  pullDir[i] = vec4f(0.0);
  let p = verts[i].pos;
  let reachBins = targetBinReach();
  if (verts[i].invMass <= 0.0 || reachBins >= TARGET_REACH * params.h) { return; }
  let near = nearestTargetPoint(p);
  let d = distance(p, near.xyz);
  if (near.w == 0.0 || d < 1e-12) { return; }
  let u = (p - params.origin) / params.h - 0.5;
  let base = vec3<i32>(floor(u));
  let f = u - floor(u);
  var low = reachBins;
  var estimate = 0.0;
  for (var k = 0u; k < 8u; k++) {
    let o = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
    let c = base + vec3<i32>(o);
    if (!inGrid(c)) { return; }
    let field = min(reach(), bitcast<f32>(atomicLoad(&dist[cellIndex(vec3<u32>(c))])));
    low = max(low, field - distance(p, cellCenter(vec3<u32>(c))));
    let w = select(1.0 - f, f, o == vec3u(1u));
    estimate += w.x * w.y * w.z * field;
  }
  if (estimate > TARGET_REACH * params.h) { return; }
  let step = min(low, d) - wrapVerts[i].offset;
  if (step <= 0.0) { return; }
  pullDir[i] = vec4f((p - near.xyz) / d, -step);
  wrapVerts[i].dist = low;
