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

