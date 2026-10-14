  // Trójkąt folii w mapie głębi zaślepki: środki tekseli wewnątrz jego rzutu na płaszczyznę dostają minimum odległości od ściany
  // (interpolacja barycentryczna, za ścianą 0). Trójkąt cały dalej niż CUT_REACH niczego w zasięgu nie zasłania, a rzut
  // zdegenerowany (trójkąt prostopadły do płaszczyzny) pomija.
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let n = params.cutNormal;
  if (dot(n, n) == 0.0) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let ga = max(cutGap(a), 0.0);
  let gb = max(cutGap(b), 0.0);
  let gc = max(cutGap(c), 0.0);
  if (min(ga, min(gb, gc)) > CUT_REACH * params.h) { return; }
  let A = cutUv(a);
  let B = cutUv(b);
  let C = cutUv(c);
  let area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
  if (abs(area) < 1e-6) { return; }
  let r = i32(params.res) - 1;
  let lo = max(vec2<i32>(ceil(min(A, min(B, C)))), vec2<i32>(0));
  let hi = min(vec2<i32>(floor(max(A, max(B, C)))), vec2<i32>(r));
  for (var y = lo.y; y <= hi.y; y++) {
    for (var x = lo.x; x <= hi.x; x++) {
      let P = vec2f(f32(x), f32(y));
      let wa = ((B.x - P.x) * (C.y - P.y) - (B.y - P.y) * (C.x - P.x)) / area;
      let wb = ((C.x - P.x) * (A.y - P.y) - (C.y - P.y) * (A.x - P.x)) / area;
      let wc = 1.0 - wa - wb;
      if (min(wa, min(wb, wc)) < -1e-4) { continue; }
      let d = max(wa * ga + wb * gb + wc * gc, 0.0);
      atomicMin(&cutDepth[cutTexel(vec2<i32>(x, y))], bitcast<u32>(d));
    }
  }
