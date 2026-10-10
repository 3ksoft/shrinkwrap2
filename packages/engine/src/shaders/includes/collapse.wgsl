// Kolaps krótkich krawędzi folii i kompaktowanie siatki. Te same liczby w layout.ts.
/** Krawędź krótsza niż COLLAPSE_EDGE · h zapada się do swojego środka. */
const COLLAPSE_EDGE: f32 = 0.1;
/**
 * Klucz kandydata: priorytet (krótsza krawędź wyżej) nad hashem środka krawędzi w dolnych COLLAPSE_HASH_BITS.
 * Nie zależy od numeracji wierzchołków (Surface Nets numerują je w kolejności atomowego licznika), więc ten
 * sam kształt daje te same kolapsy; równe klucze rozstrzyga dogrywka (`tieCollapse`).
 */
const COLLAPSE_HASH_BITS: u32 = 19u;

fn collapseKey(len: f32, limit: f32, m: vec3f) -> u32 {
    let priority = 1u + u32((1.0 - len / limit) * 8190.0);
    let x = bitcast<vec3u>(m);
    var h = x.x * 747796405u + 2891336453u;
    h = (h ^ (h >> 16u)) * 0x85ebca6bu + x.y;
    h = (h ^ (h >> 13u)) * 0xc2b2ae35u + x.z;
    h = h ^ (h >> 16u);
    return (priority << COLLAPSE_HASH_BITS) | (h & ((1u << COLLAPSE_HASH_BITS) - 1u));
}
fn otherEnd(k: u32, v: u32) -> u32 {
    let e = edges[k];
    return select(e.a, e.b, e.a == v);
}

/** Czy u i x łączy krawędź (lista CSR wierzchołka u). */
fn linked(u: u32, x: u32) -> bool {
    let adj = adjacency[u];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        if (otherEnd(vertEdges[j], u) == x) { return true; }
    }
    return false;
}

/** Wierzchołek trójkąta t poza a i b. */
fn thirdVertex(t: u32, a: u32, b: u32) -> u32 {
    let x = tris[t];
    if (x.a != a && x.a != b) { return x.a; }
    if (x.b != a && x.b != b) { return x.b; }
    return x.c;
}
