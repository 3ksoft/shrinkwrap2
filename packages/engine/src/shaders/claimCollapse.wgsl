  // Rezerwacja kandydata, etap 1: klucz na samych końcach a i b (atomowe maksimum). Krawędzie, które wygrały
  // oba końce, tworzą rzadkie skojarzenie; dopiero one rywalizują o całe otoczenie (`ringCollapse`). Przy
  // rezerwacji od razu otoczenia gęstych kandydatów (upraszczanie: prawie każda krawędź) wygrywał co setny.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let e = edges[k];
  atomicMax(&vertClaim[e.a], key);
  atomicMax(&vertClaim[e.b], key);
