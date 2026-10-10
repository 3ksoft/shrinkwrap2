  if (gid.x != 0u) { return; }
  atomicStore(&chordStats.vertexDeficit, 0u);
  atomicStore(&chordStats.vertexExcess, 0u);
  atomicStore(&chordStats.edgeDeficit, 0u);
  atomicStore(&chordStats.edgeExcess, 0u);
  atomicStore(&chordStats.faceDeficit, 0u);
  atomicStore(&chordStats.faceExcess, 0u);
