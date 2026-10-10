  // Rezerwacja kandydata, etap 2: krawędź, która wygrała oba końce, zgłasza klucz na wszystkich trójkątach
  // wachlarzy a i b (atomowe maksimum w `ringClaim`). Kolaps zmienia tylko te trójkąty (i pozycję a, która leży
  // tylko w nich), więc zwycięzcy wszystkich swoich trójkątów są rozłączni. Stopnie c i d spadają o jeden na
  // kolaps, który zabiera dwa trójkąty ich wachlarza, stąd stopień ≥ 5 w kandydatach.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let e = edges[k];
  if (atomicLoad(&vertClaim[e.a]) != key || atomicLoad(&vertClaim[e.b]) != key) { return; }
  let ends = array<u32, 2>(e.a, e.b);
  for (var s = 0u; s < 2u; s++) {
    let adj = adjacency[ends[s]];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
      let kk = vertEdges[j];
      atomicMax(&ringClaim[edgeTris[2u * kk]], key);
      atomicMax(&ringClaim[edgeTris[2u * kk + 1u]], key);
    }
  }
