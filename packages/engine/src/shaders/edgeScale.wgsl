  // Skala długości wierzchołka do offsetu owijania (`wrapOffset`): średnia długość jego krawędzi; potem wygładzana
  // (`spreadScale`, `commitScale`), bo z samej średniej offset różni się między sąsiadami i płaska ściana faluje.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let adj = adjacency[i];
  var sum = 0.0;
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let e = edges[vertEdges[j]];
    sum += distance(verts[e.a].pos, verts[e.b].pos);
  }
  wrapVerts[i].scale = select(0.0, sum / f32(adj.count), adj.count > 0u);
