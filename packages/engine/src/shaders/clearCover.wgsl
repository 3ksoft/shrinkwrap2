  let i = gid.y * nwg.x * 64u + gid.x;
  if (i < arrayLength(&foilCover)) {
    atomicStore(&foilCover[i], 0u);
    triNeighbors[3u * i] = 0xffffffffu;
    triNeighbors[3u * i + 1u] = 0xffffffffu;
    triNeighbors[3u * i + 2u] = 0xffffffffu;
  }
  if (i < COVER_HIST_BINS) { atomicStore(&coverHistogram[i], 0u); }
