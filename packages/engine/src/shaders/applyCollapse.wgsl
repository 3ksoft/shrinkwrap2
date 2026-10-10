  // Kolaps krótkiej krawędzi, która wygrała dogrywkę, do jej środka.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip) || edgeFlip[k] == 0u || !wonTie(k)) { return; }
  let e = edges[k];
  collapseInto(k, 0.5 * (verts[e.a].pos + verts[e.b].pos));
