// Kubełki celu: dokładny najbliższy punkt celu w zasięgu.

/**
 * Najbliższy punkt celu (xyz) i odległość od niego (w), dokładnie, gdy cel jest bliżej niż TARGET_REACH · h: lista
 * kubełka punktu zawiera wtedy najbliższy trójkąt. Dalej w < 0 (odległość co najmniej TARGET_REACH · h). Kandydaci z
 * `nearTri` (trójkąty najbliższe środkom komórek) nie wystarczają: gdy trójkąty celu są mniejsze od komórki,
 * prawdziwie najbliższego często wśród nich nie ma, a odległość √(z² + r²) do kandydata o r obok pozwala punktowi na
 * wysokości z zejść pod powierzchnię.
 */
fn nearestOnTarget(v: vec3f) -> vec4f {
    let g = targetBinCoord(v);
    if (any(g < vec3<i32>(0)) || any(g >= vec3<i32>(i32(targetBinRes())))) { return vec4f(v, -1.0); }
    let bin = targetBinIndex(vec3<u32>(g));
    var best = vec4f(v, TARGET_REACH * params.h);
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
