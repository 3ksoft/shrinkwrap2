  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  // Siatka barycentryczna co 1/6: narożniki, boki (z połową) i wnętrze (ze środkiem ciężkości).
  // Przebicie to zejście pod skin, odstęp to wyjście nad skin; oba nieujemne.
  var deficit = vec3f(0.0);
  var excess = vec3f(0.0);
  for (var i = 0u; i <= 6u; i++) {
    for (var j = 0u; j <= 6u - i; j++) {
      let k = 6u - i - j;
      let e = skinOffset((f32(i) * a + f32(j) * b + f32(k) * c) / 6.0);
      let zeros = u32(i == 0u) + u32(j == 0u) + u32(k == 0u);
      let kind = 2u - zeros;
      deficit[kind] = max(deficit[kind], -e);
      excess[kind] = max(excess[kind], e);
    }
  }
  atomicMax(&chordStats.vertexDeficit, bitcast<u32>(deficit.x));
  atomicMax(&chordStats.vertexExcess, bitcast<u32>(excess.x));
  atomicMax(&chordStats.edgeDeficit, bitcast<u32>(deficit.y));
  atomicMax(&chordStats.edgeExcess, bitcast<u32>(excess.y));
  atomicMax(&chordStats.faceDeficit, bitcast<u32>(deficit.z));
  atomicMax(&chordStats.faceExcess, bitcast<u32>(excess.z));
