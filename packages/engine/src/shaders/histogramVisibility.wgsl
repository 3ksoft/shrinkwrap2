  const VIS_HIST_MAX: f32 = 1.0;
  const AREA_SCALE: f32 = 16777216.0;
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  let v = targetVisibility[t];
  if (v < 0.0) { return; }
  let tri = unpack_target_tri(targetTris[t]);
  let va = unpack_target_vertex(targetVerts[tri.a]);
  let vb = unpack_target_vertex(targetVerts[tri.b]);
  let vc = unpack_target_vertex(targetVerts[tri.c]);
  let a = vec3f(va.x, va.y, va.z);
  let area = 0.5 * length(cross(vec3f(vb.x, vb.y, vb.z) - a, vec3f(vc.x, vc.y, vc.z) - a));
  // Koszyki ważone polem trójkąta (fixed point), bo trójkąty celu mają bardzo różne rozmiary.
  let bins = arrayLength(&visHistogram);
  let bin = min(u32(v / VIS_HIST_MAX * f32(bins)), bins - 1u);
  atomicAdd(&visHistogram[bin], u32(round(area * AREA_SCALE)));
