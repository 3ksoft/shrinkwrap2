  // Kwadryka wierzchołka z płaszczyzn jego trójkątów, wyśrodkowana w nim: płaszczyzny przechodzą przez
  // wierzchołek, więc b = 0 i c = 0, a A = Σ n nᵀ (normalne jednostkowe, każda płaszczyzna z wagą 1). Każdy
  // trójkąt przychodzi dwa razy, przez obie krawędzie wierzchołka.
  let v = gid.y * nwg.x * 64u + gid.x;
  if (v >= atomicLoad(&counts.vertCount)) { return; }
  var a = mat3x3f();
  let adj = adjacency[v];
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let k = vertEdges[j];
    for (var s = 0u; s < 2u; s++) {
      let x = tris[edgeTris[2u * k + s]];
      let n = cross(verts[x.b].pos - verts[x.a].pos, verts[x.c].pos - verts[x.a].pos);
      if (dot(n, n) < 1e-30) { continue; }
      let u = normalize(n);
      a += 0.5 * mat3x3f(u * u.x, u * u.y, u * u.z);
    }
  }
  quadrics[v].aa = vec3f(a[0].x, a[1].y, a[2].z);
  quadrics[v].ab = vec3f(a[0].y, a[0].z, a[1].z);
  quadrics[v].b = vec3f(0.0);
  quadrics[v].c = 0.0;
