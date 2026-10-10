  // Kandydaci naprawy: krawędzie trójkątów, które kontrola folii oznaczyła jako przecinające się (flaga 1 w
  // `foilCheck`), igły (2) albo odwrócone (4). `proposeRepair` sprawdza je i zamienia znacznik na klucz.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip) || atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let flags = atomicLoad(&foilCheck[edgeTris[2u * k]]) | atomicLoad(&foilCheck[edgeTris[2u * k + 1u]]);
  if ((flags & 7u) != 0u) { edgeFlip[k] = 1u; }
