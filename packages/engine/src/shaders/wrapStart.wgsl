  // Początek owijania: wierzchołek, który dociąganie by przesunęło (jest kierunek na zewnątrz, nie leży przy
  // ścianie z naprawy ani z wypełniania zakrytego, ani na ścianie wyrzeźbionej z rzutów), dostaje masę 1 i swoją
  // odległość od celu jako górną granicę kontaktu (`wrapVerts.bound`), a offset kontaktu to `params.pullOffset` (podnosi go `wrapOffset`). Reszta ma masę 0 i stoi. Odległość z
  // ostatniego kontaktu (`dist`) to połowa offsetu: pierwszy kontakt nie ma zapasu na krok i dopiero ją mierzy.
  let id = gid.y * nwg.x * 64u + gid.x;
  if (id >= atomicLoad(&counts.vertCount)) { return; }
  var v = verts[id];
  v.prevPos = v.pos;
  v.iterPos = v.pos;
  v.invMass = 0.0;
  let offset = params.pullOffset * params.h;
  var w = WrapVertex(vec3f(0.0), 0.0, 0.5 * offset, offset, 0.0, 0.0);
  // Wierzchołek bliżej ściany odcięcia niż celu (zaślepka) jest ruchomy: kontakt (`wrapContact`) trzyma go na ścianie.
  let near = nearestTargetPoint(v.pos);
  if (params.noHold != 0u) {
    v.invMass = 1.0;
    w.bound = select(skinMax() + PULL_WALL * params.h, distance(v.pos, near.xyz), near.w != 0.0);
  } else if (cutGap(v.pos) < select(1e30, distance(v.pos, near.xyz), near.w != 0.0)) {
    v.invMass = 1.0;
  } else if (!onWall(v.pos)) {
    let out = outwardFrom(v.pos);
    if (out.w > 0.0 && out.w <= skinMax() + PULL_WALL * params.h) {
      v.invMass = 1.0;
      w.bound = out.w;
    }
  }
  verts[id] = v;
  wrapVerts[id] = w;
