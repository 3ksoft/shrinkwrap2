  // Więz cięciw: próbki trójkąta (co 1/3) mają leżeć co najmniej `params.pullOffset` · h od celu po
  // zewnętrznej stronie. Odległość ze znakiem względem normalnej trójkąta: punkt celu po stronie normalnej
  // znaczy, że cięciwa weszła w cel. Brak odpycha wierzchołki o wagach barycentrycznych próbki
  // (atomowe maksimum w `pullPush`), `pushVerts` przesuwa je od celu.
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let n = cross(b - a, c - a);
  if (dot(n, n) < 1e-24) { return; }
  let normal = normalize(n);
  let want = params.pullOffset * params.h;
  var push = vec3f(0.0);
  for (var i = 0u; i <= 3u; i++) {
    for (var j = 0u; j <= 3u - i; j++) {
      let k = 3u - i - j;
      let w = vec3f(f32(i), f32(j), f32(k)) / 3.0;
      let p = w.x * a + w.y * b + w.z * c;
      let near = nearestTargetPoint(p);
      if (near.w == 0.0) { continue; }
      let offset = p - near.xyz;
      // Próbka bliżej ściany odcięcia niż celu należy do zaślepki: cel za przekrojem jej nie odpycha.
      if (cutGap(p) < length(offset)) { continue; }
      let signed = select(-1.0, 1.0, dot(offset, normal) >= 0.0) * length(offset);
      let deficit = want - signed;
      if (deficit <= 0.0) { continue; }
      // Wierzchołek o większej wadze w próbce ma większy udział; podział na max wagi, żeby próbka w
      // wierzchołku przesuwała go o cały brak.
      push = max(push, deficit * w / max(w.x, max(w.y, w.z)));
    }
  }
  let scale = PULL_PUSH_ONE / params.h;
  if (push.x > 0.0) { atomicMax(&pullPush[t.a], u32(round(push.x * scale))); }
  if (push.y > 0.0) { atomicMax(&pullPush[t.b], u32(round(push.y * scale))); }
  if (push.z > 0.0) { atomicMax(&pullPush[t.c], u32(round(push.z * scale))); }
