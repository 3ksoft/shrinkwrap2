  // Sąsiedzi trójkąta przez krawędź (`triNeighbors[3t + s]` za krawędzią t[s] → t[s+1]) z list
  // krawędź → trójkąty (`linkEdges`). Krawędź brzegowa zostaje NO_IDX z `clearCover`.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTriCount) || atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let e = edges[k];
  let i0 = edgeTris[2u * k];
  let i1 = edgeTris[2u * k + 1u];
  triNeighbors[3u * i0 + edgeSlot(vec3u(tris[i0].a, tris[i0].b, tris[i0].c), e.a, e.b)] = i1;
  triNeighbors[3u * i1 + edgeSlot(vec3u(tris[i1].a, tris[i1].b, tris[i1].c), e.a, e.b)] = i0;
