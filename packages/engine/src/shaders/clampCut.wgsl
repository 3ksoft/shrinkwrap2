  // Na końcu budowy: wierzchołek, który upraszczanie, naprawa albo dociąganie zepchnęły za ścianę odcięcia, wraca na nią rzutem
  // wzdłuż n. Wierzchołków przed ścianą nie rusza: rzut po naprawie zaginał boki przy przekroju (7_st_planes15: 138 przecięć,
  // 124 trójkąty odwrócone); na ścianę stawia je owijanie (`wrapContact`).
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let p = verts[i].pos;
  if (cutGap(p) >= 0.0) { return; }
  let q = toCutWall(p);
  verts[i].pos = q;
  verts[i].prevPos = q;
  verts[i].iterPos = q;
