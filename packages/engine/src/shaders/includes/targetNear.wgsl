// Kubełki celu: dokładny najbliższy punkt celu w zasięgu `targetBinReach()`.

/**
 * Najbliższy punkt celu (xyz) i odległość od niego (w), dokładnie, gdy cel jest bliżej niż `targetBinReach()`:
 * lista pojedynczego kubełka punktu zawiera wtedy najbliższy trójkąt. Dalej w < 0.
 */
fn nearestOnTarget(v: vec3f) -> vec4f {
    let g = targetBinCoord(v);
    if (any(g < vec3<i32>(0)) || any(g >= vec3<i32>(i32(targetBinRes())))) { return vec4f(v, -1.0); }
    let bin = targetBinIndex(vec3<u32>(g));
    var best = vec4f(v, targetBinReach());
    var found = false;
    for (var s = targetBinStart[bin]; s < targetBinStart[bin + 1u]; s++) {
        let tri = unpack_target_tri(targetTris[targetBinTris[s]]);
        let a = unpack_target_vertex(targetVerts[tri.a]);
        let b = unpack_target_vertex(targetVerts[tri.b]);
        let c = unpack_target_vertex(targetVerts[tri.c]);
        let q = closestPointOnTriangle(v, vec3f(a.x, a.y, a.z), vec3f(b.x, b.y, b.z), vec3f(c.x, c.y, c.z));
        let d = distance(v, q);
        if (d <= best.w) {
            best = vec4f(q, d);
            found = true;
        }
    }
    return select(vec4f(v, -1.0), best, found);
}
