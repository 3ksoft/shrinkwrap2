// Klucz kandydata kolapsu (kolaps krótkich krawędzi i upraszczanie).
/**
 * Klucz kandydata: priorytet (krótsza krawędź wyżej) nad hashem środka krawędzi w dolnych COLLAPSE_HASH_BITS.
 * Nie zależy od numeracji wierzchołków (Surface Nets numerują je w kolejności atomowego licznika), więc ten
 * sam kształt daje te same kolapsy; równe klucze rozstrzyga dogrywka (`tieCollapse`). Dwa najniższe bity hasha
 * są zerowe: naprawa zapisuje w nich punkt kolapsu (`COLLAPSE_AT_*`).
 */
const COLLAPSE_AT_MID: u32 = 0u;
const COLLAPSE_AT_A: u32 = 1u;
const COLLAPSE_AT_B: u32 = 2u;
const COLLAPSE_HASH_BITS: u32 = 19u;

fn collapseKey(len: f32, limit: f32, m: vec3f) -> u32 {
    let priority = 1u + u32((1.0 - len / limit) * 8190.0);
    let x = bitcast<vec3u>(m);
    var h = x.x * 747796405u + 2891336453u;
    h = (h ^ (h >> 16u)) * 0x85ebca6bu + x.y;
    h = (h ^ (h >> 13u)) * 0xc2b2ae35u + x.z;
    h = h ^ (h >> 16u);
    return (priority << COLLAPSE_HASH_BITS) | (h & ((1u << COLLAPSE_HASH_BITS) - 4u));
}
