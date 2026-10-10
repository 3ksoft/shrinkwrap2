  var area = 0.0;
  var volume = 0.0;
  if (gid.x < atomicLoad(&counts.triCount)) {
    let t = tris[gid.x];
    let a = verts[t.a].pos;
    let b = verts[t.b].pos;
    let c = verts[t.c].pos;
    area = 0.5 * length(cross(b - a, c - a));
    volume = dot(a, cross(b, c)) / 6.0;
  }
  scratchA[lix] = area;
  scratchB[lix] = volume;
  reducePair(lix, 64u);
  if (lix == 0u) {
    partials[2u * wid.x] = scratchA[0];
    partials[2u * wid.x + 1u] = scratchB[0];
  }
