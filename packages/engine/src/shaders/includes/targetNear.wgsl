// Kubełki celu: dokładny najbliższy punkt celu w zasięgu `targetBinReach()`.

/** Zasięg jest mniejszy od boku kubełka, więc wystarczy jedna warstwa sąsiadów.
 * Zaczynamy od własnego kubełka. Kolejne pomijamy, gdy nawet najbliższy
 * punkt ich prostopadłościanu nie poprawi wyniku. */
fn nearestOnTarget(v: vec3f) -> vec4f {
    let g = targetBinCoord(v);
    let n = i32(targetBinRes());
    if (any(g < vec3i(0)) || any(g >= vec3i(n))) { return vec4f(v, -1.0); }
    let size = targetBinSize();
    let local = (v - params.origin) - vec3f(g) * size;
    let side = select(vec3i(-1), vec3i(1), local > vec3f(0.5 * size));
    var best = vec4f(v, -1.0);
    var limit = targetBinReach();
    for (var k = 0u; k < 27u; k++) {
      // Na każdej osi kolejno własny, bliższy i dalszy sąsiad.
      let digit = vec3i(i32(k % 3u), i32((k / 3u) % 3u), i32(k / 9u));
      let delta = select(digit, vec3i(-1), digit == vec3i(2)) * side;
      let cell = g + delta;
      if (any(cell < vec3i(0)) || any(cell >= vec3i(n))) { continue; }
      let p = local - vec3f(delta) * size;
      let gap = p - clamp(p, vec3f(0.0), vec3f(size));
      if (length(gap) > limit + 1e-6) { continue; }
      let bin = targetBinIndex(vec3u(cell));
      let end = min(targetBinStart[bin + 1u], arrayLength(&targetBinTris));
      for (var s = targetBinStart[bin]; s < end; s++) {
        let tri = unpack_target_tri(targetTris[targetBinTris[s]]);
        let a = unpack_target_vertex(targetVerts[tri.a]);
        let b = unpack_target_vertex(targetVerts[tri.b]);
        let c = unpack_target_vertex(targetVerts[tri.c]);
        let q = closestPointOnTriangle(v, vec3f(a.x, a.y, a.z), vec3f(b.x, b.y, b.z), vec3f(c.x, c.y, c.z));
        let d = distance(v, q);
        if (d <= limit) {
            best = vec4f(q, d);
            limit = d;
        }
      }
    }
    return best;
}
