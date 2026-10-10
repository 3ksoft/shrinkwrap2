  // Kandydat zgłasza klucz na a, b i wszystkich ich sąsiadach (atomowe maksimum). Kolaps zmienia tylko
  // trójkąty i krawędzie wokół a i b i stopnie ich sąsiadów, więc wygrane kolapsy w rundzie są rozłączne.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let e = edges[k];
  let ends = array<u32, 2>(e.a, e.b);
  for (var s = 0u; s < 2u; s++) {
    let v = ends[s];
    atomicMax(&vertClaim[v], key);
    let adj = adjacency[v];
    for (var j = adj.start; j < adj.start + adj.count; j++) { atomicMax(&vertClaim[otherEnd(vertEdges[j], v)], key); }
  }
