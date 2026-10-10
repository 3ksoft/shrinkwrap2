  var area = 0.0;
  var volume = 0.0;
  if (all(gid < vec3<u32>(params.res))) {
    let c = vec3<i32>(gid);
    let rho = mudDensity(c);
    let gx = mudDensity(c + vec3<i32>(1, 0, 0)) - mudDensity(c - vec3<i32>(1, 0, 0));
    let gy = mudDensity(c + vec3<i32>(0, 1, 0)) - mudDensity(c - vec3<i32>(0, 1, 0));
    let gz = mudDensity(c + vec3<i32>(0, 0, 1)) - mudDensity(c - vec3<i32>(0, 0, 1));
    area = 0.5 * length(vec3f(gx, gy, gz)) * params.h * params.h;
    volume = rho * params.h * params.h * params.h;
  }
  scratchA[lix] = area;
  scratchB[lix] = volume;
  reducePair(lix, 64u);
  if (lix == 0u) {
    let w = (wid.z * nwg.y + wid.y) * nwg.x + wid.x;
    partials[2u * w] = scratchA[0];
    partials[2u * w + 1u] = scratchB[0];
  }
