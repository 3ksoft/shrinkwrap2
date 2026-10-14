// Lustro folii względem płaszczyzny odcięcia, po dociągnięciu do niej (`pullToCut`). Trójkąty zaślepki (trzy wierzchołki na
// ścianie) wylatują, reszta dostaje odbite kopie z odwróconą kolejnością (odbicie zmienia orientację). Wierzchołki szwu (na
// ścianie i w trójkącie zaślepki, `seam` z `markSeam`) są wspólne dla obu połówek, każdy inny dostaje odbitą kopię pod V + i,
// także wierzchołek na ścianie poza szwem (bok położony na płaszczyźnie wzdłuż krawędzi): wspólny dawałby krawędź czterech
// trójkątów. Martwe elementy usuwa kompaktowanie.

/** Tolerancja „na ścianie” w ułamku h: wierzchołki stawia na niej rzut, więc różnią się tylko błędem f32. */
const MIRROR_WALL: f32 = 1e-3;

/** Siatka z kopią mieści się w buforach; inaczej lustra nie ma, a `startMirror` zgłasza przepełnienie. */
fn mirrorFits() -> bool {
    return 2u * atomicLoad(&counts.vertCount) <= arrayLength(&verts)
        && 2u * atomicLoad(&counts.edgeCount) <= arrayLength(&edges)
        && 2u * atomicLoad(&counts.triCount) <= arrayLength(&tris);
}

fn onMirrorWall(p: vec3f) -> bool {
    return abs(cutGap(p)) < MIRROR_WALL * params.h;
}

/** Punkt odbity względem ściany odcięcia. */
fn mirrored(p: vec3f) -> vec3f {
    return p + 2.0 * params.cutNormal * cutGap(p);
}

fn onSeam(x: u32) -> bool {
    return atomicLoad(&seam[x]) != 0u;
}

/** Indeks odbicia wierzchołka x: on sam na szwie, kopia poza nim. */
fn mirrorIndex(x: u32) -> u32 {
    return select(x + atomicLoad(&counts.vertCount), x, onSeam(x));
}

/** Trójkąt zaślepki: trzy wierzchołki na ścianie. */
fn capTriangle(t: u32) -> bool {
    let x = tris[t];
    return onMirrorWall(verts[x.a].pos) && onMirrorWall(verts[x.b].pos) && onMirrorWall(verts[x.c].pos);
}
