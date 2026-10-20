// Owijanie: kontakt wierzchołka folii z celem.

/**
 * Wierzchołek `i` po ruchu z `src` do `to`. Krok najwyżej do połowy offsetu wierzchołka (`wrapVerts.offset`, z
 * `wrapOffset`) od celu (od odległości z ostatniego kontaktu, `wrapVerts.dist`): odległość od celu jest 1-Lipschitz, więc
 * taki krok nie przechodzi przez cel. Potem
 * odległość od celu (`nearestOnTarget`) przycięta do [offset, `wrapVerts.bound`]: folia nie wchodzi bliżej celu niż
 * offset i nie odchodzi dalej, niż leżała na początku (nie wychodzi z rowków, które błotko wypełniło), chyba że
 * `lift`: wtedy górna granica rośnie do nowej odległości. Dalej od celu niż zasięg kubełków odległość jest nieznana
 * i nic się nie przycina. Wierzchołek bliżej ściany odcięcia niż celu idzie na ścianę (`cutGap`).
 */
fn wrapContact(i: u32, src: vec3f, to: vec3f, lift: bool) -> vec3f {
    let w = wrapVerts[i];
    let offset = w.offset;
    var p = to;
    let room = max(w.dist - 0.5 * offset, 0.0);
    let step = length(to - src);
    if (step > room) { p = src + (to - src) * (room / step); }
    let near = nearestOnTarget(p);
    // Bliżej ściany odcięcia niż celu: wierzchołek zaślepki leży na ścianie, a cel za przekrojem go nie odpycha.
    let far = select(near.w, TARGET_REACH * params.h, near.w < 0.0);
    if (cutGap(p) < far) {
        wrapVerts[i].dist = far;
        return toCutWall(p);
    }
    if (near.w < 0.0) {
        wrapVerts[i].dist = TARGET_REACH * params.h;
        return p;
    }
    if (near.w < 1e-12) { return src; }
    var bound = max(w.bound, offset);
    if (lift) {
        bound = max(bound, near.w);
        wrapVerts[i].bound = bound;
    }
    let d = clamp(near.w, offset, bound);
    wrapVerts[i].dist = d;
    return near.xyz + (p - near.xyz) * (d / near.w);
}
