  // Kandydat z `proposeFlips` zgłasza zysk na obu trójkątach (atomowe maksimum), chyba że krawędź c–d już
  // jest na liście CSR: flip zdublowałby ją i złożył cztery trójkąty wokół niej. Wykonuje go `applyFlips`.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip)) { return; }
  let key = edgeFlip[k];
  if (key == 0u) { return; }
  let e = edges[k];
  let t0 = tris[edgeTris[2u * k]];
  let t1 = tris[edgeTris[2u * k + 1u]];
  let o0 = opposite(vec3u(t0.a, t0.b, t0.c), e.a, e.b);
  let o1 = opposite(vec3u(t1.a, t1.b, t1.c), e.a, e.b);
  let c = select(o1.x, o0.x, o0.y == 1u);
  let d = select(o0.x, o1.x, o0.y == 1u);
  let adj = adjacency[c];
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let other = edges[vertEdges[j]];
    if ((other.a == c && other.b == d) || (other.a == d && other.b == c)) {
      edgeFlip[k] = 0u;
      return;
    }
  }
  atomicMax(&triClaim[edgeTris[2u * k]], key);
  atomicMax(&triClaim[edgeTris[2u * k + 1u]], key);
