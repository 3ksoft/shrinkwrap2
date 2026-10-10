/** Próbka c jest błotkiem; poza kratką jest powietrze (kostki drzewa przy górnym brzegu wystają za nią). */
fn solid(c: vec3<u32>) -> bool {
    if (any(c >= vec3<u32>(params.res))) { return false; }
    return air[cellIndex(c)] == 0u;
}

fn cornerOffset(k: u32) -> vec3<u32> {
    return vec3<u32>(k & 1u, (k >> 1u) & 1u, (k >> 2u) & 1u);
}

/**
 * Kierunek z błotka do powietrza w punkcie p: minus gradient trójliniowej interpolacji obsadzenia (błotko 1,
 * powietrze 0) z ośmiu próbek wokół. 0, gdy wszystkie próbki są takie same (punkt dalej niż komórka od brzegu
 * błotka). Określony także na ścianach wyrzeźbionych z rzutów, gdzie pole odległości od celu nie wskazuje strony.
 */
fn mudOutward(p: vec3f) -> vec3f {
    let u = (p - params.origin) / params.h - 0.5;
    let base = floor(u);
    let f = u - base;
    var grad = vec3f(0.0);
    for (var k = 0u; k < 8u; k++) {
        let corner = cornerOffset(k);
        let c = vec3<i32>(base) + vec3<i32>(corner);
        if (any(c < vec3<i32>(0)) || !solid(vec3<u32>(c))) { continue; }
        let w = select(1.0 - f, f, corner == vec3<u32>(1u));
        let s = select(vec3f(-1.0), vec3f(1.0), corner == vec3<u32>(1u));
        grad += s * vec3f(w.y * w.z, w.x * w.z, w.x * w.y);
    }
    return -grad;
}

fn axisStep(axis: u32) -> vec3<u32> {
    return vec3<u32>(select(0u, 1u, axis == 0u), select(0u, 1u, axis == 1u), select(0u, 1u, axis == 2u));
}

/**
 * Narożniki konfiguracji krytycznej kostki 2×2×2 o masce powietrza `open` (bit k = narożnik
 * `cornerOffset(k)`): szachownica na ścianie albo para przeciwległych narożników różna od pozostałych
 * sześciu. 0 = kostka ma jeden płat powierzchni.
 */
fn criticalCorners(open: u32) -> u32 {
    var flip = 0u;
    for (var axis = 0u; axis < 3u; axis++) {
        let p = (axis + 1u) % 3u;
        let q = (axis + 2u) % 3u;
        for (var side = 0u; side < 2u; side++) {
            let c0 = side << axis;
            let c1 = c0 | (1u << p);
            let c2 = c1 | (1u << q);
            let c3 = c0 | (1u << q);
            let face = (1u << c0) | (1u << c1) | (1u << c2) | (1u << c3);
            let diagonal = (1u << c0) | (1u << c2);
            let o = open & face;
            if (o == diagonal || o == (face ^ diagonal)) { flip |= o; }
        }
    }
    for (var k = 0u; k < 4u; k++) {
        let pair = (1u << k) | (1u << (7u - k));
        if (open == pair || open == (255u ^ pair)) { flip |= open; }
    }
    return flip;
}
