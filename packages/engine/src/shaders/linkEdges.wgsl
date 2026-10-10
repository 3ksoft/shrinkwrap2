  // Krawędź → trójkąty: każdy trójkąt odnajduje swoje trzy krawędzie na liście CSR pierwszego końca.
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let ends = array<vec2u, 3>(vec2u(t.a, t.b), vec2u(t.b, t.c), vec2u(t.c, t.a));
  for (var s = 0u; s < 3u; s++) {
    let u = ends[s].x;
    let v = ends[s].y;
    let adj = adjacency[u];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
      let k = vertEdges[j];
      let e = edges[k];
      if ((e.a == u && e.b == v) || (e.a == v && e.b == u)) {
        let slot = atomicAdd(&edgeTriCount[k], 1u);
        if (slot < 2u) { edgeTris[2u * k + slot] = gid.x; }
        break;
      }
    }
  }
