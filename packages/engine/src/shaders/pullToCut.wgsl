  // Dociągnięcie do płaszczyzny odcięcia: wierzchołek bliżej ściany niż CUT_REACH, którego z płaszczyzny widać (w jego tekselu
  // mapy głębi nic nie leży bliżej ściany o więcej niż CUT_SEEN), idzie na nią rzutem wzdłuż n; zza ściany też. Wierzchołek
  // przed ścianą na powierzchni odwróconej od niej (normalna z `foilNormals`) zostaje: zewnętrzny bok części cieńszej niż
  // CUT_REACH przechodzi test widoczności, gdy zaślepka przed nim faluje po owijaniu albo jest węższa niż teksel, a na ścianie
  // leżałby na zaślepce odwrócony, z zerową grubością.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let p = verts[i].pos;
  let gap = cutGap(p);
  if (gap > CUT_REACH * params.h || gap == 0.0) { return; }
  if (gap > 0.0) {
    if (dot(wrapVerts[i].normal, params.cutNormal) < -CUT_FACING) { return; }
    let seen = bitcast<f32>(atomicLoad(&cutDepth[cutTexel(vec2<i32>(round(cutUv(p))))]));
    if (gap > seen + CUT_SEEN * params.h) { return; }
  }
  let q = toCutWall(p);
  verts[i].pos = q;
  verts[i].prevPos = q;
  verts[i].iterPos = q;
