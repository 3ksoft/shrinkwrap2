/** Odległość od celu w punkcie: trójliniowo z `dist` (dokładna odległość w pasie przy celu); 1e30 poza pasem. */
fn targetDistance(p: vec3f) -> f32 {
    let u = (p - params.origin) / params.h - 0.5;
    let base = vec3<i32>(floor(u));
    let f = u - floor(u);
    var d = 0.0;
    for (var k = 0u; k < 8u; k++) {
        let corner = vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u);
        let c = base + vec3<i32>(corner);
        if (!inGrid(c)) { return 1e30; }
        let x = bitcast<f32>(atomicLoad(&dist[cellIndex(vec3<u32>(c))]));
        if (x > 1e29) { return 1e30; }
        let w = select(1.0 - f, f, corner == vec3u(1u));
        d += w.x * w.y * w.z * x;
    }
    return d;
}
