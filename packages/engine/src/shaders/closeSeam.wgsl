  // Domknięcie zaślepki przed lustrem: zaślepka nie może stykać się sama ze sobą tylko krawędzią ani wierzchołkiem (przewężenie
  // przekroju poniżej kratki). Cięciwa (krawędź z obu końcami na szwie bez trójkąta zaślepki) dawałaby po lustrze krawędź
  // czterech trójkątów, a wierzchołek z kilkoma wachlarzami zaślepki stożki zszyte w jednym punkcie. Na ścianę idzie jeden
  // z wierzchołków naprzeciw cięciwy i jeden sąsiad ściśniętego wierzchołka szwu, w zasięgu CUT_REACH: najpierw taki, który
  // nie odwraca zaślepki, potem bliższy ściany (`betterPull`). Dołek w zaślepce (`capDent`) też idzie na ścianę: po lustrze
  // jego wachlarz z odbiciem zamknąłby się w osobny kawałek. Zapis w `iterPos` (wszystkie wierzchołki), `commitRelax` go
  // przenosi; runda domyka część wachlarza, więc rund jest kilka.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let p = verts[i].pos;
  verts[i].iterPos = p;
  if (!seamPullable(i)) { return; }
  if (capDent(i)) {
    verts[i].iterPos = toCutWall(p);
    return;
  }
  let adj = adjacency[i];
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let k = vertEdges[j];
    let v = otherEnd(k, i);
    var close = onMirrorWall(verts[v].pos) && pinchedSeam(v) && bestOffWall(v) == i;
    let n = min(atomicLoad(&edgeTriCount[k]), 2u);
    for (var s = 0u; s < n && !close; s++) {
      close = chordApex(i, edgeTris[2u * k + s], v);
    }
    if (close) {
      verts[i].iterPos = toCutWall(p);
      return;
    }
  }
