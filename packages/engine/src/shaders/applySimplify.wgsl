  // Kolaps upraszczania, który wygrał dogrywkę, do punktu najmniejszego kosztu QEM (`edgeTarget`).
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTarget) || edgeTarget[k].w < 0.0 || !wonTie(k)) { return; }
  collapseInto(k, edgeTarget[k].xyz);
