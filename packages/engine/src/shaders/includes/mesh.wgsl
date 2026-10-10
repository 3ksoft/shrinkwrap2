/** Próbka c jest błotkiem; poza kratką jest powietrze (kostki drzewa przy górnym brzegu wystają za nią). */
fn solid(c: vec3<u32>) -> bool {
    if (any(c >= vec3<u32>(params.res))) { return false; }
    return air[cellIndex(c)] == 0u;
}

fn cornerOffset(k: u32) -> vec3<u32> {
    return vec3<u32>(k & 1u, (k >> 1u) & 1u, (k >> 2u) & 1u);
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
