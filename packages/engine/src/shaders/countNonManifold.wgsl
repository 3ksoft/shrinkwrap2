  if (any(gid >= vec3<u32>(params.res - 1u))) { return; }
  // Drobna siatka bez scalania: wspólna ściana komórek dualnych gid i gid + ea to kwadrat próbek od
  // gid + ea. Każda jej przecięta krawędź daje trójkąt przy krawędzi siatki (gid, gid + ea), więc
  // 4 przecięcia to krawędź nierozmaitościowa. Naprawa błotka usuwa takie konfiguracje.
  for (var axis = 0u; axis < 3u; axis++) {
    let ea = axisStep(axis);
    let eb = axisStep((axis + 1u) % 3u);
    let ec = axisStep((axis + 2u) % 3u);
    let n = gid + ea;
    if (dot(n, ea) >= params.res - 1u) { continue; }
    let s00 = solid(n);
    let s10 = solid(n + eb);
    let s01 = solid(n + ec);
    let s11 = solid(n + eb + ec);
    let crossings = u32(s00 != s10) + u32(s01 != s11) + u32(s00 != s01) + u32(s10 != s11);
    if (crossings == 4u) { atomicAdd(&meshStats.nonManifoldEdges, 1u); }
  }
