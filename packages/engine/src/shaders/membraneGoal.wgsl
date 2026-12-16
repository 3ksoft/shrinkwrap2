  // Po mapGoal: nieruchome fragmenty (`invMass == 0`), a przy `noHold` też wierzchołki poza zasięgiem kubełków
  // (`pullDir.w == 0`). Dyskretny laplasjan z wagami 1/długość równoważy przeciwległe krawędzie o różnych długościach.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let loose = params.noHold != 0u && pullDir[i].w == 0.0;
  if (verts[i].invMass > 0.0 && !loose) { return; }
  let adj = adjacency[i];
  let normal = wrapVerts[i].normal;
  var alignment = 1.0;
  var force = vec3f(0.0);
  var weight = 0.0;
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let e = edges[vertEdges[j]];
    let other = select(e.a, e.b, e.a == i);
    alignment = min(alignment, dot(normal, wrapVerts[other].normal));
    let delta = verts[other].pos - verts[i].pos;
    let w = 1.0 / max(length(delta), 1e-6 * params.h);
    force += delta * w;
    weight += w;
  }
  if (weight == 0.0) { return; }
  let delta = select(
    smoothstep(0.0, 0.5, alignment) * (0.18 * force / weight - 0.01 * params.h * normal),
    0.35 * force / weight,
    loose,
  );
  let d = length(delta);
  if (d > 0.0) { pullDir[i] = vec4f(delta / d, min(d, select(0.08, 0.25, loose) * params.h)); }
