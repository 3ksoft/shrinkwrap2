  if (any(gid >= vec3u(params.res))) { return; }
  let i = cellIndex(gid);
  // Zachowaj cienkie ścianki i szczelność skinu na kratce Surface Nets.
  if (bitcast<f32>(atomicLoad(&dist[i])) <= skin[i]) {
    air[i] = 0u;
    return;
  }
  // Obie kratki mają po 4 komórki marginesu, ale różne h. Granice bloku
  // zaokrąglamy wspólnie, żeby każda próbka trafiła do dokładnie jednej komórki.
  let n = params.mudRes;
  let ratio = f32(n - 8u) / f32(params.res - 8u);
  let start = (vec3f(gid) - 4.0) * ratio + 4.0;
  let lo = vec3i(round(start));
  let hi = vec3i(round((vec3f(gid) - 3.0) * ratio + 4.0));
  let size = hi - lo;
  let begin = max(lo, vec3i(0));
  let end = min(hi, vec3i(i32(n)));
  var solidCount = 0;
  for (var z = begin.z; z < end.z; z++) {
    for (var y = begin.y; y < end.y; y++) {
      for (var x = begin.x; x < end.x; x++) {
        let j = (u32(z) * n + u32(y)) * n + u32(x);
        solidCount += select(0, 1, fineAir[j] == 0u);
      }
    }
  }
  // Poza drobną kratką jest powietrze. Przy remisie zostaje błotko.
  air[i] = select(0u, 1u, 2 * solidCount < size.x * size.y * size.z);
