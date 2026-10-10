  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  let a = edges[k].a;
  let b = edges[k].b;
  vertEdges[adjacency[a].start + atomicAdd(&vertDegree[a], 1u)] = k;
  vertEdges[adjacency[b].start + atomicAdd(&vertDegree[b], 1u)] = k;
