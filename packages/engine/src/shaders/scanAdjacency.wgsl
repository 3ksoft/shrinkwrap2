  // CSR: początek listy wierzchołka to suma stopni wierzchołków przed nim. Jedna grupa, każdy wątek
  // skanuje swój kawałek; stopień przechodzi do `adjacency.count`, a `vertDegree` wraca do 0 jako
  // licznik wypełniania dla `fillAdjacency`.
  let n = atomicLoad(&counts.vertCount);
  let chunk = (n + SCAN_GROUP - 1u) / SCAN_GROUP;
  let begin = min(lix * chunk, n);
  let end = min(begin + chunk, n);
  var sum = 0u;
  for (var i = begin; i < end; i++) { sum += atomicLoad(&vertDegree[i]); }
  scanPartials[lix] = sum;
  workgroupBarrier();
  if (lix == 0u) {
    var running = 0u;
    for (var t = 0u; t < SCAN_GROUP; t++) {
      let s = scanPartials[t];
      scanPartials[t] = running;
      running += s;
    }
  }
  workgroupBarrier();
  var start = scanPartials[lix];
  for (var i = begin; i < end; i++) {
    let d = atomicExchange(&vertDegree[i], 0u);
    adjacency[i].start = start;
    adjacency[i].count = d;
    start += d;
  }
