  // Skompaktowana siatka z buforów pomocniczych z powrotem do `verts`, `edges`, `tris`.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i < compactCounts.verts) { verts[i] = vertsScratch[i]; }
  if (i < compactCounts.edges) { edges[i] = edgesScratch[i]; }
  if (i < compactCounts.tris) { tris[i] = trisScratch[i]; }
