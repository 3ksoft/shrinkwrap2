  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  // Odległość od powietrza jest potrzebna tylko w pasie splatu, czyli przy celu i folii.
  if (bitcast<f32>(atomicLoad(&dist[i])) > reach()) {
    nearDst[i] = nearSrc[i];
    return;
  }
  nearDst[i] = jumpNearest(gid, i32(jump.step));
