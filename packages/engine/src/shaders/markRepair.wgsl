  // Kandydaci naprawy: krawędzie trójkątów, które kontrola folii oznaczyła jako przecinające się (flaga 1 w
  // `foilCheck`), igły (2) albo odwrócone (4), i krawędzie płetw: normalne trójkątów różnią się o więcej niż 120° (cosinus poniżej FIN_FOLD), a środek
  // krawędzi co najmniej FIN_DISTANCE · h od celu (ostrze błotka nad zakrytym, folia bez celu pod spodem; owinięte
  // cienkie elementy celu mają załamania przy offsecie). `proposeRepair` sprawdza je i zamienia znacznik na klucz.
  const FIN_FOLD: f32 = -0.5;
  const FIN_DISTANCE: f32 = 1.0;
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeFlip) || atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let t0 = edgeTris[2u * k];
  let t1 = edgeTris[2u * k + 1u];
  let flags = atomicLoad(&foilCheck[t0]) | atomicLoad(&foilCheck[t1]);
  if ((flags & 7u) != 0u) {
    edgeFlip[k] = 1u;
    return;
  }
  let s = tris[t0];
  let t = tris[t1];
  let n0 = cross(verts[s.b].pos - verts[s.a].pos, verts[s.c].pos - verts[s.a].pos);
  let n1 = cross(verts[t.b].pos - verts[t.a].pos, verts[t.c].pos - verts[t.a].pos);
  let l = length(n0) * length(n1);
  if (l < 1e-30 || dot(n0, n1) >= FIN_FOLD * l) { return; }
  let e = edges[k];
  // Odbita połowa folii (lustro) mierzy odległość od celu w odbiciu (`keepSide`).
  if (targetDistance(keepSide(0.5 * (verts[e.a].pos + verts[e.b].pos))) >= FIN_DISTANCE * params.h) { edgeFlip[k] = 1u; }
