// Kolaps krawędzi folii: krawędzie i sąsiedzi przez CSR. Te same liczby w layout.ts.
/** Krawędź krótsza niż COLLAPSE_EDGE · h zapada się do swojego środka. */
const COLLAPSE_EDGE: f32 = 0.1;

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
