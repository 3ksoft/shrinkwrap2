  // Dane wierzchołka poza `Vertex` na nowe miejsce przy kompaktowaniu: kwadryka i kierunek dociągania.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let slot = vertIndex[i];
  if (slot == DEAD) { return; }
  quadricsScratch[slot] = quadrics[i];
  pullDirScratch[slot] = pullDir[i];
