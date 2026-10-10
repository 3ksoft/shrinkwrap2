  // Pary trójkątów kubełka bez wspólnego wierzchołka. Parę liczy tylko kubełek, w którym leży róg
  // przecięcia ich prostopadłościanów, więc każda para przecinająca się jest policzona raz. Flaga 1 w `foilCheck`.
  let n = binRes();
  if (any(gid >= vec3<u32>(n))) { return; }
  let bin = binIndex(gid);
  let start = binStart[bin];
  let count = min(atomicLoad(&binCount[bin]), arrayLength(&binTris) - min(start, arrayLength(&binTris)));
  for (var i = 0u; i < count; i++) {
    let ti = binTris[start + i];
    let s = tris[ti];
    let a0 = verts[s.a].pos;
    let a1 = verts[s.b].pos;
    let a2 = verts[s.c].pos;
    let loA = min(min(a0, a1), a2);
    for (var j = i + 1u; j < count; j++) {
      let tj = binTris[start + j];
      let u = tris[tj];
      if (s.a == u.a || s.a == u.b || s.a == u.c || s.b == u.a || s.b == u.b || s.b == u.c || s.c == u.a || s.c == u.b || s.c == u.c) { continue; }
      let b0 = verts[u.a].pos;
      let b1 = verts[u.b].pos;
      let b2 = verts[u.c].pos;
      if (any(binCoord(max(loA, min(min(b0, b1), b2))) != gid)) { continue; }
      if (trianglesIntersect(a0, a1, a2, b0, b1, b2)) {
        atomicAdd(&checkStats.intersections, 1u);
        atomicOr(&foilCheck[ti], 1u);
        atomicOr(&foilCheck[tj], 1u);
      }
    }
  }
