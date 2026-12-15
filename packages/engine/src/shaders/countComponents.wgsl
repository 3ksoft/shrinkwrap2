  // Kawałek folii = wierzchołek, który jest swoją etykietą (najmniejszy indeks kawałka po zbieżności).
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  if (atomicLoad(&label[i]) == i) { atomicAdd(&meshStats.components, 1u); }
