  // Nowe indeksy żywych wierzchołków, krawędzi i trójkątów (suma prefiksowa w jednej grupie, jak CSR) i ich
  // liczby w `compactCounts`; martwe dostają DEAD. Liczniki `counts` zostają stare do `finishCompact`.
  let total = array<u32, 3>(atomicLoad(&counts.vertCount), atomicLoad(&counts.edgeCount), atomicLoad(&counts.triCount));
  var kept = array<u32, 3>(0u, 0u, 0u);
  for (var kind = 0u; kind < 3u; kind++) {
    let n = total[kind];
    let chunk = (n + SCAN_GROUP - 1u) / SCAN_GROUP;
    let begin = min(lix * chunk, n);
    let end = min(begin + chunk, n);
    var sum = 0u;
    for (var i = begin; i < end; i++) {
      sum += select(0u, 1u, alive(kind, i));
    }
    scanPartials[lix] = sum;
    workgroupBarrier();
    if (lix == 0u) {
      var running = 0u;
      for (var t = 0u; t < SCAN_GROUP; t++) {
        let s = scanPartials[t];
        scanPartials[t] = running;
        running += s;
      }
      kept[kind] = running;
    }
    workgroupBarrier();
    var next = scanPartials[lix];
    for (var i = begin; i < end; i++) {
      if (kind == 0u) {
        vertIndex[i] = select(DEAD, next, alive(0u, i));
      } else if (kind == 1u) {
        edgeIndex[i] = select(DEAD, next, alive(1u, i));
      } else {
        triIndex[i] = select(DEAD, next, alive(2u, i));
      }
      if (alive(kind, i)) { next++; }
    }
    workgroupBarrier();
  }
  if (lix == 0u) {
    compactCounts.verts = kept[0];
    compactCounts.edges = kept[1];
    compactCounts.tris = kept[2];
  }
