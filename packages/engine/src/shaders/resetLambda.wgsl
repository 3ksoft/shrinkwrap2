  let i = gid.x;
  if (i >= atomicLoad(&counts.edgeCount)) { return; }
  edges[i].lambda = 0.0;
