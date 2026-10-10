/** Kroki zejścia po sąsiednich trójkątach folii od kandydata z kratki. */
const COVER_WALK: u32 = 16u;

fn foilTriDistance(p: vec3f, f: u32) -> f32 {
    let t = tris[f];
    return distance(p, closestPointOnTriangle(p, verts[t.a].pos, verts[t.b].pos, verts[t.c].pos));
}

/**
 * Najbliższy trójkąt folii dla pokrycia: kandydat z ośmiu komórek (`nearestFoilTri`), potem zejście po
 * sąsiadach przez krawędź (`triNeighbors`), dopóki któryś jest bliżej. Komórka pamięta jeden trójkąt, więc
 * trójkąty mniejsze od komórki bez zejścia nigdy nie byłyby najbliższe. NO_IDX poza pasem splatu.
 */
fn nearestFoilTriWalk(p: vec3f) -> u32 {
    var f = nearestFoilTri(p);
    if (f == NO_IDX) { return f; }
    var d = foilTriDistance(p, f);
    for (var step = 0u; step < COVER_WALK; step++) {
        var next = f;
        for (var s = 0u; s < 3u; s++) {
            let g = triNeighbors[3u * f + s];
            if (g == NO_IDX) { continue; }
            let dg = foilTriDistance(p, g);
            if (dg < d) {
                d = dg;
                next = g;
            }
        }
        if (next == f) { break; }
        f = next;
    }
    return f;
}
