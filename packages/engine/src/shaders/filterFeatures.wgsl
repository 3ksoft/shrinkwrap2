  // W kuli o promieniu R wokół środka trójkąta płat ma pole πR²,
  // na prostym brzegu połowę. Nitka o obwodzie L ma tylko ok. 2RL.
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  let tri = unpack_target_tri(targetTris[t]);
  let va = unpack_target_vertex(targetVerts[tri.a]);
  let vb = unpack_target_vertex(targetVerts[tri.b]);
  let vc = unpack_target_vertex(targetVerts[tri.c]);
  let center = (vec3f(va.x, va.y, va.z) + vec3f(vb.x, vb.y, vb.z) + vec3f(vc.x, vc.y, vc.z)) / 3.0;
  let cell = vec3i(floor((center - params.origin) / params.h));
  // Mały promień odróżnia nitkę od pobliskiej głowy, większy usuwa
  // szersze, odosobnione strzępy. Większy próg zachowuje wcześniejsze odrzucenia.
  keepTri[t] = 0u;
  for (var r = 2; r <= i32(params.minFeature); r++) {
    if (r > 8 && r % 2 != 0 && r != i32(params.minFeature)) { continue; }
    let threshold = u32(0.45 * 3.14159265 * f32(r * r) * FEATURE_AREA_SCALE);
    var sum = 0u;
    for (var z = -r; z <= r && sum < threshold; z++) {
      for (var y = -r; y <= r && sum < threshold; y++) {
        let remaining = r * r - z * z - y * y;
        if (remaining < 0) { continue; }
        let span = i32(sqrt(f32(remaining)));
        for (var x = -span; x <= span; x++) {
          let q = cell + vec3i(x, y, z);
          if (!inGrid(q)) { continue; }
          sum += atomicLoad(&featureArea[cellIndex(vec3u(q))]);
        }
      }
    }
    if (sum < threshold) { return; }
  }
  keepTri[t] = 1u;
