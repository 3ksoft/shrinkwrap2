  if (gid.x != 0u) { return; }
  triDispatch.x = (atomicLoad(&counts.triCount) + 63u) / 64u;
  triDispatch.y = 1u;
  triDispatch.z = 1u;
  // Rekord 0 rysuje folię, rekord 1 + k rysuje ją dla rzutu arkusza k (numer rzutu w firstInstance).
  for (var k = 0u; k < arrayLength(&triDraw); k++) {
    triDraw[k].vertexCount = 3u * atomicLoad(&counts.triCount);
    triDraw[k].instanceCount = 1u;
    triDraw[k].firstVertex = 0u;
    triDraw[k].firstInstance = max(k, 1u) - 1u;
  }
