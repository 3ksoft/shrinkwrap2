  // Trójkąt zaślepki wylatuje razem z kopią, reszta dostaje odbitą kopię z odwróconą kolejnością wierzchołków.
  let t = gid.y * nwg.x * 64u + gid.x;
  let n = atomicLoad(&counts.triCount);
  if (t >= n || !mirrorFits()) { return; }
  let x = tris[t];
  if (capTriangle(t)) {
    tris[t].a = DEAD;
    tris[n + t].a = DEAD;
    return;
  }
  tris[n + t].a = mirrorIndex(x.a);
  tris[n + t].b = mirrorIndex(x.c);
  tris[n + t].c = mirrorIndex(x.b);
