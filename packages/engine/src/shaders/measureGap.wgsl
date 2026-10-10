  // Od strony celu: każdy trójkąt celu bierze najgorszą (największą) odległość do folii z próbek siatki
  // barycentrycznej co 1/3 (narożniki, boki, środek). Histogram ważony polem w h, maksimum w bitach f32.
  // Trójkąt z próbką poza pasem splatu folii jest nieosiągnięty (−1): cel leży pod folią głębiej niż pas.
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  let tri = unpack_target_tri(targetTris[t]);
  let va = unpack_target_vertex(targetVerts[tri.a]);
  let vb = unpack_target_vertex(targetVerts[tri.b]);
  let vc = unpack_target_vertex(targetVerts[tri.c]);
  let a = vec3f(va.x, va.y, va.z);
  let b = vec3f(vb.x, vb.y, vb.z);
  let c = vec3f(vc.x, vc.y, vc.z);
  var worst = 0.0;
  for (var i = 0u; i <= 3u; i++) {
    for (var j = 0u; j <= 3u - i; j++) {
      let k = 3u - i - j;
      let d = foilDistance((f32(i) * a + f32(j) * b + f32(k) * c) / 3.0);
      if (d < 0.0) {
        targetGap[t] = -1.0;
        atomicAdd(&gapStats.unreached, 1u);
        return;
      }
      worst = max(worst, d);
    }
  }
  targetGap[t] = worst;
  atomicMax(&gapStats.maxDist, bitcast<u32>(worst));
  const AREA_SCALE: f32 = 16777216.0;
  let area = 0.5 * length(cross(b - a, c - a));
  let bin = min(u32(worst / params.h / GAP_HIST_MAX * f32(GAP_HIST_BINS)), GAP_HIST_BINS - 1u);
  atomicAdd(&gapHistogram[bin], u32(round(area * AREA_SCALE)));
