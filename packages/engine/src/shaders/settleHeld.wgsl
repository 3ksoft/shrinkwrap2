const SETTLE_DEGREE: u32 = 32u;

  // Wierzchołek bez masy (owijanie go nie rusza: ściana z naprawy albo z wypełniania zakrytego, brak pewnego kierunku na
  // zewnątrz) wśród sąsiadów, którzy w większości (co najmniej połowa) się owinęli, sterczał nad nimi kolcem. Idzie w
  // stronę najbliższego punktu celu na medianę odległości od celu ruchomych sąsiadów (najmniej offset), tylko bliżej:
  // odcinek do najbliższego punktu leży w pustej kuli, więc nie przechodzi przez cel. Wynik do `iterPos` (Jacobi),
  // `commitRelax` go przepisuje. Najbliższy punkt celu z `nearTri` (`nearestTargetPoint`), nie z kubełków: wierzchołek na
  // ścianie leży zwykle dalej od celu niż ich zasięg (0.75 h).
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let v = verts[i];
  verts[i].iterPos = v.pos;
  let adj = adjacency[i];
  if (v.invMass > 0.0 || adj.count == 0u) { return; }
  var dists: array<f32, SETTLE_DEGREE>;
  var mobile = 0u;
  for (var s = adj.start; s < adj.start + adj.count; s++) {
    let e = edges[vertEdges[s]];
    let j = select(e.a, e.b, e.a == i);
    if (verts[j].invMass <= 0.0) { continue; }
    let q = nearestTargetPoint(verts[j].pos);
    if (q.w == 0.0 || mobile >= SETTLE_DEGREE) { continue; }
    let d = distance(verts[j].pos, q.xyz);
    // Wstawianie z sortowaniem: lista jest krótka.
    var k = mobile;
    while (k > 0u && dists[k - 1u] > d) {
      dists[k] = dists[k - 1u];
      k--;
    }
    dists[k] = d;
    mobile++;
  }
  if (mobile == 0u || 2u * mobile < adj.count) { return; }
  let goal = max(dists[mobile / 2u], params.pullOffset * params.h);
  let near = nearestTargetPoint(v.pos);
  let d = distance(v.pos, near.xyz);
  if (near.w == 0.0 || d <= goal) { return; }
  verts[i].iterPos = near.xyz + (v.pos - near.xyz) * (goal / d);
