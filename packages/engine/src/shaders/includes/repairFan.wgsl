// Naprawa folii: kolaps krawędzi trójkątów przecinających się, igieł i odwróconych. Te same liczby w layout.ts.
/** Najdłuższa krawędź do naprawy w h (po upraszczaniu trójkąty mają po kilka h); krótsze idą pierwsze. */
const REPAIR_EDGE: f32 = 16.0;
/** Najgorsza jakość nowego trójkąta wachlarza; niższa przechodzi, gdy wachlarz nie był lepszy przed kolapsem. */
const REPAIR_QUALITY: f32 = 0.02;

/**
 * Najgorsza jakość (4√3·pole / Σ l²) trójkątów wokół v (bez t0 i t1, które znikają) po przeniesieniu v do m;
 * −1, gdy któraś krawędź wokół v nie ma dwóch trójkątów. Orientacji nie porównujemy: naprawiany wachlarz
 * bywa zagięty.
 */
fn repairFanQuality(v: u32, t0: u32, t1: u32, m: vec3f) -> f32 {
    var worst = 1.0;
    let adj = adjacency[v];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        let k = vertEdges[j];
        if (atomicLoad(&edgeTriCount[k]) != 2u) { return -1.0; }
        for (var s = 0u; s < 2u; s++) {
            let t = edgeTris[2u * k + s];
            if (t == t0 || t == t1) { continue; }
            let x = tris[t];
            let a = select(verts[x.a].pos, m, x.a == v);
            let b = select(verts[x.b].pos, m, x.b == v);
            let c = select(verts[x.c].pos, m, x.c == v);
            let sum = dot(b - a, b - a) + dot(c - b, c - b) + dot(a - c, a - c);
            worst = min(worst, select(0.0, 2.0 * sqrt(3.0) * length(cross(b - a, c - a)) / sum, sum > 0.0));
        }
    }
    return worst;
}
