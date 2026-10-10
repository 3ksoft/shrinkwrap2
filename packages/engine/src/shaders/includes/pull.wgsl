// Dociąganie folii: najbliższy punkt celu.

/** Najbliższy punkt celu: trójkąty celu najbliższe środkom ośmiu komórek wokół punktu (`nearTri`); w = 0 bez kandydata. */
fn nearestTargetPoint(v: vec3f) -> vec4f {
    let r = i32(params.res);
    let base = vec3<i32>(floor((v - params.origin) / params.h - 0.5));
    var best = 1e30;
    var q = v;
    for (var k = 0u; k < 8u; k++) {
        let cell = base + vec3<i32>(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u));
        if (any(cell < vec3<i32>(0)) || any(cell >= vec3<i32>(r))) { continue; }
        let t = atomicLoad(&nearTri[u32((cell.z * r + cell.y) * r + cell.x)]);
        if (t == NO_IDX) { continue; }
        let tri = unpack_target_tri(targetTris[t]);
        let va = unpack_target_vertex(targetVerts[tri.a]);
        let vb = unpack_target_vertex(targetVerts[tri.b]);
        let vc = unpack_target_vertex(targetVerts[tri.c]);
        let p = closestPointOnTriangle(v, vec3f(va.x, va.y, va.z), vec3f(vb.x, vb.y, vb.z), vec3f(vc.x, vc.y, vc.z));
        let d = distance(v, p);
        if (d < best) {
            best = d;
            q = p;
        }
    }
    return vec4f(q, select(0.0, 1.0, best < 1e30));
}

