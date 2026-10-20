  // Runda wygładzania skali (Jacobi): średnia skali wierzchołka i jego sąsiadów do `offset`, przepisuje ją `commitScale`.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let adj = adjacency[i];
  var sum = wrapVerts[i].scale;
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let e = edges[vertEdges[j]];
    sum += wrapVerts[select(e.a, e.b, e.a == i)].scale;
  }
  wrapVerts[i].offset = sum / f32(adj.count + 1u);
