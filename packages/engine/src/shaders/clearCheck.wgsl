  let n = binRes();
  if (any(gid >= vec3<u32>(n))) { return; }
  atomicStore(&binCount[binIndex(gid)], 0u);
  if (all(gid == vec3<u32>(0u))) {
    atomicStore(&checkStats.intersections, 0u);
    atomicStore(&checkStats.binOverflow, 0u);
    atomicStore(&checkStats.needles, 0u);
    atomicStore(&checkStats.minQuality, 0x7f800000u);
    atomicStore(&checkStats.flipped, 0u);
    atomicStore(&checkStats.adjacencyErrors, 0u);
    atomicStore(&checkStats.shortEdges, 0u);
    atomicStore(&checkStats.folds, 0u);
    atomicStore(&checkStats.sharpFolds, 0u);
    atomicStore(&checkStats.maxDegree, 0u);
    atomicStore(&checkStats.highDegree, 0u);
  }
