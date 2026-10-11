  // Naciąg folii, która się kurczy: na początku podstepu długość spoczynkowa krawędzi to WRAP_SHRINK obecnej.
  // Przy stałych długościach folia startująca na skinie wpadała w ściskanie tam, gdzie musi stracić pole (łuk
  // wokół krawędzi sześcianu kurczy się z promienia skinu do offsetu), i marszczyła się.
  const WRAP_SHRINK = 0.9;
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  edges[k].rest = WRAP_SHRINK * distance(verts[edges[k].a].pos, verts[edges[k].b].pos);
  edges[k].lambda = 0.0;
