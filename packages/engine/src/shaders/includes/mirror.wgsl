// Lustro folii względem płaszczyzny odcięcia, po dociągnięciu do niej (`pullToCut`) i domknięciu zaślepki (`closeSeam`).
// Trójkąty zaślepki (`capTriangle` z `includes/cap.wgsl`) wylatują, reszta dostaje odbite kopie z odwróconą kolejnością
// (odbicie zmienia orientację). Wierzchołki szwu (na ścianie i w trójkącie zaślepki, `seam` z `markSeam`) są wspólne dla
// obu połówek, każdy inny dostaje odbitą kopię pod V + i, także wierzchołek na ścianie poza szwem (bok położony na płaszczyźnie
// wzdłuż krawędzi): wspólny dawałby krawędź czterech trójkątów. Martwe elementy usuwa kompaktowanie.

/** Siatka z kopią mieści się w buforach; inaczej lustra nie ma, a `startMirror` zgłasza przepełnienie. */
fn mirrorFits() -> bool {
    return 2u * atomicLoad(&counts.vertCount) <= arrayLength(&verts)
        && 2u * atomicLoad(&counts.edgeCount) <= arrayLength(&edges)
        && 2u * atomicLoad(&counts.triCount) <= arrayLength(&tris);
}

fn onSeam(x: u32) -> bool {
    return atomicLoad(&seam[x]) != 0u;
}

/** Indeks odbicia wierzchołka x: on sam na szwie, kopia poza nim. */
fn mirrorIndex(x: u32) -> u32 {
    return select(x + atomicLoad(&counts.vertCount), x, onSeam(x));
}
