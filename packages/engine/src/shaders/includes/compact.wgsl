/** Czy element rodzaju kind (0 wierzchołek, 1 krawędź, 2 trójkąt) o indeksie i przeżywa kompaktowanie. */
fn alive(kind: u32, i: u32) -> bool {
    if (kind == 0u) { return verts[i].id != DEAD; }
    if (kind == 1u) { return edges[i].a != DEAD; }
    return tris[i].a != DEAD;
}
