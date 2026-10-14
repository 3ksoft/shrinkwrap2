fn skinOffset(x: vec3f) -> f32 {
    let far = reach();
    let u = (x - params.origin) / params.h - 0.5;
    let base = vec3<i32>(floor(u));
    let f = u - floor(u);
    var e = 0.0;
    for (var k = 0u; k < 8u; k++) {
        let o = cornerOffset(k);
        let c = base + vec3<i32>(o);
        if (!inGrid(c)) { return far; }
        let i = cellIndex(vec3<u32>(c));
        let d = bitcast<f32>(atomicLoad(&dist[i]));
        // Poza pasem splatu pole jest ∞: wynik nasycony, plus w powietrzu, minus w błotku.
        if (d > far) {
            let n = clamp(vec3<i32>(round(u)), vec3<i32>(0), vec3<i32>(i32(params.res) - 1));
            return select(-far, far, air[cellIndex(vec3<u32>(n))] != 0u);
        }
        let w = select(1.0 - f, f, o == vec3<u32>(1u));
        e += w.x * w.y * w.z * (d - skin[i]);
    }
    return clamp(e, -far, far);
}

/** Kierunek wzrostu pola d − s w x (różnice centralne o pół h), jednostkowy; 0, gdy pole jest tam płaskie (poza pasem). */
fn fieldDirection(x: vec3f) -> vec3f {
    let e = 0.5 * params.h;
    let g = vec3f(
        skinOffset(x + vec3f(e, 0.0, 0.0)) - skinOffset(x - vec3f(e, 0.0, 0.0)),
        skinOffset(x + vec3f(0.0, e, 0.0)) - skinOffset(x - vec3f(0.0, e, 0.0)),
        skinOffset(x + vec3f(0.0, 0.0, e)) - skinOffset(x - vec3f(0.0, 0.0, e)),
    );
    return select(vec3f(0.0), normalize(g), dot(g, g) > 1e-12);
}
