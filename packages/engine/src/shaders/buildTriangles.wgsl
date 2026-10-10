  if (any(gid >= vec3<u32>(params.res))) { return; }
  let last = params.res - 1u;
  let inner = solid(gid);
  for (var axis = 0u; axis < 3u; axis++) {
    let ea = axisStep(axis);
    let eb = axisStep((axis + 1u) % 3u);
    let ec = axisStep((axis + 2u) % 3u);
    if (dot(gid, ea) == last || inner == solid(gid + ea)) { continue; }
    let u = dot(gid, eb);
    let w = dot(gid, ec);
    if (u == 0u || w == 0u || u == last || w == last) {
      atomicAdd(&meshStats.openQuads, 1u);
      continue;
    }
    // Cztery komórki dualne wokół krawędzi próbek, zamienione na wierzchołki ich liści. Pierścień idzie
    // przeciwnie do wskazówek zegara w płaszczyźnie (B, C), więc jego normalna to +A.
    let q = vec4<u32>(
      cellVert[cellIndex(leafBase(gid - eb - ec))],
      cellVert[cellIndex(leafBase(gid - ec))],
      cellVert[cellIndex(leafBase(gid))],
      cellVert[cellIndex(leafBase(gid - eb))],
    );
    if (any(q == vec4<u32>(NO_IDX))) {
      atomicAdd(&meshStats.openQuads, 1u);
      continue;
    }
    // Komórki jednego liścia leżą w pierścieniu obok siebie (liść jest kostką), więc po zlaniu
    // sąsiednich powtórzeń zostają 4 wierzchołki (quad), 3 (trójkąt na styku z grubszym liściem)
    // albo mniej: krawędź wewnątrz liścia albo na jego ścianie nie daje ściany siatki.
    var ring = array<u32, 4>(q.x, q.y, q.z, q.w);
    var kept = array<u32, 4>(0u, 0u, 0u, 0u);
    var m = 0u;
    for (var k = 0u; k < 4u; k++) {
      if (ring[k] != ring[(k + 3u) % 4u]) {
        kept[m] = ring[k];
        m++;
      }
    }
    if (m == 3u) {
      // Normalna na zewnątrz błotka: zgodnie z pierścieniem, gdy błotko jest po stronie gid.
      pushTriangle(kept[0], select(kept[2], kept[1], inner), select(kept[1], kept[2], inner));
      continue;
    }
    if (m != 4u) { continue; }
    // Krótsza przekątna. Na płaskim obie są prawie równe i remis rozstrzygałyby
    // mikroprzesunięcia, więc wtedy tnie szachownica.
    let dXZ = distance(verts[q.x].pos, verts[q.z].pos);
    let dYW = distance(verts[q.y].pos, verts[q.w].pos);
    let tie = abs(dXZ - dYW) <= 0.01 * max(dXZ, dYW);
    let r = select(q.yzwx, q, select(dXZ <= dYW, ((u + w) & 1u) == 0u, tie));
    pushTriangle(r.x, select(r.z, r.y, inner), select(r.y, r.z, inner));
    pushTriangle(r.x, select(r.w, r.z, inner), select(r.z, r.w, inner));
  }
