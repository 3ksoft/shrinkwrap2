  // Po dociągnięciu: w `pullDir.w` zamiast kroku zapas na więz cięciw, do skinu błotka od offsetu
  // docelowego. Większy wypychał płaty na sąsiednie i robił przebicia.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount)) { return; }
  let d = pullDir[i];
  if (dot(d.xyz, d.xyz) == 0.0) { return; }
  pullDir[i].w = max(skinMax() - params.pullOffset * params.h, 0.0);
