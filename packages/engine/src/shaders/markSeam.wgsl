  // Szew lustra: wierzchołki trójkątów zaślepki (`seam` czyści `clearFlips`).
  let t = gid.y * nwg.x * 64u + gid.x;
  if (t >= atomicLoad(&counts.triCount) || !capTriangle(t)) { return; }
  let x = tris[t];
  atomicStore(&seam[x.a], 1u);
  atomicStore(&seam[x.b], 1u);
  atomicStore(&seam[x.c], 1u);
