  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= arrayLength(&probeSlots)) { return; }
  atomicStore(&probeSlots[i], 0u);
