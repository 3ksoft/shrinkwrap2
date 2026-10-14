  // Dociąganie: wierzchołek folii ma iść na `params.pullOffset` · h od najbliższego punktu celu, wzdłuż
  // kierunku od tego punktu do wierzchołka (`outwardFrom`). Tu tylko kierunek na zewnątrz i długość kroku
  // wzdłuż niego (`pullDir` = (kierunek, offset − odległość)); `smoothPull` uśrednia kroki z sąsiadami i je
  // wykonuje, `finishPull` wpisuje w `w` zapas dla więzu cięciw. Skin z podłogą 0.6 h pilnuje szczelności błotka,
  // a folia może leżeć bliżej; cięciwy, które przy tym wchodzą bliżej celu, odpychają potem `pushChords` i
  // `pushVerts` wzdłuż tego samego kierunku. Wierzchołek przy ścianie (`onWall`), na ścianie wyrzeźbionej z
  // rzutów (dalej od celu niż skin + PULL_WALL · h) albo bez zgodnego kierunku zostaje (kierunek 0).
  let id = gid.y * nwg.x * 64u + gid.x;
  if (id >= atomicLoad(&counts.vertCount)) { return; }
  pullDir[id] = vec4f(0.0);
  let v = verts[id].pos;
  if (onWall(v)) { return; }
  // Wierzchołek bliżej ściany odcięcia niż celu należy do zaślepki: nie idzie do celu, `clampCut` stawia go na ścianie.
  let near = nearestTargetPoint(v);
  if (near.w != 0.0 && cutGap(v) < distance(v, near.xyz)) { return; }
  let out = outwardFrom(v);
  if (out.w == 0.0 || out.w > skinMax() + PULL_WALL * params.h) { return; }
  pullDir[id] = vec4f((v - out.xyz) / out.w, params.pullOffset * params.h - out.w);
