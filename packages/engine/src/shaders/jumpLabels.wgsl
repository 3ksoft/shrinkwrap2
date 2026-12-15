  // Skok wskaźnika: etykieta wierzchołka dostaje etykietę swojej etykiety.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  atomicMin(&label[i], atomicLoad(&label[atomicLoad(&label[i])]));
