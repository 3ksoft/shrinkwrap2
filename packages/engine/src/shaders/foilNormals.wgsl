  // Normalna wierzchołka folii: suma normalnych ważonych polem trójkątów jego krawędzi (`edgeTris`, każdy
  // trójkąt wachlarza dwa razy). Folia jest zamkniętą rozmaitością, więc każda krawędź ma dwa trójkąty.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let adj = adjacency[i];
  var n = vec3f(0.0);
  for (var s = adj.start; s < adj.start + adj.count; s++) {
    let k = vertEdges[s];
    for (var j = 0u; j < 2u; j++) {
      let t = tris[edgeTris[2u * k + j]];
      let a = verts[t.a].pos;
      n += cross(verts[t.b].pos - a, verts[t.c].pos - a);
    }
  }
  let l = length(n);
  wrapVerts[i].normal = select(vec3f(0.0), n / l, l > 1e-24);
