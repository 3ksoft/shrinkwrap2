// Kwadryki QEM folii (`quadrics`): suma kwadratów odległości od płaszczyzn trójkątów, wyśrodkowana w
// wierzchołku. Macierz 4×4 [A b; bᵀ c] dla y = x − p (p: obecna pozycja wierzchołka), koszt yᵀAy + 2bᵀy + c;
// wyśrodkowanie trzyma liczby małe, więc f32 nie gubi kosztu rzędu (0.5 h)² w różnicy dużych liczb.

fn loadQuadric(i: u32) -> mat4x4f {
    let q = quadrics[i];
    return mat4x4f(
        vec4f(q.aa.x, q.ab.x, q.ab.y, q.b.x),
        vec4f(q.ab.x, q.aa.y, q.ab.z, q.b.y),
        vec4f(q.ab.y, q.ab.z, q.aa.z, q.b.z),
        vec4f(q.b, q.c),
    );
}

fn storeQuadric(i: u32, m: mat4x4f) {
    quadrics[i].aa = vec3f(m[0].x, m[1].y, m[2].z);
    quadrics[i].ab = vec3f(m[0].y, m[0].z, m[1].z);
    quadrics[i].b = m[3].xyz;
    quadrics[i].c = m[3].w;
}

/** Ta sama kwadryka wyśrodkowana o `delta` dalej: y = delta + z. */
fn shiftQuadric(m: mat4x4f, delta: vec3f) -> mat4x4f {
    let a = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
    let b = m[3].xyz + a * delta;
    let c = quadricCost(m, delta);
    return mat4x4f(vec4f(a[0], b.x), vec4f(a[1], b.y), vec4f(a[2], b.z), vec4f(b, c));
}

fn quadricCost(m: mat4x4f, y: vec3f) -> f32 {
    let y4 = vec4f(y, 1.0);
    return dot(y4, m * y4);
}
