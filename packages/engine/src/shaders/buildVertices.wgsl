  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  cellVert[i] = NO_IDX;
  if (any(gid >= vec3<u32>(params.res - 1u))) { return; }
  // Jeden wierzchołek na liść drzewa, w jego komórce o najmniejszym rogu: średnia wierzchołków Surface
  // Nets komórek liścia (każdy to średnia przecięć jej krawędzi). Liść poziomu 0 to zwykłe Surface Nets.
  // Średnia na wypukłości leży pod poziomem skin, więc wierzchołek grubego liścia idzie krokami Newtona
  // po polu na d = s, nie dalej niż do brzegu liścia.
  let level = leafLevel(gid);
  let size = 1u << level;
  if (any((gid & vec3<u32>(size - 1u)) != vec3<u32>(0u))) { return; }
  var sum = vec3f(0.0);
  var n = 0u;
  for (var z = 0u; z < size; z++) {
    for (var y = 0u; y < size; y++) {
      for (var x = 0u; x < size; x++) {
        let crossing = cellCrossings(gid + vec3<u32>(x, y, z));
        if (crossing.w == 0.0) { continue; }
        sum += crossing.xyz / crossing.w;
        n++;
      }
    }
  }
  if (n == 0u) { return; }
  let v = atomicAdd(&counts.vertCount, 1u);
  if (v >= arrayLength(&verts)) {
    atomicSub(&counts.vertCount, 1u);
    atomicStore(&meshStats.overflow, 1u);
    return;
  }
  var p = sum / f32(n);
  if (level > 0u) {
    let lo = cellCenter(gid);
    let hi = cellCenter(gid + vec3<u32>(size));
    let e = 0.5 * params.h;
    for (var step = 0u; step < 4u; step++) {
      let offset = skinOffset(p);
      let g = vec3f(
        skinOffset(p + vec3f(e, 0.0, 0.0)) - skinOffset(p - vec3f(e, 0.0, 0.0)),
        skinOffset(p + vec3f(0.0, e, 0.0)) - skinOffset(p - vec3f(0.0, e, 0.0)),
        skinOffset(p + vec3f(0.0, 0.0, e)) - skinOffset(p - vec3f(0.0, 0.0, e)),
      ) / (2.0 * e);
      let g2 = dot(g, g);
      if (g2 < 1e-6) { break; }
      p = clamp(p - offset * g / g2, lo, hi);
    }
  }
  verts[v].pos = p;
  verts[v].prevPos = p;
  verts[v].iterPos = p;
  verts[v].invMass = 1.0;
  verts[v].id = v;
  cellVert[i] = v;
