  // Krok dociągania uśredniony z sąsiadami: przesunięcie wierzchołka (`pullDir` xyz · w) to PULL_SMOOTH jego
  // własnego i reszta średniej sąsiadów (sąsiad bez kierunku daje 0). Na gładkim celu kroki sąsiadów są prawie
  // równe i nic się nie zmienia; nierówności celu drobniejsze niż krok siatki, na które sąsiednie wierzchołki
  // trafiałyby różnie (fałdy), się znoszą, a obok ściany folia schodzi łagodnie. Wynik w `iterPos`
  // (`commitRelax` go przepisuje); wierzchołek bez kierunku zostaje.
  const PULL_SMOOTH = 0.5;
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let p = verts[i].pos;
  verts[i].iterPos = p;
  let own = pullDir[i];
  if (dot(own.xyz, own.xyz) == 0.0) { return; }
  let adj = adjacency[i];
  var sum = vec3f(0.0);
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let e = edges[vertEdges[j]];
    let n = pullDir[select(e.a, e.b, e.a == i)];
    sum += n.xyz * n.w;
  }
  verts[i].iterPos = p + PULL_SMOOTH * own.xyz * own.w + (1.0 - PULL_SMOOTH) * sum / f32(max(adj.count, 1u));
