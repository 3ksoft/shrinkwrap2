  // Cel dociągania odwzorowaniem offsetu: wierzchołek z masą (`wrapStart`) ma stanąć na swoim offsecie
  // (`wrapVerts.offset`) od dokładnego najbliższego punktu celu, wzdłuż kierunku od tego punktu do wierzchołka. Na
  // powierzchni błotka (poziom skinu) to ściśnięcie offsetu bez ruchu stycznego: prosta zostaje prosta. `pullDir` =
  // (kierunek, długość kroku); krok wykonuje `mapStep`. Obecna odległość
  // trafia do `wrapVerts.dist` (zapas kroku kontaktu cięciw, `pushFoil`). Bez masy albo dalej od celu niż zasięg kubełków krok 0.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  pullDir[i] = vec4f(0.0);
  let v = verts[i];
  if (v.invMass <= 0.0) { return; }
  let near = nearestOnTarget(v.pos);
  if (near.w < 1e-12) { return; }
  pullDir[i] = vec4f((v.pos - near.xyz) / near.w, wrapVerts[i].offset - near.w);
  wrapVerts[i].dist = near.w;
