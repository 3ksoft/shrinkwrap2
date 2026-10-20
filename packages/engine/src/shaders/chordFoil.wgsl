  // Kontakt cięciw: środki boków i środek trójkąta mają leżeć co najmniej offset od celu, jak wierzchołki. Offset próbki
  // to offset wierzchołków (`wrapOffset`, kopia w `wrapPush`) z wagami barycentrycznymi.
  // Najgorsza próbka bliżej niż offset pcha wierzchołki o wektor braku (od celu w próbce) z wagą barycentryczną przez
  // największą wagę (próbka w środku boku przesuwa oba końce o cały brak); `pushFoil` uśrednia pchnięcia trójkątów.
  // Próbka po stronie celu względem normalnej trójkąta (cięciwa przez brzeg cienkiej blachy między arkuszami folii z
  // obu stron) nie pcha: wypychanie wzdłuż normalnej trójkąta przepychało jeden arkusz przez drugi.
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let n = cross(b - a, c - a);
  if (dot(n, n) < 1e-24) { return; }
  let normal = normalize(n);
  let weights = array<vec3f, 4>(vec3f(0.5, 0.5, 0.0), vec3f(0.0, 0.5, 0.5), vec3f(0.5, 0.0, 0.5), vec3f(1.0 / 3.0));
  var worst = 0.0;
  var push = vec3f(0.0);
  var weight = vec3f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let w = weights[k];
    let p = w.x * a + w.y * b + w.z * c;
    let near = nearestOnTarget(p);
    let offset = w.x * wrapPush[t.a].offset + w.y * wrapPush[t.b].offset + w.z * wrapPush[t.c].offset;
    // Próbka bliżej ściany odcięcia niż celu należy do zaślepki: cel za przekrojem jej nie odpycha.
    if (near.w < 1e-12 || cutGap(p) < near.w || dot(p - near.xyz, normal) <= 0.0) { continue; }
    let dir = (p - near.xyz) / near.w;
    let deficit = offset - near.w;
    if (deficit > worst) {
      worst = deficit;
      push = dir * deficit;
      weight = w / max(w.x, max(w.y, w.z));
    }
  }
  if (worst <= 0.0) { return; }
  let scale = WRAP_PUSH_ONE / params.h;
  let ends = array<u32, 3>(t.a, t.b, t.c);
  for (var j = 0u; j < 3u; j++) {
    if (weight[j] <= 0.0) { continue; }
    let q = vec3<i32>(round(push * weight[j] * scale));
    atomicAdd(&wrapPush[ends[j]].x, q.x);
    atomicAdd(&wrapPush[ends[j]].y, q.y);
    atomicAdd(&wrapPush[ends[j]].z, q.z);
    atomicAdd(&wrapPush[ends[j]].count, 1u);
  }
