/** Komórka dalej od celu niż skin: tylko przez takie idzie powietrze. */
fn free(c: vec3<i32>) -> bool {
    let i = cellIndex(vec3<u32>(c));
    return bitcast<f32>(atomicLoad(&dist[i])) > skin[i];
}

fn axisVector(axis: u32) -> vec3<i32> {
    return vec3<i32>(i32(axis == 0u), i32(axis == 1u), i32(axis == 2u));
}

/**
 * Promień otwarcia wolnej przestrzeni w komórkach: promień rzeźbienia idzie tylko przez komórki wolne razem z sąsiadami
 * do CARVE_WIDTH komórek wzdłuż osi (`wide`), a `widenAir` oddaje potem tyle samo rund poszerzenia. Bez tego jeden rzut
 * przewiercał kanał szerokości komórki albo dwóch (otwory bransolety) i folia wchodziła w niego rurką.
 */
const CARVE_WIDTH: i32 = 1;

/** Komórka wolna razem z sąsiadami do CARVE_WIDTH komórek wzdłuż trzech osi; poza kratką liczy się jak wolna. */
fn wide(c: vec3<i32>) -> bool {
    if (!free(c)) { return false; }
    for (var axis = 0u; axis < 3u; axis++) {
        for (var k = 1; k <= CARVE_WIDTH; k++) {
            let o = axisVector(axis) * k;
            if (inGrid(c + o) && !free(c + o)) { return false; }
            if (inGrid(c - o) && !free(c - o)) { return false; }
        }
    }
    return true;
}

/** Sondy rzeźbienia (`seedProbes`, `carveProbes`): kostka, odległość od celu w h, promienie na sondę, zasięg promienia w komórkach, najmniejsza widoczność trójkąta celu na końcu promienia. Te same liczby w layout.ts. */
const PROBE_BLOCK: u32 = 4u;
const PROBE_NEAR: f32 = 2.0;
const PROBE_FAR: f32 = 6.0;
const PROBE_RAYS: u32 = 64u;
const PROBE_REACH: f32 = 32.0;
const PROBE_SEEN: f32 = 0.2;
