/** Cos kąta, o który najwyżej może się obrócić normalna trójkąta wachlarza po przeniesieniu wierzchołka do m. */
const COLLAPSE_NORMAL: f32 = 0.5;

/**
 * Czy trójkąty wokół v (bez t0 i t1, które znikają) zachowują orientację, gdy v przechodzi do m, i czy
 * każda krawędź wokół v ma dwa trójkąty. Każdy trójkąt wachlarza przychodzi dwa razy (przez dwie krawędzie v).
 */
fn fanKeeps(v: u32, t0: u32, t1: u32, m: vec3f) -> bool {
    let adj = adjacency[v];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        let k = vertEdges[j];
        if (atomicLoad(&edgeTriCount[k]) != 2u) { return false; }
        for (var s = 0u; s < 2u; s++) {
            let t = edgeTris[2u * k + s];
            if (t == t0 || t == t1) { continue; }
            let x = tris[t];
            let p = array<vec3f, 3>(verts[x.a].pos, verts[x.b].pos, verts[x.c].pos);
            let q = array<vec3f, 3>(select(p[0], m, x.a == v), select(p[1], m, x.b == v), select(p[2], m, x.c == v));
            let before = cross(p[1] - p[0], p[2] - p[0]);
            let after = cross(q[1] - q[0], q[2] - q[0]);
            let lengths = length(before) * length(after);
            if (lengths <= 0.0 || dot(before, after) < COLLAPSE_NORMAL * lengths) { return false; }
        }
    }
    return true;
}
