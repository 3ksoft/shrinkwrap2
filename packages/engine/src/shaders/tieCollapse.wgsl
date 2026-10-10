  // Dogrywka: kandydat, którego klucz wygrał wszystkie trójkąty wachlarzy a i b (`ringClaim`), zgłasza numer
  // krawędzi + 1 (atomowe maksimum w `tieClaim`). Różni się od klucza tylko przy równych kluczach, a
  // gwarantuje, że wygrane kolapsy w rundzie mają rozłączne wachlarze.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let e = edges[k];
  let ends = array<u32, 2>(e.a, e.b);
  for (var s = 0u; s < 2u; s++) {
    let adj = adjacency[ends[s]];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
      let kk = vertEdges[j];
      if (atomicLoad(&ringClaim[edgeTris[2u * kk]]) != key || atomicLoad(&ringClaim[edgeTris[2u * kk + 1u]]) != key) { return; }
    }
  }
  for (var s = 0u; s < 2u; s++) {
    let adj = adjacency[ends[s]];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
      let kk = vertEdges[j];
      atomicMax(&tieClaim[edgeTris[2u * kk]], k + 1u);
      atomicMax(&tieClaim[edgeTris[2u * kk + 1u]], k + 1u);
    }
  }
