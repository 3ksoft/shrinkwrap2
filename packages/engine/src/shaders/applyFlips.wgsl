  // Flip kandydata, który wygrał oba swoje trójkąty i zablokował je atomowo: w jednej rundzie żaden
  // trójkąt nie bierze udziału w dwóch flipach. Trójkąty (a, d, c) i (d, b, c), krawędź c–d.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let i0 = edgeTris[2u * k];
  let i1 = edgeTris[2u * k + 1u];
  if (atomicLoad(&triClaim[i0]) != key || atomicLoad(&triClaim[i1]) != key) { return; }
  if (atomicCompareExchangeWeak(&triLock[i0], 0u, 1u).exchanged == false) { return; }
  if (atomicCompareExchangeWeak(&triLock[i1], 0u, 1u).exchanged == false) {
    atomicStore(&triLock[i0], 0u);
    return;
  }
  let e = edges[k];
  let t0 = tris[i0];
  let t1 = tris[i1];
  let o0 = opposite(vec3u(t0.a, t0.b, t0.c), e.a, e.b);
  let o1 = opposite(vec3u(t1.a, t1.b, t1.c), e.a, e.b);
  let c = select(o1.x, o0.x, o0.y == 1u);
  let d = select(o0.x, o1.x, o0.y == 1u);
  tris[i0].a = e.a;
  tris[i0].b = d;
  tris[i0].c = c;
  tris[i1].a = d;
  tris[i1].b = e.b;
  tris[i1].c = c;
  edges[k].a = min(c, d);
  edges[k].b = max(c, d);
  edges[k].rest = distance(verts[c].pos, verts[d].pos);
  atomicAdd(&meshStats.flips, 1u);
