  // Kwadryka wierzchołka po kolapsie upraszczania: suma kwadryk a i b, obie wyśrodkowane w nowym punkcie m.
  // Przed `applySimplify`, bo ta przepisuje krawędź i pozycje. Błąd względem pierwotnej powierzchni się sumuje.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTarget) || edgeTarget[k].w < 0.0 || !wonTie(k)) { return; }
  let e = edges[k];
  let m = edgeTarget[k].xyz;
  let q = shiftQuadric(loadQuadric(e.a), m - verts[e.a].pos) + shiftQuadric(loadQuadric(e.b), m - verts[e.b].pos);
  storeQuadric(e.a, q);
