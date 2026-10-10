// Drzewo kostek komórek dualnych: `cellLevel` w komórce o najmniejszym rogu kostki ma bit l, gdy kostka
// 2^l × 2^l × 2^l jest scalona (liść albo część większego liścia). Te same liczby w layout.ts.
const ADAPT_LEVELS: u32 = 4u;
const ADAPT_FULL_VISIBILITY: f32 = 0.5;
const ADAPT_TOLERANCE_VISIBLE: f32 = 0.5;

/** Poziom liścia, do którego należy komórka dualna `c` (0 = sama komórka). */
fn leafLevel(c: vec3<u32>) -> u32 {
    for (var level = ADAPT_LEVELS; level > 0u; level--) {
        let base = (c >> vec3<u32>(level)) << vec3<u32>(level);
        if ((cellLevel[cellIndex(base)] & (1u << level)) != 0u) { return level; }
    }
    return 0u;
}

/** Komórka o najmniejszym rogu liścia: w niej siedzi jego wierzchołek. */
fn leafBase(c: vec3<u32>) -> vec3<u32> {
    let level = leafLevel(c);
    return (c >> vec3<u32>(level)) << vec3<u32>(level);
}

/** Najgrubszy poziom dopuszczony przez widoczność v; v < 0 to brak pomiaru (korek, puste kostki). */
fn visibilityLevel(v: f32) -> u32 {
    if (v < 0.0) { return ADAPT_LEVELS; }
    let level = floor((1.0 - v / ADAPT_FULL_VISIBILITY) * f32(ADAPT_LEVELS + 1u));
    return u32(clamp(level, 0.0, f32(ADAPT_LEVELS)));
}

/**
 * Tolerancja płaskości kostki w h przy widoczności v: widoczne trzyma kształt (najwyżej
 * ADAPT_TOLERANCE_VISIBLE), zakryte i bez pomiaru może być grube (`params.adaptTolerance`), pomiędzy liniowo.
 * Bez tego duża tolerancja ścinała widoczne krawędzie, bo płaskość wygrywa z widocznością.
 */
fn blockTolerance(v: f32) -> f32 {
    let t = clamp(v / ADAPT_FULL_VISIBILITY, 0.0, 1.0);
    return mix(params.adaptTolerance, min(params.adaptTolerance, ADAPT_TOLERANCE_VISIBLE), t);
}
