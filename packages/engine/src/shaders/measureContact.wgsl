  // Odległość wierzchołków folii z masą od celu (`nearestOnTarget`, najmniejsza i największa, dalej niż zasięg
  // kubełków celu nieliczone) i liczba wierzchołków bez masy, które owijanie zostawiło.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let v = verts[i];
  if (v.invMass <= 0.0) {
    atomicAdd(&contactStats.frozen, 1u);
    return;
  }
  let near = nearestOnTarget(v.pos);
  // Wierzchołki zaślepki (bliżej ściany odcięcia niż celu) nie mierzą kontaktu z celem.
  if (near.w < 0.0 || cutGap(v.pos) < near.w) { return; }
  atomicMin(&contactStats.minDist, bitcast<u32>(near.w));
  atomicMax(&contactStats.maxDist, bitcast<u32>(near.w));
