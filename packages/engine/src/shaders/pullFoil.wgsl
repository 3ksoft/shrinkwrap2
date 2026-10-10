  // Dociąganie: wierzchołek folii idzie na `params.pullOffset` · h od najbliższego punktu celu, wzdłuż
  // kierunku od tego punktu do wierzchołka (`outwardFrom`). Skin z podłogą 0.6 h pilnuje szczelności
  // błotka, a folia może leżeć bliżej; cięciwy, które przy tym wchodzą bliżej celu, odpychają potem
  // `pushChords` i `pushVerts` wzdłuż tego samego kierunku, z zapasem w `pullDir.w`.
  // Wierzchołek przy ścianie (`onWall`), na ścianie wyrzeźbionej z rzutów (dalej od celu niż skin +
  // PULL_WALL · h) albo bez zgodnego kierunku zostaje (kierunek 0).
  let id = gid.y * nwg.x * 64u + gid.x;
  if (id >= atomicLoad(&counts.vertCount)) { return; }
  pullDir[id] = vec4f(0.0);
  let v = verts[id].pos;
  if (onWall(v)) { return; }
  let out = outwardFrom(v);
  if (out.w == 0.0 || out.w > skinMax() + PULL_WALL * params.h) { return; }
  let dir = (v - out.xyz) / out.w;
  let offset = params.pullOffset * params.h;
  let p = out.xyz + dir * offset;
  // Zapas na więz cięciw: do skinu błotka, czyli nie dalej niż przed dociąganiem. Większy (np. o tolerancję
  // płaskości dla grubych liści) wypychał płaty na sąsiednie i robił przebicia.
  pullDir[id] = vec4f(dir, max(skinMax() - offset, 0.0));
  verts[id].pos = p;
  verts[id].prevPos = p;
  verts[id].iterPos = p;
