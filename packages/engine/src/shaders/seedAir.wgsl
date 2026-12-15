  if (any(gid >= vec3<u32>(params.res))) { return; }
  let last = params.res - 1u;
  let onBorder = any(gid == vec3<u32>(0u)) || any(gid == vec3<u32>(last));
  let i = cellIndex(gid);
  air[i] = select(0u, 1u, onBorder && !lidCell(gid) && bitcast<f32>(atomicLoad(&dist[i])) > skin[i]);
