  // Kostka 2^l komórek dualnych na poziomie l = adaptPass.level. Scala się, gdy dzieci (kostki poziomu
  // l − 1) są scalone, topologia się nie zmieni (Ju i in. 2002, „Dual Contouring of Hermite Data”):
  // narożniki grubej komórki nie tworzą konfiguracji krytycznej, a znak w środku każdej krawędzi, ściany
  // i samej kostki jest równy znakowi któregoś z jej narożników, i gdy cel jest mało widoczny albo
  // powierzchnia w kostce jest płaska: wierzchołki drobne odchylają się od płaszczyzny najwyżej o
  // `visibleTolerance(v)` · h (widoczne ciasno, zakryte według `params.adaptTolerance`).
  let level = adaptPass.level;
  let size = 1u << level;
  let half = size >> 1u;
  let base = gid * size;
  // Kostka może wystawać za kratkę (próbki poza nią to powietrze), żeby powierzchnia przy górnym brzegu
  // scalała się jak przy dolnym; dzieci w całości poza kratką nie mają powierzchni i się nie liczą.
  if (any(base >= vec3<u32>(params.res - 1u))) { return; }
  let rep = cellIndex(base);
  var v = -1.0;
  for (var k = 0u; k < 8u; k++) {
    let corner = base + cornerOffset(k) * half;
    if (any(corner >= vec3<u32>(params.res - 1u))) { continue; }
    let child = cellIndex(corner);
    if (level > 1u && (cellLevel[child] & (1u << (level - 1u))) == 0u) { return; }
    v = max(v, blockVis[child]);
  }
  // Widoczność kostki czyta poziom wyżej; dziecko 0 to ta sama komórka, ale wątek czytał je już wyżej.
  blockVis[rep] = v;
  var open = 0u;
  for (var k = 0u; k < 8u; k++) {
    if (!solid(base + cornerOffset(k) * size)) { open |= 1u << k; }
  }
  if (criticalCorners(open) != 0u) { return; }
  for (var axis = 0u; axis < 3u; axis++) {
    let ea = axisStep(axis);
    let eb = axisStep((axis + 1u) % 3u);
    let ec = axisStep((axis + 2u) % 3u);
    // Krawędzie wzdłuż osi: środek ma znak któregoś końca.
    for (var j = 0u; j < 4u; j++) {
      let start = base + (eb * (j & 1u) + ec * (j >> 1u)) * size;
      let mid = solid(start + ea * half);
      if (mid != solid(start) && mid != solid(start + ea * size)) { return; }
    }
    // Ściany prostopadłe do osi: środek ma znak któregoś z czterech narożników.
    for (var side = 0u; side < 2u; side++) {
      let corner = base + ea * (side * size);
      let center = solid(corner + (eb + ec) * half);
      let same = center == solid(corner) || center == solid(corner + eb * size) || center == solid(corner + ec * size) || center == solid(corner + (eb + ec) * size);
      if (!same) { return; }
    }
  }
  let center = solid(base + vec3<u32>(half));
  var same = false;
  for (var k = 0u; k < 8u; k++) {
    if (solid(base + cornerOffset(k) * size) == center) { same = true; }
  }
  if (!same) { return; }
  let blockY = params.origin.y + (f32(base.y) + 0.5 * f32(size)) * params.h;
  if (faceWeight(blockY) > 0.5) { return; }
  if (level > visibilityLevel(v) && blockDeviation(base, size) > faceTolerance(v, blockY) * params.h) { return; }
  cellLevel[rep] |= 1u << level;
