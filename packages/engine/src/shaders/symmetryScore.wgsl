  // Jedna grupa robocza na kandydata: odbicie próbek celu względem płaszczyzny i średnia ważona
  // polem odległość odbić od celu. Kandydat symetryczny odbija cel na siebie.
  const SAMPLES: u32 = 8192u;
  const SYM_THETAS: u32 = 32u;
  const SYM_OFFSETS: u32 = 32u;
  let index = wid.x;
  let it = index % SYM_THETAS;
  let io = index / SYM_THETAS;
  let theta = symResult.theta + ((f32(it) + 0.5) / f32(SYM_THETAS) - 0.5) * symPass.thetaSpan;
  let offset = symResult.offset + ((f32(io) + 0.5) / f32(SYM_OFFSETS) - 0.5) * symPass.offsetSpan;
  let n = vec3f(cos(theta), 0.0, sin(theta));
  var weighted = 0.0;
  var weight = 0.0;
  let count = min(SAMPLES, params.targetTriCount);
  for (var s = lix; s < count; s += 64u) {
    let t = u32(f32(s) * f32(params.targetTriCount) / f32(count));
    let tri = unpack_target_tri(targetTris[t]);
    let va = unpack_target_vertex(targetVerts[tri.a]);
    let vb = unpack_target_vertex(targetVerts[tri.b]);
    let vc = unpack_target_vertex(targetVerts[tri.c]);
    let a = vec3f(va.x, va.y, va.z);
    let b = vec3f(vb.x, vb.y, vb.z);
    let c = vec3f(vc.x, vc.y, vc.z);
    let area = 0.5 * length(cross(b - a, c - a));
    let centre = (a + b + c) / 3.0;
    let mirrored = centre - 2.0 * (dot(centre, n) - offset) * n;
    weighted += area * fieldDistance(mirrored);
    weight += area;
  }
  scratchA[lix] = weighted;
  scratchB[lix] = weight;
  reducePair(lix, 64u);
  if (lix == 0u) {
    symScores[index] = scratchA[0] / max(scratchB[0], 1e-20);
  }
