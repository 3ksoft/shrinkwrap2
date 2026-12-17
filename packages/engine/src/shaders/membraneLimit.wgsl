  // Dolne ograniczenie odległości od celu z nierówności trójkąta. Poza pasem
  // splatu znamy tylko reach(). Ściany napraw i zaślepka pozostają nieruchome (chyba że `noHold`).
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let loose = params.noHold != 0u && verts[i].invMass > 0.0 &&
    (wrapVerts[i].freeReach > 0.0 || wrapVerts[i].dist <= 0.5 * wrapVerts[i].offset);
  if (verts[i].invMass > 0.0 && !loose) { return; }
  let p = verts[i].pos;
  let base = vec3<i32>(floor((p - params.origin) / params.h - 0.5));
  // Brak trafienia w mapGoal ogranicza odległość od dołu także wtedy,
  // gdy osiem próbek pola nie daje żadnego dodatniego ograniczenia.
  var gap = wrapVerts[i].freeReach;
  for (var k = 0u; k < 8u; k++) {
    let c = base + vec3<i32>(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u));
    if (!inGrid(c)) { continue; }
    let id = cellIndex(vec3<u32>(c));
    if (params.noHold == 0u && skin[id] > skinMax() * 1.0001) {
      pullDir[i] = vec4f(0.0);
      return;
    }
    let d = min(reach(), bitcast<f32>(atomicLoad(&dist[id])));
    gap = max(gap, d - distance(p, cellCenter(vec3<u32>(c))));
  }
  let margin = select(max(skinMax(), wrapVerts[i].offset), wrapVerts[i].offset, loose);
  let room = min(cutGap(p), gap) - margin;
  pullDir[i].w = min(pullDir[i].w, max(room, 0.0)) * smoothstep(0.0, params.h, room);
