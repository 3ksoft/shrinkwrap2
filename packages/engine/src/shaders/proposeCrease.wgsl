  // Kandydat na flip wzdłuż grani: krawędź (a, b) z trójkątami (a, b, c), (b, a, d) → przekątna c–d. Zysk to
  // spadek Σ l·θ (długość razy kąt między normalnymi) po pięciu krawędziach czworokąta: przekątnej i czterech
  // brzegach, każdy z trójkątem po drugiej stronie (`triNeighbors`). Przekątna przecinająca grań na skos łamie
  // się na czterech brzegach, przekątna wzdłuż grani tylko na sobie. Warunki: zysk co najmniej CREASE_GAIN · h,
  // stopnie a i b ≥ 5 (jak w `proposeFlips`), nowe trójkąty zgodnie zorientowane ze starymi, a–b nie jest krawędzią
  // wypukłą ostrzejszą niż CREASE_FOLD (flip wypukłej krawędzi wciąga powierzchnię do środka), jakość nie spada
  // poniżej min(SIMPLIFY_QUALITY, dawna), a środek c–d i środki nowych trójkątów leżą co najmniej
  // SIMPLIFY_CLEARANCE · offset dociągania od celu. Zysk trafia do `edgeFlip`, zgłasza go `claimFlips`.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTriCount) || atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let e = edges[k];
  let i0 = edgeTris[2u * k];
  let i1 = edgeTris[2u * k + 1u];
  // Trójkąt idący a → b daje c, drugi (b → a) daje d.
  let o0 = opposite(triVerts(i0), e.a, e.b);
  let o1 = opposite(triVerts(i1), e.a, e.b);
  if (o0.y == o1.y) { return; }
  let ta = select(i1, i0, o0.y == 1u);
  let tb = select(i0, i1, o0.y == 1u);
  let c = select(o1.x, o0.x, o0.y == 1u);
  let d = select(o0.x, o1.x, o0.y == 1u);
  if (c == d || fanSize(ta, e.a) < 5u || fanSize(ta, e.b) < 5u) { return; }
  let pa = verts[e.a].pos;
  let pb = verts[e.b].pos;
  let pc = verts[c].pos;
  let pd = verts[d].pos;
  let n0 = cross(pb - pa, pc - pa);
  let n1 = cross(pa - pb, pd - pb);
  let m0 = cross(pd - pa, pc - pa);
  let m1 = cross(pb - pd, pc - pd);
  let old = n0 + n1;
  if (dot(m0, old) <= 0.0 || dot(m1, old) <= 0.0) { return; }
  // Normalne trójkątów za brzegami: a–c i c–b za ta, b–d i d–a za tb.
  let xa = triVerts(ta);
  let xb = triVerts(tb);
  let outAC = triNormal(triNeighbors[3u * ta + cornerOf(xa, c)]);
  let outCB = triNormal(triNeighbors[3u * ta + cornerOf(xa, e.b)]);
  let outBD = triNormal(triNeighbors[3u * tb + cornerOf(xb, e.b)]);
  let outDA = triNormal(triNeighbors[3u * tb + cornerOf(xb, d)]);
  if (dot(outAC, outAC) == 0.0 || dot(outCB, outCB) == 0.0 || dot(outBD, outBD) == 0.0 || dot(outDA, outDA) == 0.0) { return; }
  if (dot(n0, n0) < 1e-30 || dot(n1, n1) < 1e-30 || dot(m0, m0) < 1e-30 || dot(m1, m1) < 1e-30) { return; }
  let u0 = normalize(n0);
  let u1 = normalize(n1);
  // d pod płaszczyzną (a, b, c): a–b jest wypukła, a nowa powierzchnia to spód czworościanu a, b, c, d.
  if (dot(pd - pa, n0) < 0.0 && dot(u0, u1) < CREASE_FOLD) { return; }
  let v0 = normalize(m0);
  let v1 = normalize(m1);
  let lac = distance(pa, pc);
  let lcb = distance(pc, pb);
  let lbd = distance(pb, pd);
  let lda = distance(pd, pa);
  let before = distance(pa, pb) * bend(u0, u1) + lac * bend(u0, outAC) + lcb * bend(u0, outCB) + lbd * bend(u1, outBD) + lda * bend(u1, outDA);
  let after = distance(pc, pd) * bend(v0, v1) + lac * bend(v0, outAC) + lda * bend(v0, outDA) + lcb * bend(v1, outCB) + lbd * bend(v1, outBD);
  let gain = before - after;
  if (gain < CREASE_GAIN * params.h) { return; }
  let qOld = min(flipQuality(pa, pb, pc), flipQuality(pb, pa, pd));
  if (min(flipQuality(pa, pd, pc), flipQuality(pd, pb, pc)) < min(SIMPLIFY_QUALITY, qOld)) { return; }
  let clearance = SIMPLIFY_CLEARANCE * params.pullOffset * params.h;
  if (targetDistance(0.5 * (pc + pd)) < clearance || targetDistance((pa + pd + pc) / 3.0) < clearance || targetDistance((pd + pb + pc) / 3.0) < clearance) { return; }
  edgeFlip[k] = max(bitcast<u32>(gain), 1u);
