  // Kawałki folii (`MeshStats.components`): etykieta wierzchołka to indeks wierzchołka tego samego kawałka, nie większy
  // od własnego; start: własny indeks. Potem COMPONENT_ROUNDS rund `linkLabels` i dwóch `jumpLabels`, na końcu
  // `countComponents` liczy wierzchołki, które są swoją etykietą.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i == 0u) { atomicStore(&meshStats.components, 0u); }
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  atomicStore(&label[i], i);
