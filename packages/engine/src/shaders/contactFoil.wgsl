  // Kontakt po iteracji więzów: ruch od pozycji sprzed iteracji (`iterPos`, z Chebysheva) do nowej.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  var v = verts[i];
  if (v.invMass <= 0.0) { return; }
  v.pos = wrapContact(i, v.iterPos, v.pos, false);
  verts[i] = v;
