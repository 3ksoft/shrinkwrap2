// Szew lustra liczony z pozycji (trójkąty zaślepki z `capTriangle`) i topologii (CSR, krawędź → trójkąty z `linkEdges`), do
// domykania zaślepki przed lustrem (`closeSeam`). Po `includes/cap.wgsl`, `includes/collapse.wgsl` i `includes/cutDepth.wgsl`.

/** Krawędź między u i x z listy CSR wierzchołka u; NO_IDX, gdy jej nie ma. */
fn edgeBetween(u: u32, x: u32) -> u32 {
    let adj = adjacency[u];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        if (otherEnd(vertEdges[j], u) == x) { return vertEdges[j]; }
    }
    return NO_IDX;
}

/** Trójkąty zaślepki przy krawędzi k: 0, 1 (brzeg zaślepki) albo 2 (wnętrze). */
fn capCount(k: u32) -> u32 {
    let n = min(atomicLoad(&edgeTriCount[k]), 2u);
    var c = 0u;
    for (var s = 0u; s < n; s++) {
        if (capTriangle(edgeTris[2u * k + s])) { c++; }
    }
    return c;
}

/** Wierzchołek trójkąta zaślepki, czyli szwu lustra. */
fn capVertex(v: u32) -> bool {
    let adj = adjacency[v];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        if (capCount(vertEdges[j]) > 0u) { return true; }
    }
    return false;
}

/** Wachlarz zaślepki wierzchołka w kilku kawałkach: więcej niż dwie krawędzie brzegu zaślepki. */
fn pinchedSeam(v: u32) -> bool {
    let adj = adjacency[v];
    var rim = 0u;
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        if (capCount(vertEdges[j]) == 1u) { rim++; }
    }
    return rim > 2u;
}

/** Wierzchołek, który domykanie może rzucić na ścianę: przed nią, najwyżej CUT_REACH od niej. */
fn seamPullable(x: u32) -> bool {
    let p = verts[x].pos;
    return !onMirrorWall(p) && cutGap(p) <= CUT_REACH * params.h;
}

/**
 * Wierzchołek x rzucony na ścianę nie odwraca zaślepki: każdy jego trójkąt, który przez to cały leży na ścianie, patrzy
 * wzdłuż n jak zaślepka. Trójkąt patrzący w stronę zachowaną leżałby na zaślepce z zerową grubością.
 */
fn keepsCap(x: u32) -> bool {
    let q = toCutWall(verts[x].pos);
    let adj = adjacency[x];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        let k = vertEdges[j];
        let n = min(atomicLoad(&edgeTriCount[k]), 2u);
        for (var s = 0u; s < n; s++) {
            let t = tris[edgeTris[2u * k + s]];
            let a = select(verts[t.a].pos, q, t.a == x);
            let b = select(verts[t.b].pos, q, t.b == x);
            let c = select(verts[t.c].pos, q, t.c == x);
            if (!onMirrorWall(a) || !onMirrorWall(b) || !onMirrorWall(c)) { continue; }
            if (dot(cross(b - a, c - a), params.cutNormal) <= 0.0) { return false; }
        }
    }
    return true;
}

/**
 * Dołek w zaślepce: wszyscy sąsiedzi x leżą na ścianie, a jego wachlarz rzucony na nią patrzy jak zaślepka (`keepsCap`), więc
 * to nie zewnętrzny bok cienkiej części. `pullToCut` go nie kładzie, gdy środek jego teksla wypada już na płaskiej zaślepce obok
 * dołka (teksel h, dołek o promieniu rzędu h).
 */
fn capDent(x: u32) -> bool {
    let adj = adjacency[x];
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        if (!onMirrorWall(verts[otherEnd(vertEdges[j], x)].pos)) { return false; }
    }
    return keepsCap(x);
}

/**
 * Wierzchołek x lepszy do rzutu na ścianę niż y: najpierw ten, który nie odwraca zaślepki (`keepsCap`), potem bliższy ściany,
 * remis rozstrzyga indeks.
 */
fn betterPull(x: u32, y: u32) -> bool {
    let kx = keepsCap(x);
    if (kx != keepsCap(y)) { return kx; }
    let gx = cutGap(verts[x].pos);
    let gy = cutGap(verts[y].pos);
    return gx < gy || (gx == gy && x < y);
}

/** Sąsiad wierzchołka v najlepszy do rzutu na ścianę (`seamPullable`, `betterPull`); NO_IDX, gdy takiego nie ma. */
fn bestOffWall(v: u32) -> u32 {
    let adj = adjacency[v];
    var best = NO_IDX;
    for (var j = adj.start; j < adj.start + adj.count; j++) {
        let u = otherEnd(vertEdges[j], v);
        if (!seamPullable(u)) { continue; }
        if (best == NO_IDX || betterPull(u, best)) { best = u; }
    }
    return best;
}

/**
 * Wierzchołek i w trójkącie t naprzeciw cięciwy: krawędzi v–w z obu końcami na szwie, której żaden trójkąt nie jest zaślepką
 * (zaślepka styka się tam sama ze sobą tylko krawędzią). Z dwóch wierzchołków naprzeciw niej liczy się lepszy (`betterPull`).
 */
fn chordApex(i: u32, t: u32, v: u32) -> bool {
    let w = thirdVertex(t, i, v);
    if (!onMirrorWall(verts[v].pos) || !onMirrorWall(verts[w].pos)) { return false; }
    let k = edgeBetween(v, w);
    if (k == NO_IDX || capCount(k) != 0u || !capVertex(v) || !capVertex(w)) { return false; }
    let n = min(atomicLoad(&edgeTriCount[k]), 2u);
    for (var s = 0u; s < n; s++) {
        let y = thirdVertex(edgeTris[2u * k + s], v, w);
        if (y != i && seamPullable(y) && betterPull(y, i)) { return false; }
    }
    return true;
}
