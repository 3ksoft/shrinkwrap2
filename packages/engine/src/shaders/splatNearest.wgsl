  // Drugi przebieg splatu: id trójkąta, którego odległość jest minimum zapisanym w `dist`. Ten sam
  // kod liczy tę samą odległość co bit w bit, więc porównanie bitów jest dokładne. Remis: mniejsze id.
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  if (params.minFeature != 0u && keepTri[t] == 0u) { return; }
  let tri = unpack_target_tri(targetTris[t]);
  let va = unpack_target_vertex(targetVerts[tri.a]);
  let vb = unpack_target_vertex(targetVerts[tri.b]);
  let vc = unpack_target_vertex(targetVerts[tri.c]);
  let a = vec3f(va.x, va.y, va.z);
  let b = vec3f(vb.x, vb.y, vb.z);
  let c = vec3f(vc.x, vc.y, vc.z);
  let reach = reach();
  let lo = (min(min(a, b), c) - vec3f(reach) - params.origin) / params.h - 0.5;
  let hi = (max(max(a, b), c) + vec3f(reach) - params.origin) / params.h - 0.5;
  let m = i32(params.res) - 1;
  let c0 = clamp(vec3<i32>(ceil(lo)), vec3<i32>(0), vec3<i32>(m));
  let c1 = clamp(vec3<i32>(floor(hi)), vec3<i32>(0), vec3<i32>(m));
  for (var z = c0.z; z <= c1.z; z++) {
    for (var y = c0.y; y <= c1.y; y++) {
      for (var x = c0.x; x <= c1.x; x++) {
        let cell = vec3<u32>(vec3<i32>(x, y, z));
        let p = cellCenter(cell);
        let d = distance(p, closestPointOnTriangle(p, a, b, c));
        let i = cellIndex(cell);
        if (d <= reach && bitcast<u32>(d) == atomicLoad(&dist[i])) {
          atomicMin(&nearTri[i], t);
        }
      }
    }
  }
