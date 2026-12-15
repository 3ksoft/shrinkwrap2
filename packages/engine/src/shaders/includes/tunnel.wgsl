// Otoczenie 3×3×3 komórki jako maska 27 bitów: bit (dx + 1) + 3 (dy + 1) + 9 (dz + 1), środek to bit 13.
const NB_ALL: u32 = 0x7ffffffu;
const NB_CENTER: u32 = 0x2000u;
/** Sąsiedzi przez ścianę (6). */
const NB_FACES: u32 = 0x415410u;
/** Narożniki (dx, dy, dz ≠ 0); bez nich i bez środka zostaje otoczenie 18. */
const NB_CORNERS: u32 = 0x5140145u;
/** Bity z dx = −1 i dx = +1, dy = −1 i dy = +1: przesunięcie maski o krok wzdłuż osi przenosi bit przez brzeg wiersza. */
const NB_X0: u32 = 0x1249249u;
const NB_X2: u32 = 0x4924924u;
const NB_Y0: u32 = 0x1c0e07u;
const NB_Y2: u32 = 0x70381c0u;

/** Maska poszerzona o sąsiadów przez ścianę, w obrębie 3×3×3. */
fn nbGrow6(m: u32) -> u32 {
    let x = ((m << 1u) & ~NB_X0) | ((m >> 1u) & ~NB_X2);
    let y = ((m << 3u) & ~NB_Y0) | ((m >> 3u) & ~NB_Y2);
    return (m | x | y | (m << 9u) | (m >> 9u)) & NB_ALL;
}

/**
 * Liczba kawałków powietrza (6-spójnych w otoczeniu 18) przylegających ścianą do środka, najwyżej 2: dla błotka
 * 26-spójnego i powietrza 6-spójnego to liczba topologiczna T6 (Bertrand, Malandain). Komórka z jednym kawałkiem
 * dołącza do powietrza bez nowej pętli powietrza, więc bez nowego uchwytu folii.
 */
fn airPieces(open: u32) -> u32 {
    let near = open & NB_ALL & ~NB_CORNERS & ~NB_CENTER;
    var rest = near;
    var count = 0u;
    while (rest != 0u && count < 2u) {
        var piece = rest & (~rest + 1u);
        loop {
            let next = nbGrow6(piece) & near;
            if (next == piece) { break; }
            piece = next;
        }
        if ((piece & NB_FACES) != 0u) { count++; }
        rest &= ~piece;
    }
    return count;
}

/** Maska powietrza w otoczeniu 3×3×3 komórki c, bez środka; poza kratką jest powietrze. */
fn nbOpen(c: vec3<u32>) -> u32 {
    var open = 0u;
    for (var k = 0u; k < 27u; k++) {
        if (k == 13u) { continue; }
        let n = vec3<i32>(c) + vec3<i32>(i32(k % 3u) - 1, i32((k / 3u) % 3u) - 1, i32(k / 9u) - 1);
        if (!inGrid(n) || air[cellIndex(vec3<u32>(n))] != 0u) { open |= 1u << k; }
    }
    return open;
}

/** Któraś z ośmiu kostek 2×2×2 wokół środka ma w masce `open` konfigurację krytyczną (`criticalCorners`). */
fn nbCritical(open: u32) -> bool {
    for (var k = 0u; k < 8u; k++) {
        var cube = 0u;
        for (var j = 0u; j < 8u; j++) {
            let o = vec3<i32>(cornerOffset(j)) - vec3<i32>(cornerOffset(k)) + vec3<i32>(1);
            if ((open & (1u << u32(o.x + 3 * o.y + 9 * o.z))) != 0u) { cube |= 1u << j; }
        }
        if (criticalCorners(cube) != 0u) { return true; }
    }
    return false;
}
