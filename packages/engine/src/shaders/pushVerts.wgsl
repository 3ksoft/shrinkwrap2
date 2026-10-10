  // Przesunięcie wierzchołka od celu o brak zebrany przez `pushChords`, wzdłuż kierunku z dociągania
  // (`pullDir.xyz`) i nie dalej niż zapas z dociągania (`pullDir.w`): rundy nie mogą się rozbiec. Brak zeruje się na następną rundę.
  let id = gid.y * nwg.x * 64u + gid.x;
  if (id >= atomicLoad(&counts.vertCount)) { return; }
  let amount = f32(atomicExchange(&pullPush[id], 0u)) / PULL_PUSH_ONE * params.h;
  let dir = pullDir[id];
  let step = min(amount, dir.w);
  if (step <= 0.0) { return; }
  pullDir[id].w = dir.w - step;
  let p = verts[id].pos + dir.xyz * step;
  verts[id].pos = p;
  verts[id].prevPos = p;
  verts[id].iterPos = p;
