  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let p = verts[i].iterPos;
  verts[i].pos = p;
  verts[i].prevPos = p;
