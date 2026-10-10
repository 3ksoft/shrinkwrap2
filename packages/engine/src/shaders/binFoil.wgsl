  // Trójkąt folii idzie do każdego kubełka, który przecina jego prostopadłościan, pod początek listy
  // kubełka z `scanBins`. Wpis poza tablicą liczy `binOverflow`.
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
        let bin = binIndex(vec3<u32>(x, y, z));
        let slot = binStart[bin] + atomicAdd(&binCount[bin], 1u);
        if (slot < arrayLength(&binTris)) {
          binTris[slot] = gid.x;
        } else {
          atomicAdd(&checkStats.binOverflow, 1u);
        }
      }
    }
  }
