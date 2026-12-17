  // Cel dociągania odwzorowaniem offsetu: wierzchołek z masą (`wrapStart`) ma stanąć na swoim offsecie
  // (`wrapVerts.offset`) od dokładnego najbliższego punktu celu, wzdłuż kierunku od tego punktu do wierzchołka. Na
  // powierzchni błotka (poziom skinu) to ściśnięcie offsetu bez ruchu stycznego: prosta zostaje prosta. `pullDir` =
  // (kierunek, długość kroku); krok wykonuje `mapStep`. Obecna odległość
  // trafia do `wrapVerts.dist` (zapas kroku kontaktu cięciw, `pushFoil`). Bez masy albo dalej od celu niż zasięg kubełków
  // zostaje cel z `farGoal` (który idzie przed tym programem i zeruje cel pozostałych).
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let v = verts[i];
  wrapVerts[i].freeReach = 0.0;
  if (v.invMass <= 0.0) { return; }
  let near = nearestOnTarget(v.pos);
  if (near.w < 0.0) {
    // Tylko brak trafienia w kompletnym indeksie daje membranie gwarantowany
    // zapas. Przy aktywnym farGoal zostawiamy jego krok i ograniczenie.
    let b = targetBinCoord(v.pos);
    if (params.noHold != 0u && pullDir[i].w == 0.0 && all(b >= vec3i(0)) && all(b < vec3i(i32(targetBinRes())))) {
      let n = targetBinRes();
      if (targetBinStart[n * n * n] <= arrayLength(&targetBinTris)) {
        wrapVerts[i].freeReach = targetBinReach();
      }
    }
    return;
  }
  // Cel w zasięgu kubełków: krok z `farGoal` zakładał, że go tam nie ma.
  if (near.w < 1e-12) {
    pullDir[i] = vec4f(0.0);
    return;
  }
  pullDir[i] = vec4f((v.pos - near.xyz) / near.w, wrapVerts[i].offset - near.w);
  wrapVerts[i].dist = near.w;
