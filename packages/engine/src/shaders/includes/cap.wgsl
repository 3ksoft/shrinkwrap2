// Zaślepka odcięcia z samych pozycji: wierzchołki na ścianie i trójkąty, które całe na niej leżą. Lustro (`includes/mirror.wgsl`)
// usuwa te trójkąty, domykanie (`includes/seam.wgsl`) pilnuje, żeby nie stykały się same ze sobą tylko krawędzią ani wierzchołkiem.

/** Tolerancja „na ścianie” w ułamku h: wierzchołki stawia na niej rzut, więc różnią się tylko błędem f32. */
const MIRROR_WALL: f32 = 1e-3;

fn onMirrorWall(p: vec3f) -> bool {
    return abs(cutGap(p)) < MIRROR_WALL * params.h;
}

/** Punkt odbity względem ściany odcięcia. */
fn mirrored(p: vec3f) -> vec3f {
    return p + 2.0 * params.cutNormal * cutGap(p);
}

/** Trójkąt zaślepki: trzy wierzchołki na ścianie. */
fn capTriangle(t: u32) -> bool {
    let x = tris[t];
    return onMirrorWall(verts[x.a].pos) && onMirrorWall(verts[x.b].pos) && onMirrorWall(verts[x.c].pos);
}
