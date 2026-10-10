  // Pole odległości od folii w pasie wokół niej: jeden wątek na trójkąt folii, jak splat celu.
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
        if (d <= band) { atomicMin(&foilDist[cellIndex(cell)], bitcast<u32>(d)); }
      }
    }
  }
