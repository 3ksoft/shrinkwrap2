  // Kandydat na flip krawędzi (a, b) z trójkątami (a, b, c) i (b, a, d): przekątna c–d w czworokącie
  // a, d, b, c. Warunki: najgorsza jakość dwóch trójkątów rośnie o FLIP_GAIN, a i b mają stopień ≥ 4
  // (inaczej powstałaby zdublowana krawędź c–d), nowe normalne zgadzają się ze starą, a stare trójkąty leżą
  // prawie w jednej płaszczyźnie (FLIP_FLAT), chyba że któryś jest zdegenerowany. Kandydat zgłasza zysk
  // na obu trójkątach (atomowe maksimum), wykonuje go `applyFlips`.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTriCount) || atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let e = edges[k];
  let t0 = tris[edgeTris[2u * k]];
  let t1 = tris[edgeTris[2u * k + 1u]];
  // Trójkąt idący a → b daje c, drugi (b → a) daje d.
  let o0 = opposite(vec3u(t0.a, t0.b, t0.c), e.a, e.b);
  let o1 = opposite(vec3u(t1.a, t1.b, t1.c), e.a, e.b);
  if (o0.y == o1.y) { return; }
  let c = select(o1.x, o0.x, o0.y == 1u);
  let d = select(o0.x, o1.x, o0.y == 1u);
  if (c == d || adjacency[e.a].count < 4u || adjacency[e.b].count < 4u) { return; }
  let pa = verts[e.a].pos;
  let pb = verts[e.b].pos;
  let pc = verts[c].pos;
  let pd = verts[d].pos;
  let qOld0 = flipQuality(pa, pb, pc);
  let qOld1 = flipQuality(pb, pa, pd);
  let qNew = min(flipQuality(pa, pd, pc), flipQuality(pd, pb, pc));
  let qOld = min(qOld0, qOld1);
  if (qNew <= qOld * (1.0 + FLIP_GAIN)) { return; }
  let n0 = cross(pb - pa, pc - pa);
  let n1 = cross(pa - pb, pd - pb);
  if (qOld0 >= FLIP_DEGENERATE && qOld1 >= FLIP_DEGENERATE && dot(normalize(n0), normalize(n1)) < FLIP_FLAT) { return; }
  let old = n0 + n1;
  if (dot(cross(pd - pa, pc - pa), old) <= 0.0 || dot(cross(pb - pd, pc - pd), old) <= 0.0) { return; }
  let key = max(bitcast<u32>(qNew - qOld), 1u);
  edgeFlip[k] = key;
  atomicMax(&triClaim[edgeTris[2u * k]], key);
  atomicMax(&triClaim[edgeTris[2u * k + 1u]], key);
