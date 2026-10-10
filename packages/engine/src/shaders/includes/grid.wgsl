const INF_BITS: u32 = 0x7f800000u;
const NO_IDX: u32 = 0xffffffffu;
// Najmniejszy skin w ułamku h: przy skin ≥ h/2 z dwóch sąsiednich komórek po dwóch stronach
// powierzchni co najmniej jedna jest błotkiem, więc powietrze nie przecieka przez cienką ściankę.
const SKIN_FLOOR: f32 = 0.6;

fn skinMax() -> f32 {
    return max(params.skin, SKIN_FLOOR * params.h);
}

fn reach() -> f32 {
    return skinMax() + params.ramp + params.h;
}

fn cellCoord(i: u32) -> vec3<u32> {
    return vec3<u32>(i % params.res, (i / params.res) % params.res, i / (params.res * params.res));
}

fn cellIndex(c: vec3<u32>) -> u32 {
    return (c.z * params.res + c.y) * params.res + c.x;
}

fn cellCenter(c: vec3<u32>) -> vec3f {
    return params.origin + (vec3f(c) + 0.5) * params.h;
}

fn inGrid(c: vec3<i32>) -> bool {
    let r = i32(params.res);
    return all(c >= vec3<i32>(0)) && all(c < vec3<i32>(r));
}
