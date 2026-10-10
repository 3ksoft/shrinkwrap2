  // Jakość trójkątów folii: igły (q < NEEDLE_QUALITY, flaga 2 w `foilCheck`) i najgorsza jakość. Trójkąt
  // odwrócony (flaga 4): normalna przeciwna do gradientu pola d − s w środku, który wskazuje z błotka do
  // powietrza, czyli zakładka siatki. Krótka krawędź (< SHORT_EDGE · h) liczy trójkąty do kolapsu.
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let q = triangleQuality(a, b, c);
  let needle = q < NEEDLE_QUALITY;
  let center = (a + b + c) / 3.0;
  let e = 0.5 * params.h;
  let g = vec3f(
    skinOffset(center + vec3f(e, 0.0, 0.0)) - skinOffset(center - vec3f(e, 0.0, 0.0)),
    skinOffset(center + vec3f(0.0, e, 0.0)) - skinOffset(center - vec3f(0.0, e, 0.0)),
    skinOffset(center + vec3f(0.0, 0.0, e)) - skinOffset(center - vec3f(0.0, 0.0, e)),
  );
  let n = cross(b - a, c - a);
  let flipped = dot(g, g) > 1e-12 && dot(n, g) < 0.0;
  atomicStore(&foilCheck[gid.x], select(0u, 2u, needle) | select(0u, 4u, flipped));
  if (needle) { atomicAdd(&checkStats.needles, 1u); }
  if (flipped) { atomicAdd(&checkStats.flipped, 1u); }
  atomicMin(&checkStats.minQuality, bitcast<u32>(q));
  if (min(min(distance(a, b), distance(b, c)), distance(c, a)) < SHORT_EDGE * params.h) { atomicAdd(&checkStats.shortEdges, 1u); }
