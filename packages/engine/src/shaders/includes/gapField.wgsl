/**
 * Najbliższy trójkąt folii: dokładna odległość od trójkątów folii najbliższych środkom ośmiu komórek
 * wokół punktu (`foilTri`). NO_IDX, gdy punkt leży poza pasem splatu.
 */
fn nearestFoilTri(p: vec3f) -> u32 {
    let r = i32(params.res);
    let base = vec3<i32>(floor((p - params.origin) / params.h - 0.5));
    var best = 1e30;
    var nearest = NO_IDX;
    for (var k = 0u; k < 8u; k++) {
        let cell = base + vec3<i32>(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u));
        if (any(cell < vec3<i32>(0)) || any(cell >= vec3<i32>(r))) { continue; }
        let f = atomicLoad(&foilTri[u32((cell.z * r + cell.y) * r + cell.x)]);
        if (f == NO_IDX) { continue; }
        let t = tris[f];
        let d = distance(p, closestPointOnTriangle(p, verts[t.a].pos, verts[t.b].pos, verts[t.c].pos));
        if (d < best) {
            best = d;
            nearest = f;
        }
    }
    return nearest;
}

/** Odległość punktu od folii (od `nearestFoilTri`); −1, gdy punkt leży poza pasem splatu. */
fn foilDistance(p: vec3f) -> f32 {
    let f = nearestFoilTri(p);
    if (f == NO_IDX) { return -1.0; }
    let t = tris[f];
    return distance(p, closestPointOnTriangle(p, verts[t.a].pos, verts[t.b].pos, verts[t.c].pos));
}
