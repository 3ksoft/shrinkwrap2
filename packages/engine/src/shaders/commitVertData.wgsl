  // Kwadryki i kierunki dociągania po kompaktowaniu z powrotem.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= compactCounts.verts) { return; }
  quadrics[i] = quadricsScratch[i];
  pullDir[i] = pullDirScratch[i];
