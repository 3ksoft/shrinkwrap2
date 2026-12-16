// Tolerancja kształtu folii zależna od widoczności celu: scalanie kostek (`collapseBlocks`), widoczność
// (`bakeVisibility`) i upraszczanie (`edgeCost`). Te same liczby w layout.ts.
const ADAPT_FULL_VISIBILITY: f32 = 0.5;
const ADAPT_TOLERANCE_VISIBLE: f32 = 0.5;
// Strefa głowy znormalizowanej postaci w [-1, 1]³: płynne przejście od szyi (FACE_Y_LO) do głowy (FACE_Y_HI).
const FACE_Y_LO: f32 = 0.62;
const FACE_Y_HI: f32 = 0.70;
const FACE_VIS_FLOOR: f32 = 0.75;
const FACE_TOL_SCALE: f32 = 0.2;

fn faceWeight(y: f32) -> f32 {
    return params.faceBias * smoothstep(FACE_Y_LO, FACE_Y_HI, y);
}

/** Widoczność z podbiciem strefy twarzy (`params.faceBias`): nie rusza zasłoniętych (v ≤ 0). */
fn faceVisibility(v: f32, y: f32) -> f32 {
    let w = faceWeight(y);
    return select(v, max(v, FACE_VIS_FLOOR * w), v > 0.0);
}

/**
 * Tolerancja w h przy widoczności v: widoczne trzyma kształt (najwyżej ADAPT_TOLERANCE_VISIBLE), zakryte i
 * bez pomiaru może być grube (`params.adaptTolerance`), pomiędzy liniowo. Bez tego duża tolerancja ścinała
 * widoczne krawędzie.
 */
fn visibleTolerance(v: f32) -> f32 {
    let t = clamp(v / ADAPT_FULL_VISIBILITY, 0.0, 1.0);
    return mix(params.adaptTolerance, min(params.adaptTolerance, ADAPT_TOLERANCE_VISIBLE), t);
}

/** Tolerancja w h z biasem na twarz: ciaśniejszy limit QEM i podbicie widoczności w zagłębieniach głowy. */
fn faceTolerance(v: f32, y: f32) -> f32 {
    let w = faceWeight(y);
    return visibleTolerance(faceVisibility(v, y)) * mix(1.0, FACE_TOL_SCALE, w);
}
