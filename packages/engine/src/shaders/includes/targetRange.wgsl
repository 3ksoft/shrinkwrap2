// Kubełki celu: zakres kubełków trójkąta celu.

/** Sam prostopadłościan trójkąta. Zasięg kontaktu uwzględnia zapytanie. */
fn targetTriBins(t: u32) -> array<vec3<u32>, 2> {
    let tri = unpack_target_tri(targetTris[t]);
    let a = unpack_target_vertex(targetVerts[tri.a]);
    let b = unpack_target_vertex(targetVerts[tri.b]);
    let c = unpack_target_vertex(targetVerts[tri.c]);
    let pa = vec3f(a.x, a.y, a.z);
    let pb = vec3f(b.x, b.y, b.z);
    let pc = vec3f(c.x, c.y, c.z);
    let m = vec3<i32>(i32(targetBinRes()) - 1);
    let lo = clamp(targetBinCoord(min(min(pa, pb), pc)), vec3<i32>(0), m);
    let hi = clamp(targetBinCoord(max(max(pa, pb), pc)), vec3<i32>(0), m);
    return array<vec3<u32>, 2>(vec3<u32>(lo), vec3<u32>(hi));
}

