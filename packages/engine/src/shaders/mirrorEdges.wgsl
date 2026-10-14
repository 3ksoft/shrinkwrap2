  // Kopia krawędzi między odbitymi końcami. Krawędź szwu (oba końce na szwie, przy trójkącie zaślepki) jest wspólna dla obu
  // połówek (bez kopii) i przeżywa, gdy używa jej trójkąt spoza zaślepki (`edgeTris` z `linkEdges`). Idzie przed `mirrorTris`,
  // który oznacza trójkąty zaślepki.
  let k = gid.y * nwg.x * 64u + gid.x;
  let n = atomicLoad(&counts.edgeCount);
  if (k >= n || !mirrorFits()) { return; }
  let e = edges[k];
  let count = min(atomicLoad(&edgeTriCount[k]), 2u);
  var cap = false;
  var used = false;
  for (var s = 0u; s < count; s++) {
    let c = capTriangle(edgeTris[2u * k + s]);
    cap = cap || c;
    used = used || !c;
  }
  if (onSeam(e.a) && onSeam(e.b) && cap) {
    if (!used) { edges[k].a = DEAD; }
    edges[n + k].a = DEAD;
    return;
  }
  edges[n + k].a = mirrorIndex(e.a);
  edges[n + k].b = mirrorIndex(e.b);
  edges[n + k].rest = e.rest;
  edges[n + k].lambda = 0.0;
  edges[n + k].corr = vec3f(0.0);
