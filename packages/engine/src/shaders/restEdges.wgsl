  // Długości spoczynkowe krawędzi z pozycji po dociąganiu.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  edges[k].rest = distance(verts[edges[k].a].pos, verts[edges[k].b].pos);
