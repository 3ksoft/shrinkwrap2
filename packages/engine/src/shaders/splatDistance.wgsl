  let t = gid.x;
  if (t >= grid.triCount) { return; }
  let tri = targetTris[t];
  let a = targetVerts[tri.a].pos;
  let b = targetVerts[tri.b].pos;
  let c = targetVerts[tri.c].pos;
  let reach = grid.skin + grid.ramp + grid.h;
  let lo = (min(min(a, b), c) - vec3f(reach) - grid.origin) / grid.h - 0.5;
  let hi = (max(max(a, b), c) + vec3f(reach) - grid.origin) / grid.h - 0.5;
  let m = i32(grid.res) - 1;
  let c0 = clamp(vec3<i32>(ceil(lo)), vec3<i32>(0), vec3<i32>(m));
  let c1 = clamp(vec3<i32>(floor(hi)), vec3<i32>(0), vec3<i32>(m));
  for (var z = c0.z; z <= c1.z; z++) {
    for (var y = c0.y; y <= c1.y; y++) {
      for (var x = c0.x; x <= c1.x; x++) {
        let cell = vec3<u32>(vec3<i32>(x, y, z));
        let p = cellCenter(cell);
        let d = distance(p, closestPointOnTriangle(p, a, b, c));
        if (d <= reach) {
          atomicMin(&dist[cellIndex(cell)], bitcast<u32>(d));
        }
      }
    }
  }
