  let i = gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  var v = verts[i];
  let adj = adjacency[i];
  if (v.invMass <= 0.0 || adj.count == 0u) {
    v.iterPos = v.pos;
    verts[i] = v;
    return;
  }
  var sum = vec3f(0.0);
  for (var s = adj.start; s < adj.start + adj.count; s++) {
    let e = edges[vertEdges[s]];
    if (e.a == i) { sum += e.corr; } else { sum -= e.corr; }
  }
  let jacobi = v.pos + sum * (v.invMass / f32(adj.count));
  let next = iteration.omega * (iteration.gamma * (jacobi - v.pos) + v.pos - v.iterPos) + v.iterPos;
  v.iterPos = v.pos;
  v.pos = next;
  verts[i] = v;
