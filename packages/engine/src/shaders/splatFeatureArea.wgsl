  // Pole w jednostkach h². Podział na n² równych trójkątów zapobiega
  // skupieniu całego pola długiego trójkąta w jednej komórce.
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  let tri = unpack_target_tri(targetTris[t]);
  let va = unpack_target_vertex(targetVerts[tri.a]);
  let vb = unpack_target_vertex(targetVerts[tri.b]);
  let vc = unpack_target_vertex(targetVerts[tri.c]);
  let a = (vec3f(va.x, va.y, va.z) - params.origin) / params.h;
  let b = (vec3f(vb.x, vb.y, vb.z) - params.origin) / params.h;
  let c = (vec3f(vc.x, vc.y, vc.z) - params.origin) / params.h;
  let n = max(1u, u32(ceil(max(distance(a, b), max(distance(b, c), distance(c, a))))));
  let share = u32(round(0.5 * length(cross(b - a, c - a)) * FEATURE_AREA_SCALE / f32(n * n)));
  if (share == 0u) { return; }
  let u = (b - a) / f32(n);
  let v = (c - a) / f32(n);
  for (var i = 0u; i < n; i++) {
    for (var j = 0u; j < n - i; j++) {
      let base = a + f32(i) * u + f32(j) * v;
      let up = vec3i(floor(base + (u + v) / 3.0));
      if (inGrid(up)) { atomicAdd(&featureArea[cellIndex(vec3u(up))], share); }
      if (i + j + 1u < n) {
        let down = vec3i(floor(base + 2.0 * (u + v) / 3.0));
        if (inGrid(down)) { atomicAdd(&featureArea[cellIndex(vec3u(down))], share); }
      }
    }
  }
