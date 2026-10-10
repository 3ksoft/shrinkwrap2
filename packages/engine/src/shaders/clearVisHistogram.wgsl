  if (gid.x < arrayLength(&visHistogram)) { atomicStore(&visHistogram[gid.x], 0u); }
