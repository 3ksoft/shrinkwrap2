  let groups = (params.res + 3u) / 4u;
  let count = groups * groups * groups;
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
    mudStats.area = scratchA[0];
    mudStats.volume = scratchB[0];
  }
