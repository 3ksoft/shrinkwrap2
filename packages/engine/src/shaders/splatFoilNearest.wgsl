  // Drugi przebieg: id trójkąta folii, którego odległość równa się minimum w `foilDist` (ten sam kod,
  // porównanie bitów f32; remis: mniejsze id).
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let band = foilBand();
  let range = bandCells(a, b, c, band);
  for (var z = range[0].z; z <= range[1].z; z++) {
    for (var y = range[0].y; y <= range[1].y; y++) {
      for (var x = range[0].x; x <= range[1].x; x++) {
        let cell = vec3<u32>(vec3<i32>(x, y, z));
        let p = cellCenter(cell);
        let d = distance(p, closestPointOnTriangle(p, a, b, c));
        let i = cellIndex(cell);
        if (d <= band && bitcast<u32>(d) == atomicLoad(&foilDist[i])) { atomicMin(&foilTri[i], gid.x); }
      }
    }
  }
