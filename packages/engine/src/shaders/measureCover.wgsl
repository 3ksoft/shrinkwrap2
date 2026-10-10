  // Od strony celu: trójkąt celu dzieli się na n² trójkątów (podział co 1/n, bok najwyżej COVER_STEP · h),
  // środek każdego oddaje 1/n² pola najbliższemu trójkątowi folii. Liczy się cel widoczny (v > próg) i bez
  // pomiaru widoczności (−1); próbka poza pasem splatu folii nie trafia nigdzie.
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  let v = targetVisibility[t];
  if (v >= 0.0 && v <= params.visibilityThreshold) { return; }
  let tri = unpack_target_tri(targetTris[t]);
  let va = unpack_target_vertex(targetVerts[tri.a]);
  let vb = unpack_target_vertex(targetVerts[tri.b]);
  let vc = unpack_target_vertex(targetVerts[tri.c]);
  let a = vec3f(va.x, va.y, va.z);
  let b = vec3f(vb.x, vb.y, vb.z);
  let c = vec3f(vc.x, vc.y, vc.z);
  let longest = max(max(distance(a, b), distance(b, c)), distance(c, a));
  let n = clamp(u32(ceil(longest / (COVER_STEP * params.h))), 1u, COVER_MAX_DIV);
  let nf = f32(n);
  let share = u32(round(0.5 * length(cross(b - a, c - a)) / (nf * nf) * COVER_AREA_SCALE));
  if (share == 0u) { return; }
  // Środki trójkątów podziału: n(n+1)/2 „w górę” (i + j + k = n − 1, współrzędne + 1/3) i n(n−1)/2
  // „w dół” (i + j + k = n − 2, współrzędne + 2/3), wszystko przez n.
  for (var i = 0u; i < n; i++) {
    for (var j = 0u; j < n - i; j++) {
      let w = (vec3f(f32(i), f32(j), f32(n - 1u - i - j)) + 1.0 / 3.0) / nf;
      let f = nearestFoilTriWalk(w.x * a + w.y * b + w.z * c);
      if (f != NO_IDX) { atomicAdd(&foilCover[f], share); }
    }
  }
  for (var i = 0u; i + 1u < n; i++) {
    for (var j = 0u; j + 1u < n - i; j++) {
      let w = (vec3f(f32(i), f32(j), f32(n - 2u - i - j)) + 2.0 / 3.0) / nf;
      let f = nearestFoilTriWalk(w.x * a + w.y * b + w.z * c);
      if (f != NO_IDX) { atomicAdd(&foilCover[f], share); }
    }
  }
