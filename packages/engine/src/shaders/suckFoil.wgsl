  // Ssanie na początku podstepu: wierzchołek idzie o WRAP_SUCTION · h w stronę najbliższego punktu celu, z
  // kontaktem; dalej od celu niż zasięg kubełków wzdłuż normalnej folii do środka. Naciąg sam nie ściąga płaskiej
  // ściany folii (płaska membrana nie ma siły normalnej). Ssanie wzdłuż normalnej folii przesuwało wierzchołki na
  // brzegu cienkich elementów w bok, a kontakt odpychał je promieniowo od krawędzi: przez kolejne podstepy arkusz
  // objeżdżał brzeg na drugą stronę i przebijał drugi arkusz. Ruch w stronę celu jest promieniowy, a rozkład
  // styczny robi tylko naciąg. Historia Chebysheva od nowa.
  const WRAP_SUCTION = 0.05;
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  var v = verts[i];
  if (v.invMass <= 0.0) { return; }
  let near = nearestOnTarget(v.pos);
  var dir = -wrapVerts[i].normal;
  if (near.w > 1e-12) { dir = (near.xyz - v.pos) / near.w; }
  v.pos = wrapContact(i, v.pos, v.pos + dir * (WRAP_SUCTION * params.h), false);
  v.iterPos = v.pos;
  verts[i] = v;
