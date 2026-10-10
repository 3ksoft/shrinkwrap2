  let count = (atomicLoad(&counts.triCount) + 63u) / 64u;
  var area = 0.0;
  var volume = 0.0;
  for (var w = lix; w < count; w += REDUCE_SIZE) {
    area += partials[2u * w];
    volume += partials[2u * w + 1u];
  }
  scratchA[lix] = area;
  scratchB[lix] = volume;
  reducePair(lix, REDUCE_SIZE);
  if (lix == 0u) {
    meshStats.area = scratchA[0];
    meshStats.volume = scratchB[0];
  }
