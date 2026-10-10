fn pushEdge(a: u32, b: u32) {
    let k = atomicAdd(&counts.edgeCount, 1u);
    if (k >= arrayLength(&edges)) {
        atomicSub(&counts.edgeCount, 1u);
        atomicStore(&meshStats.overflow, 1u);
        return;
    }
    edges[k].a = a;
    edges[k].b = b;
    edges[k].rest = distance(verts[a].pos, verts[b].pos);
    edges[k].lambda = 0.0;
    edges[k].corr = vec3f(0.0);
}

/**
 * Trójkąt folii (a, b, c) i jego krawędzie. Na zamkniętej rozmaitości każda krawędź leży w dwóch
 * trójkątach w przeciwnych kierunkach, więc idzie raz: z trójkąta, w którym ma początek mniejszy niż koniec.
 */
fn pushTriangle(a: u32, b: u32, c: u32) {
    let t = atomicAdd(&counts.triCount, 1u);
    if (t >= arrayLength(&tris)) {
        atomicSub(&counts.triCount, 1u);
        atomicStore(&meshStats.overflow, 1u);
        return;
    }
    tris[t].a = a;
    tris[t].b = b;
    tris[t].c = c;
    if (a < b) { pushEdge(a, b); }
    if (b < c) { pushEdge(b, c); }
    if (c < a) { pushEdge(c, a); }
}
