  // Trójkąt celu idzie do każdego kubełka, który przecina jego prostopadłościan powiększony o zasięg, pod początek
  // listy kubełka z `scanTargetBins`. Wpis poza tablicą liczy `binOverflow`.
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= params.targetTriCount) { return; }
  if (params.minFeature != 0u && keepTri[t] == 0u) { return; }
  let range = targetTriBins(t);
  for (var z = range[0].z; z <= range[1].z; z++) {
    for (var y = range[0].y; y <= range[1].y; y++) {
      for (var x = range[0].x; x <= range[1].x; x++) {
        let bin = targetBinIndex(vec3<u32>(x, y, z));
        let slot = targetBinStart[bin] + atomicAdd(&targetBinCount[bin], 1u);
        if (slot < arrayLength(&targetBinTris)) {
          targetBinTris[slot] = t;
        } else {
          atomicAdd(&contactStats.binOverflow, 1u);
        }
      }
    }
  }
