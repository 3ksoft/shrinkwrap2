  // Relaksacja styczna: wierzchołek idzie w stronę środka sąsiadów (`RELAX_STEP` drogi), ale tylko w
  // płaszczyźnie stycznej (normalna to kierunek od najbliższego punktu celu), a potem wraca na swoją
  // odległość od celu. Wyrównuje trójkąty: tłok przy ostrych krawędziach, igły, zakładki. Wynik do
  // `iterPos` (Jacobi), `commitRelax` go przepisuje. Wierzchołek bez kierunku z dociągania (ściana,
  // kierunek w głąb) zostaje.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= arrayLength(&adjacency)) { return; }
  let adj = adjacency[i];
  let v = verts[i].pos;
  verts[i].iterPos = v;
  if (adj.count == 0u || dot(pullDir[i].xyz, pullDir[i].xyz) == 0.0) { return; }
  var center = vec3f(0.0);
  for (var s = adj.start; s < adj.start + adj.count; s++) {
    let e = edges[vertEdges[s]];
    center += verts[select(e.a, e.b, e.a == i)].pos;
  }
  center /= f32(adj.count);
  let near = nearestTargetPoint(v);
  let d = distance(v, near.xyz);
  if (near.w == 0.0 || d < 1e-9) { return; }
  let normal = (v - near.xyz) / d;
  let shift = center - v;
  let moved = v + RELAX_STEP * (shift - normal * dot(shift, normal));
  let back = nearestTargetPoint(moved);
  let e = distance(moved, back.xyz);
  if (back.w == 0.0 || e < 1e-9) { return; }
  let outward = (moved - back.xyz) / e;
  // Po przesunięciu najbliższy punkt celu może być po drugiej stronie cienkiego elementu: wtedy zostaje.
  if (dot(outward, normal) <= 0.0) { return; }
  verts[i].iterPos = back.xyz + outward * d;
