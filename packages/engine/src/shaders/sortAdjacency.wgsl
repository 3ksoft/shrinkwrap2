  // Lista krawędzi wierzchołka rosnąco: kolejność z atomików jest dowolna, a sumy po sąsiadach w f32 mają
  // nie zależeć od niej.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let start = adjacency[i].start;
  let count = adjacency[i].count;
  for (var x = 1u; x < count; x++) {
    let key = vertEdges[start + x];
    var y = x;
    while (y > 0u && vertEdges[start + y - 1u] > key) {
      vertEdges[start + y] = vertEdges[start + y - 1u];
      y--;
    }
    vertEdges[start + y] = key;
  }
