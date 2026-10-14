  // Kandydat naprawy (znacznik z `markRepair`): kolaps krawędzi (a, b) z trójkątami (a, b, c), (b, a, d) do
  // środka albo jednego z końców (ten z najlepszym najgorszym trójkątem wachlarzy, w bitach klucza), gdy krawędź
  // jest najwyżej REPAIR_EDGE · h, wspólni sąsiedzi a i b to tylko c i d (warunek łącza), c i d mają stopień
  // ≥ 4 (zwycięzcy rundy mają rozłączne wachlarze, a wachlarz krawędzi zabiera przy c trzy kolejne trójkąty, więc c
  // traci dwie krawędzie tylko przy stopniu ≥ 6), nowy wierzchołek ≥ 3, a najgorszy trójkąt wachlarzy ma jakość co
  // najmniej REPAIR_QUALITY albo nie gorszą niż przed kolapsem (igły leżą skupiskami: sąsiednia igła zostaje w wachlarzu,
  // a każda runda zwija jedną parę z każdego skupiska). Igła z wierzchołkiem prawie na przeciwległym boku znika, gdy ten wierzchołek
  // zwija się na koniec krawędzi. Klucz (krótsza wyżej, hash środka, punkt kolapsu) zastępuje znacznik.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip) || edgeFlip[k] == 0u) { return; }
  edgeFlip[k] = 0u;
  let e = edges[k];
  let pa = verts[e.a].pos;
  let pb = verts[e.b].pos;
  let len = distance(pa, pb);
  let limit = REPAIR_EDGE * params.h;
  if (len >= limit) { return; }
  let t0 = edgeTris[2u * k];
  let t1 = edgeTris[2u * k + 1u];
  let c = thirdVertex(t0, e.a, e.b);
  let d = thirdVertex(t1, e.a, e.b);
  if (c == d || adjacency[c].count < 4u || adjacency[d].count < 4u || adjacency[e.a].count + adjacency[e.b].count < 7u) { return; }
  let adj = adjacency[e.a];
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let x = otherEnd(vertEdges[j], e.a);
    if (x != e.b && x != c && x != d && linked(e.b, x)) { return; }
  }
  // Punkty w kolejności COLLAPSE_AT_MID, COLLAPSE_AT_A, COLLAPSE_AT_B.
  let points = array<vec3f, 3>(0.5 * (pa + pb), pa, pb);
  var best = 0u;
  var bestQuality = -1.0;
  for (var s = 0u; s < 3u; s++) {
    let q = min(repairFanQuality(e.a, t0, t1, points[s]), repairFanQuality(e.b, t0, t1, points[s]));
    if (q > bestQuality) {
      bestQuality = q;
      best = s;
    }
  }
  let before = min(repairFanQuality(e.a, t0, t1, pa), repairFanQuality(e.b, t0, t1, pb));
  if (bestQuality < 0.0 || bestQuality < min(REPAIR_QUALITY, before)) { return; }
  edgeFlip[k] = collapseKey(len, limit, points[0]) | best;
