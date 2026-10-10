  // Kolaps kandydata, który wygrał dogrywkę na a, b i ich sąsiadach: a przechodzi do środka krawędzi, b umiera (`id`),
  // trójkąty (a, b, c) i (b, a, d) oraz krawędzie a–b, b–c, b–d też; pozostałe krawędzie i trójkąty b
  // przechodzą na a. Martwe elementy usuwa kompaktowanie.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let e = edges[k];
  let ends = array<u32, 2>(e.a, e.b);
  for (var s = 0u; s < 2u; s++) {
    let v = ends[s];
    if (atomicLoad(&tieClaim[v]) != k + 1u) { return; }
    let adj = adjacency[v];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
      if (atomicLoad(&tieClaim[otherEnd(vertEdges[j], v)]) != k + 1u) { return; }
    }
  }
  let a = e.a;
  let b = e.b;
  let t0 = edgeTris[2u * k];
  let t1 = edgeTris[2u * k + 1u];
  let c = thirdVertex(t0, a, b);
  let d = thirdVertex(t1, a, b);
  let m = 0.5 * (verts[a].pos + verts[b].pos);
  verts[a].pos = m;
  verts[a].prevPos = m;
  verts[a].iterPos = m;
  verts[b].id = DEAD;
  let adj = adjacency[b];
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let kk = vertEdges[j];
    // Trójkąty krawędzi przed jej przepisaniem; każdy trójkąt b przychodzi dwa razy, drugi raz bez b.
    for (var s = 0u; s < 2u; s++) {
      let t = edgeTris[2u * kk + s];
      if (t == t0 || t == t1) { continue; }
      if (tris[t].a == b) { tris[t].a = a; }
      if (tris[t].b == b) { tris[t].b = a; }
      if (tris[t].c == b) { tris[t].c = a; }
    }
    let x = otherEnd(kk, b);
    if (x == a || x == c || x == d) {
      edges[kk].a = DEAD;
    } else if (edges[kk].a == b) {
      edges[kk].a = a;
    } else {
      edges[kk].b = a;
    }
  }
  tris[t0].a = DEAD;
  tris[t1].a = DEAD;
