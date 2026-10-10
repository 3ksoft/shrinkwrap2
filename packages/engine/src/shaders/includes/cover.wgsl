// Pokrycie folii: pole widocznego celu, które ma dany trójkąt folii za najbliższy, do pola tego trójkąta.
// Te same liczby w layout.ts.
const COVER_HIST_BINS: u32 = 32u;
/** Histogram na log₂ pokrycia w [−COVER_HIST_LOG2, COVER_HIST_LOG2]; pokrycie 0 trafia do pierwszego koszyka. */
const COVER_HIST_LOG2: f32 = 4.0;
/** Pole celu jako u32 w sumie na trójkąt folii: pole · 2^28 (cel mieści się w [-1, 1]³). */
const COVER_AREA_SCALE: f32 = 268435456.0;
/** Krok próbek celu w h: trójkąt celu dzieli się na n² trójkątów o boku najwyżej tyle (n ≤ COVER_MAX_DIV). */
const COVER_STEP: f32 = 0.25;
const COVER_MAX_DIV: u32 = 64u;

/** Która krawędź trójkąta (wierzchołki t w kolejności nawinięcia) łączy a i b: s dla t[s] → t[s+1]. */
fn edgeSlot(t: vec3u, a: u32, b: u32) -> u32 {
    if ((t.x == a && t.y == b) || (t.x == b && t.y == a)) { return 0u; }
    if ((t.y == a && t.z == b) || (t.y == b && t.z == a)) { return 1u; }
    return 2u;
}
