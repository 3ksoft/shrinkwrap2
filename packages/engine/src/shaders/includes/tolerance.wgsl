// Tolerancja kształtu folii zależna od widoczności celu: scalanie kostek (`collapseBlocks`) i upraszczanie
// (`edgeCost`). Te same liczby w layout.ts.
const ADAPT_FULL_VISIBILITY: f32 = 0.5;
const ADAPT_TOLERANCE_VISIBLE: f32 = 0.5;

/**
 * Tolerancja w h przy widoczności v: widoczne trzyma kształt (najwyżej ADAPT_TOLERANCE_VISIBLE), zakryte i
 * bez pomiaru może być grube (`params.adaptTolerance`), pomiędzy liniowo. Bez tego duża tolerancja ścinała
 * widoczne krawędzie.
 */
fn visibleTolerance(v: f32) -> f32 {
    let t = clamp(v / ADAPT_FULL_VISIBILITY, 0.0, 1.0);
    return mix(params.adaptTolerance, min(params.adaptTolerance, ADAPT_TOLERANCE_VISIBLE), t);
}
