  // Kopia wierzchołka spoza szwu odbita pod V + i; kopia wierzchołka szwu jest martwa (wspólny dla obu połówek).
  let i = gid.y * nwg.x * 64u + gid.x;
  let n = atomicLoad(&counts.vertCount);
  if (i >= n || !mirrorFits()) { return; }
  var v = verts[i];
  if (onSeam(i)) {
    v.id = DEAD;
  } else {
    v.pos = mirrored(v.pos);
    v.prevPos = v.pos;
    v.iterPos = v.pos;
    v.id = n + i;
  }
  verts[n + i] = v;
