  // Dociągnięcie do płaszczyzny odcięcia: wierzchołek bliżej ściany niż CUT_REACH, którego z płaszczyzny widać (w jego tekselu
  // mapy głębi nic nie leży bliżej ściany o więcej niż CUT_SEEN), idzie na nią rzutem wzdłuż n; zza ściany też.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let p = verts[i].pos;
  let gap = cutGap(p);
  if (gap > CUT_REACH * params.h || gap == 0.0) { return; }
  if (gap > 0.0) {
    let seen = bitcast<f32>(atomicLoad(&cutDepth[cutTexel(vec2<i32>(round(cutUv(p))))]));
    if (gap > seen + CUT_SEEN * params.h) { return; }
  }
  let q = toCutWall(p);
  verts[i].pos = q;
  verts[i].prevPos = q;
  verts[i].iterPos = q;
