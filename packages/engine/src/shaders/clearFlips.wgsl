  let i = gid.y * nwg.x * 64u + gid.x;
  if (i < arrayLength(&edgeTriCount)) {
    atomicStore(&edgeTriCount[i], 0u);
    edgeFlip[i] = 0u;
  }
  if (i < arrayLength(&triClaim)) {
    atomicStore(&triClaim[i], 0u);
    atomicStore(&triLock[i], 0u);
  }
  if (i < arrayLength(&vertClaim)) { atomicStore(&vertClaim[i], 0u); }
  if (i < arrayLength(&ringClaim)) { atomicStore(&ringClaim[i], 0u); }
