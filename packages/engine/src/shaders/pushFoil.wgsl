  // Pchnięcie wierzchołka z kontaktu cięciw: średnia pchnięć jego trójkątów (`chordFoil`), z kontaktem, który może
  // podnieść górną granicę (cięciwa w celu jest gorsza niż wyjście z rowka). Liczniki zerują się na następny podstep.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let q = vec3<i32>(atomicExchange(&wrapPush[i].x, 0), atomicExchange(&wrapPush[i].y, 0), atomicExchange(&wrapPush[i].z, 0));
  let n = atomicExchange(&wrapPush[i].count, 0u);
  var v = verts[i];
  if (n == 0u || v.invMass <= 0.0) { return; }
  let delta = vec3f(q) / f32(n) * (params.h / WRAP_PUSH_ONE);
  v.pos = wrapContact(i, v.pos, v.pos + delta, true);
  v.iterPos = v.pos;
  verts[i] = v;
