  // Dogrywka: kandydat, którego klucz wygrał na a, b i wszystkich ich sąsiadach, zgłasza numer krawędzi + 1
  // (atomowe maksimum w `tieClaim`). Różni się od klucza tylko przy równych kluczach, a gwarantuje, że wygrane
  // kolapsy w rundzie mają rozłączne otoczenia.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let e = edges[k];
  let ends = array<u32, 2>(e.a, e.b);
  for (var s = 0u; s < 2u; s++) {
    let v = ends[s];
    if (atomicLoad(&vertClaim[v]) != key) { return; }
    let adj = adjacency[v];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
      if (atomicLoad(&vertClaim[otherEnd(vertEdges[j], v)]) != key) { return; }
    }
  }
  for (var s = 0u; s < 2u; s++) {
    let v = ends[s];
    atomicMax(&tieClaim[v], k + 1u);
    let adj = adjacency[v];
    for (var j = adj.start; j < adj.start + adj.count; j++) { atomicMax(&tieClaim[otherEnd(vertEdges[j], v)], k + 1u); }
  }
