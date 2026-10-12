// Szablon z kratki zgrubnej (res / COARSE, ten sam początek, krok COARSE · h): powietrze rzeźbienia na niej
// (`coarseAir`, 1 = powietrze). Przed przebiegiem zgrubnym wypełniony jedynkami, więc wtedy wszystko jest dozwolone.

const COARSE: i32 = 4;
/**
 * Najdłuższy odcinek linii rzeźbienia przez komórki niedozwolone, który jeszcze liczy się jako otwór na wylot (komórki
 * kratki pełnej): otwór przez cienką ściankę albo płytę tak, szczelina przez bryłę nie (autobus: ujęcie izometryczne
 * wchodziło skosem w szparę drzwi i wychodziło pod spodem).
 */
const COARSE_THROUGH: u32 = 8u;
/**
 * Najdłuższy odcinek linii rzeźbienia przez komórki niedozwolone, który jeszcze liczy się jako otwór na wylot (komórki
 * kratki pełnej): otwór przez cienką ściankę albo płytę tak, przejście przez wnętrze bryły nie (pusty autobus: linia
 * rzutu z boku wchodziła szparą drzwi, szła przez wnętrze i wychodziła drzwiami po drugiej stronie).
 */
const COARSE_THROUGH: u32 = 8u;

/** Komórka kratki leży przy powietrzu zgrubnym: jej komórka zgrubna albo któraś z 26 sąsiednich jest powietrzem. */
fn allowed(c: vec3<i32>) -> bool {
    let r = i32(params.res) / COARSE;
    let base = c / COARSE;
    for (var k = 0; k < 27; k++) {
        let q = base + vec3<i32>(k % 3 - 1, (k / 3) % 3 - 1, k / 9 - 1);
        if (any(q < vec3<i32>(0)) || any(q >= vec3<i32>(r))) { continue; }
        if (coarseAir[u32((q.z * r + q.y) * r + q.x)] != 0u) { return true; }
    }
    return false;
}
