  // Kolaps krawędzi, która wygrała dogrywkę, do punktu z dwóch najniższych bitów klucza: środek (krótkie
  // krawędzie zawsze) albo jeden z końców (naprawa).
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip) || edgeFlip[k] == 0u || !wonTie(k)) { return; }
  let e = edges[k];
  let pa = verts[e.a].pos;
  let pb = verts[e.b].pos;
  let at = edgeFlip[k] & 3u;
  collapseInto(k, select(select(0.5 * (pa + pb), pb, at == COLLAPSE_AT_B), pa, at == COLLAPSE_AT_A));
