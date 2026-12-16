  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  let tri = unpack_target_tri(targetTris[t]);
  let va = unpack_target_vertex(targetVerts[tri.a]);
  let vb = unpack_target_vertex(targetVerts[tri.b]);
  let vc = unpack_target_vertex(targetVerts[tri.c]);
  let a = vec3f(va.x, va.y, va.z);
  let b = vec3f(vb.x, vb.y, vb.z);
  let c3 = vec3f(vc.x, vc.y, vc.z);
  let center = (a + b + c3) / 3.0;
  let normal = cross(b - a, c3 - a);
  // Widoczność mierzą komórki 0.5–1.5 h od celu, po obu stronach. Po każdej stronie płaszczyzny
  // trójkąta bierzemy najbliższą zmierzoną komórkę (jej normalna jest najbliższa normalnej trójkąta),
  // a potem lepszą ze stron, czyli zewnętrzną (wnętrze zamkniętego celu ma 0). Maksimum z całego
  // sąsiedztwa zawyżało v, bo sąsiednie komórki na krzywiźnie widzą inne kierunki. −1 gdy brak pomiaru.
  let c = vec3<i32>(round((center - params.origin) / params.h - 0.5));
  var best = vec2f(3.0e38);
  var value = vec2f(-1.0);
  for (var dz = -1; dz <= 1; dz++) {
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        let n = c + vec3<i32>(dx, dy, dz);
        if (!inGrid(n)) { continue; }
        let v = visibility[cellIndex(vec3<u32>(n))];
        if (v < 0.0) { continue; }
        let offset = cellCenter(vec3<u32>(n)) - center;
        let side = select(1u, 0u, dot(offset, normal) >= 0.0);
        let d = dot(offset, offset);
        if (d < best[side]) {
          best[side] = d;
          value[side] = v;
        }
      }
    }
  }
  // Skala modelu: najlepiej widoczny punkt ma 1. Brak pomiaru (−1) i zakryte (0) bez zmian.
  let v = max(value.x, value.y);
  let top = bitcast<f32>(atomicLoad(&visStats.maxVisible));
  let norm = select(v, v / top, v > 0.0 && top > 0.0);
  targetVisibility[t] = faceVisibility(norm, center.y);
