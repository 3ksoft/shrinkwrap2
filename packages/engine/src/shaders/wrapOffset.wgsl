  // Offset kontaktu wierzchołka przy owijaniu: max(pull · h, `params.pullEdge` · wygładzona skala długości krawędzi).
  // Zaokrąglenie offsetu wokół grani celu ma promień offsetu; przy krawędziach dużo dłuższych naciąg i kontakt cięciw
  // zsuwają wierzchołek grani z łuku na ścianę i zostaje faza. Odległość z ostatniego kontaktu to połowa offsetu, jak w
  // `wrapStart`. Kopia offsetu w `wrapPush` jest dla kontaktu cięciw.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let offset = max(params.pullOffset * params.h, params.pullEdge * wrapVerts[i].scale);
  wrapVerts[i].offset = offset;
  wrapVerts[i].dist = 0.5 * offset;
  wrapPush[i].offset = offset;
