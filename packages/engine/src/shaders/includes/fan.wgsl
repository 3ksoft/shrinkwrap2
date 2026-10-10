// Wachlarz trójkątów wokół wierzchołka przez sąsiadów przez krawędź (`triNeighbors[3t + s]` za krawędzią
// t[s] → t[s+1]); siatka zamknięta i zgodnie zorientowana.
/** Najwięcej trójkątów w wachlarzu; dłuższy wachlarz (albo pęknięty) wierzchołek wyklucza. */
const FAN_MAX: u32 = 32u;

fn triVerts(t: u32) -> vec3u {
    let x = tris[t];
    return vec3u(x.a, x.b, x.c);
}

/** Pozycja v w trójkącie (0–2), 3 gdy go nie ma. */
fn cornerOf(x: vec3u, v: u32) -> u32 {
    return select(select(select(3u, 2u, x.z == v), 1u, x.y == v), 0u, x.x == v);
}

/** Następny trójkąt wokół v: sąsiad za krawędzią (t[i+2] → t[i]), gdy v = t[i]. */
fn nextAround(t: u32, v: u32) -> u32 {
    let i = cornerOf(triVerts(t), v);
    return triNeighbors[3u * t + (i + 2u) % 3u];
}

/** Wierzchołek za v w trójkącie t: obchodząc wachlarz, kolejne trójkąty dają wszystkich sąsiadów v po razie. */
fn afterIn(t: u32, v: u32) -> u32 {
    let x = triVerts(t);
    return x[(cornerOf(x, v) + 1u) % 3u];
}

/** Stopień v (liczba trójkątów wachlarza) od trójkąta t; FAN_MAX + 1, gdy wachlarz się nie zamyka. */
fn fanSize(t: u32, v: u32) -> u32 {
    var cur = t;
    for (var n = 1u; n <= FAN_MAX; n++) {
        cur = nextAround(cur, v);
        if (cur == t) { return n; }
        if (cur == 0xffffffffu || cornerOf(triVerts(cur), v) == 3u) { break; }
    }
    return FAN_MAX + 1u;
}

/** Czy x jest sąsiadem v (wachlarz od trójkąta t). */
fn inFan(t: u32, v: u32, x: u32) -> bool {
    var cur = t;
    for (var n = 0u; n < FAN_MAX; n++) {
        if (afterIn(cur, v) == x) { return true; }
        cur = nextAround(cur, v);
        if (cur == t || cur == 0xffffffffu) { break; }
    }
    return false;
}
