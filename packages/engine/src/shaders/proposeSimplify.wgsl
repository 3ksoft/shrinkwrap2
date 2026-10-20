  // Kandydat upraszczania: kolaps krawędzi (a, b) z trójkątami (a, b, c), (b, a, d) do punktu m z `edgeCost`.
  // Warunek łącza (wspólni sąsiedzi a i b to tylko c i d), stopnie (c i d ≥ 5, bo w rundzie tracą najwyżej
  // połowę krawędzi; nowy wierzchołek ≥ 3 i ≤ SIMPLIFY_DEGREE), a każdy
  // trójkąt wachlarzy a i b po przeniesieniu do m: normalna obraca się najwyżej do SIMPLIFY_NORMAL, jakość nie
  // spada poniżej min(SIMPLIFY_QUALITY, dawna), a środek trójkąta i środki jego krawędzi przy m leżą co najmniej
  // SIMPLIFY_CLEARANCE · offset dociągania od celu (cięciwa nie wchodzi w cel). Klucz (tańszy wyżej, hash m)
  // trafia do `edgeFlip`.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTarget)) { return; }
  let goal = edgeTarget[k];
  if (goal.w < 0.0) { return; }
  let e = edges[k];
  let t0 = edgeTris[2u * k];
  let t1 = edgeTris[2u * k + 1u];
  let x0 = triVerts(t0);
  let x1 = triVerts(t1);
  let c = x0[3u - cornerOf(x0, e.a) - cornerOf(x0, e.b)];
  let d = x1[3u - cornerOf(x1, e.a) - cornerOf(x1, e.b)];
  let degA = fanSize(t0, e.a);
  let degB = fanSize(t0, e.b);
  if (degA > FAN_MAX || degB > FAN_MAX || degA + degB < 7u || degA + degB > SIMPLIFY_DEGREE + 4u || fanSize(t0, c) < 5u || fanSize(t1, d) < 5u) { return; }
  // Warunek łącza: sąsiad a (poza b, c, d) nie może być sąsiadem b.
  var cur = t0;
  for (var n = 0u; n < degA; n++) {
    let x = afterIn(cur, e.a);
    if (x != e.b && x != c && x != d && inFan(t0, e.b, x)) { return; }
    cur = nextAround(cur, e.a);
  }
  let m = goal.xyz;
  let clearance = SIMPLIFY_CLEARANCE * params.pullOffset * params.h;
  if (targetDistance(m) < clearance) { return; }
  let ends = array<u32, 2>(e.a, e.b);
  let sizes = array<u32, 2>(degA, degB);
  for (var s = 0u; s < 2u; s++) {
    let v = ends[s];
    cur = t0;
    for (var n = 0u; n < sizes[s]; n++) {
      if (cur != t0 && cur != t1) {
        let x = triVerts(cur);
        let p = array<vec3f, 3>(verts[x.x].pos, verts[x.y].pos, verts[x.z].pos);
        let i = cornerOf(x, v);
        var q = p;
        q[i] = m;
        let before = cross(p[1] - p[0], p[2] - p[0]);
        let after = cross(q[1] - q[0], q[2] - q[0]);
        let lengths = length(before) * length(after);
        if (lengths <= 0.0 || dot(before, after) < SIMPLIFY_NORMAL * lengths) { return; }
        if (flipQuality(q[0], q[1], q[2]) < min(SIMPLIFY_QUALITY, flipQuality(p[0], p[1], p[2]))) { return; }
        let o1 = q[(i + 1u) % 3u];
        let o2 = q[(i + 2u) % 3u];
        if (targetDistance((m + o1 + o2) / 3.0) < clearance || targetDistance(0.5 * (m + o1)) < clearance || targetDistance(0.5 * (m + o2)) < clearance) { return; }
      }
      cur = nextAround(cur, v);
    }
  }
  edgeFlip[k] = collapseKey(sqrt(goal.w), 1.0, m);
