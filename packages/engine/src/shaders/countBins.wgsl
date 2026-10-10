  // Liczba trójkątów folii w kubełkach: każdy kubełek, który przecina prostopadłościan trójkąta.
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let lo = binCoord(min(min(a, b), c));
  let hi = binCoord(max(max(a, b), c));
  for (var z = lo.z; z <= hi.z; z++) {
    for (var y = lo.y; y <= hi.y; y++) {
      for (var x = lo.x; x <= hi.x; x++) {
        atomicAdd(&binCount[binIndex(vec3<u32>(x, y, z))], 1u);
      }
    }
  }
