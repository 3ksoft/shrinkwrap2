/**
 * Odległość punktu od folii: dokładna odległość od trójkątów folii najbliższych środkom ośmiu komórek
 * wokół punktu (`foilTri`). −1, gdy punkt leży poza pasem splatu.
 */
fn foilDistance(p: vec3f) -> f32 {
    let r = i32(params.res);
    let base = vec3<i32>(floor((p - params.origin) / params.h - 0.5));
    var best = 1e30;
    for (var k = 0u; k < 8u; k++) {
        let cell = base + vec3<i32>(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u));
        if (any(cell < vec3<i32>(0)) || any(cell >= vec3<i32>(r))) { continue; }
        let f = atomicLoad(&foilTri[u32((cell.z * r + cell.y) * r + cell.x)]);
        if (f == NO_IDX) { continue; }
        let t = tris[f];
        let a = verts[t.a].pos;
        let b = verts[t.b].pos;
        let c = verts[t.c].pos;
        best = min(best, distance(p, closestPointOnTriangle(p, a, b, c)));
    }
    return select(-1.0, best, best < 1e30);
}
