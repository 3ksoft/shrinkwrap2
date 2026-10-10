  // Żywy trójkąt na nowe miejsce w `trisScratch`, z wierzchołkami po nowych indeksach.
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= atomicLoad(&counts.triCount)) { return; }
  let slot = triIndex[t];
  if (slot == DEAD) { return; }
  var x = tris[t];
  x.a = vertIndex[x.a];
  x.b = vertIndex[x.b];
  x.c = vertIndex[x.c];
  trisScratch[slot] = x;
