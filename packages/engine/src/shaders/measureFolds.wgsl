  // Załamania folii: krawędź, na której normalne jej dwóch trójkątów różnią się o więcej niż 60° (`folds`)
  // albo 90° (`sharpFolds`). Wymaga krawędź → trójkąty (`linkEdges`); trójkąty zdegenerowane pomija.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  if (atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let s = tris[edgeTris[2u * k]];
  let t = tris[edgeTris[2u * k + 1u]];
  let n0 = cross(verts[s.b].pos - verts[s.a].pos, verts[s.c].pos - verts[s.a].pos);
  let n1 = cross(verts[t.b].pos - verts[t.a].pos, verts[t.c].pos - verts[t.a].pos);
  let l = length(n0) * length(n1);
  if (l < 1e-30) { return; }
  let c = dot(n0, n1) / l;
  if (c < 0.5) { atomicAdd(&checkStats.folds, 1u); }
  if (c < 0.0) { atomicAdd(&checkStats.sharpFolds, 1u); }
