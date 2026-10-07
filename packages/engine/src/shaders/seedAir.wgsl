  if (any(gid >= vec3<u32>(grid.res))) { return; }
  let last = grid.res - 1u;
  let onBorder = any(gid == vec3<u32>(0u)) || any(gid == vec3<u32>(last));
  let i = cellIndex(gid);
  if (onBorder && bitcast<f32>(atomicLoad(&dist[i])) > grid.skin) {
    air[i] = 1u;
  }
