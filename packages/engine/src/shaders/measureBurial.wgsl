  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  let d = bitcast<f32>(atomicLoad(&dist[i]));
  // Komórka przecina cel, gdy jej środek leży bliżej niż pół przekątnej.
  if (d > 0.87 * params.h) { return; }
  atomicAdd(&wrapStats.cells, 1u);
  let a = nearAir[i];
  if (a == NO_IDX) {
    atomicAdd(&wrapStats.unreached, 1u);
    return;
  }
  // Pole jest bez znaku, więc komórka może leżeć pod powierzchnią celu. Mierzymy od punktu celu:
  // rzut p = c − d·∇d, bo gradient wskazuje od powierzchni po obu jej stronach.
  let c = vec3<i32>(gid);
  var g = vec3f(0.0);
  for (var axis = 0u; axis < 3u; axis++) {
    let o = vec3<i32>(axisStep(axis));
    if (!inGrid(c + o) || !inGrid(c - o)) { continue; }
    let up = bitcast<f32>(atomicLoad(&dist[cellIndex(vec3<u32>(c + o))]));
    let down = bitcast<f32>(atomicLoad(&dist[cellIndex(vec3<u32>(c - o))]));
    g[axis] = up - down;
  }
  let p = cellCenter(gid) - d * g / max(length(g), 1e-12);
  // Zakopanie: o ile punkt celu leży dalej od folii (≈ najbliższego powietrza) niż s.
  let burial = max(distance(p, cellCenter(cellCoord(a))) - skin[i], 0.0);
  atomicMax(&wrapStats.maxBurial, bitcast<u32>(burial));
