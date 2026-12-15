  // Krawędź łączy etykiety końców: oba końce i wierzchołek większej etykiety dostają mniejszą (atomicMin), więc drzewa
  // etykiet się zszywają, a etykieta zawsze wskazuje wierzchołek tego samego kawałka o nie większym indeksie.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.edgeCount)) { return; }
  let e = edges[i];
  let la = atomicLoad(&label[e.a]);
  let lb = atomicLoad(&label[e.b]);
  if (la == lb) { return; }
  let lo = min(la, lb);
  atomicMin(&label[max(la, lb)], lo);
  atomicMin(&label[e.a], lo);
  atomicMin(&label[e.b], lo);
