  // Żywy wierzchołek na nowe miejsce w `vertsScratch` (`id` = nowy indeks); `commitMesh` kopiuje z powrotem.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let slot = vertIndex[i];
  if (slot == DEAD) { return; }
  var v = verts[i];
  v.id = slot;
  vertsScratch[slot] = v;
