  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= arrayLength(&adjacency)) { return; }
  atomicStore(&vertDegree[i], 0u);
  adjacency[i].start = 0u;
  adjacency[i].count = 0u;
