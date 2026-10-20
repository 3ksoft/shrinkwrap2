  // Krok dociągania odwzorowaniem (`mapGoal`) z kontrolą wachlarza. Ruch w rundzie najwyżej MAP_REACH najkrótszej
  // krawędzi wierzchołka: sąsiedzi ruszają się w tej samej rundzie, a kontrola widzi ich stare pozycje, więc ruchy muszą
  // być małe względem trójkątów. Z tego największy z kroków 1, ½, ¼, ⅛, przy którym żaden
  // trójkąt wierzchołka (przy obecnych pozycjach sąsiadów) nie odwraca normalnej i nie spada poniżej
  // min(MAP_QUALITY, dawnej jakości); inaczej wierzchołek stoi. Wynik w `iterPos`, przepisuje go `commitRelax`.
  // Rzędy z zaokrąglenia błotka ściskane na łuk offsetu wokół grani stają, zanim zrobią igłę albo trójkąt na wspak.
  const MAP_QUALITY = 0.1;
  const MAP_REACH = 0.25;
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let x = verts[i].pos;
  verts[i].iterPos = x;
  let goal = pullDir[i];
  if (goal.w == 0.0) { return; }
  let adj = adjacency[i];
  var shortest = 1e30;
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let e = edges[vertEdges[j]];
    shortest = min(shortest, distance(verts[e.a].pos, verts[e.b].pos));
  }
  var step = min(1.0, MAP_REACH * shortest / max(abs(goal.w), 1e-30));
  for (var attempt = 0u; attempt < 4u; attempt++) {
    let p = x + goal.xyz * (goal.w * step);
    var ok = true;
    for (var j = adj.start; j < adj.start + adj.count && ok; j++) {
      let k = vertEdges[j];
      for (var s = 0u; s < 2u; s++) {
        let t = tris[edgeTris[2u * k + s]];
        let a = verts[t.a].pos;
        let b = verts[t.b].pos;
        let c = verts[t.c].pos;
        let a1 = select(a, p, t.a == i);
        let b1 = select(b, p, t.b == i);
        let c1 = select(c, p, t.c == i);
        let before = cross(b - a, c - a);
        let after = cross(b1 - a1, c1 - a1);
        if (dot(before, after) <= 0.0 || flipQuality(a1, b1, c1) < min(MAP_QUALITY, flipQuality(a, b, c))) {
          ok = false;
          break;
        }
      }
    }
    if (ok) {
      verts[i].iterPos = p;
      return;
    }
    step *= 0.5;
  }
