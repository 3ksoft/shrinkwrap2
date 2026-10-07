fn cellOpen(i: u32) -> bool {
    return bitcast<f32>(atomicLoad(&dist[i])) > grid.skin;
}

fn mudDensity(c: vec3<i32>) -> f32 {
    if (!inGrid(c)) { return 0.0; }
    let i = cellIndex(vec3<u32>(c));
    let outside = air[i] != 0u;
    var border = false;
    for (var dz = -1; dz <= 1; dz++) {
        for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
                let n = c + vec3<i32>(dx, dy, dz);
                let nOutside = !inGrid(n) || air[cellIndex(vec3<u32>(n))] != 0u;
                border = border || (nOutside != outside);
            }
        }
    }
    if (!border) { return select(1.0, 0.0, outside); }
    let d = bitcast<f32>(atomicLoad(&dist[i]));
    let ramp = clamp(0.5 + (grid.skin - d) / grid.ramp, 0.0, 1.0);
    return select(max(ramp, 0.5), min(ramp, 0.5), outside);
}
