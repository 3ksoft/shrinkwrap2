  // Początek owijania: wierzchołek, który dociąganie by przesunęło (jest kierunek na zewnątrz, nie leży przy
  // ścianie z naprawy ani z wypełniania zakrytego, ani na ścianie wyrzeźbionej z rzutów), dostaje masę 1 i swoją
  // odległość od celu jako górną granicę kontaktu (`wrapVerts.bound`). Reszta ma masę 0 i stoi. Odległość z
  // ostatniego kontaktu (`dist`) to połowa offsetu: pierwszy kontakt nie ma zapasu na krok i dopiero ją mierzy.
  let id = gid.y * nwg.x * 64u + gid.x;
  if (id >= atomicLoad(&counts.vertCount)) { return; }
  var v = verts[id];
  v.prevPos = v.pos;
  v.iterPos = v.pos;
  v.invMass = 0.0;
  var w = WrapVertex(vec3f(0.0), 0.0, 0.5 * params.pullOffset * params.h);
  if (!onWall(v.pos)) {
    let out = outwardFrom(v.pos);
    if (out.w > 0.0 && out.w <= skinMax() + PULL_WALL * params.h) {
      v.invMass = 1.0;
      w.bound = out.w;
    }
  }
  verts[id] = v;
  wrapVerts[id] = w;
