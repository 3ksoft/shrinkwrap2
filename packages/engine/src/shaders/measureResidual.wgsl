  let k = gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  let e = edges[k];
  let c = abs(distance(verts[e.a].pos, verts[e.b].pos) - e.rest) / max(e.rest, 1e-12);
  atomicMax(&stats.maxResidual, bitcast<u32>(c));
  atomicAdd(&stats.sumResidual, u32(min(c * 1e6, 4294967295.0)));
