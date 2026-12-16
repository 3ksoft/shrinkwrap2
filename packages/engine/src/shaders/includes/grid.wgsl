const INF_BITS: u32 = 0x7f800000u;
const FEATURE_AREA_SCALE: f32 = 65536.0;
const NO_IDX: u32 = 0xffffffffu;
// Najmniejszy skin w ułamku h: przy skin ≥ h/2 z dwóch sąsiednich komórek po dwóch stronach
// powierzchni co najmniej jedna jest błotkiem, więc powietrze nie przecieka przez cienką ściankę.
const SKIN_FLOOR: f32 = 0.6;

fn skinMax() -> f32 {
    return max(params.skin, SKIN_FLOOR * params.h);
}

/** Komórka za płaszczyzną odcięcia: n · środek > offset (`cutNormal` = 0 wyłącza), granica na ścianach voxeli. */
fn cutCell(c: vec3<u32>) -> bool {
    let n = params.cutNormal;
    if (dot(n, n) == 0.0) { return false; }
    return dot(n, cellCenter(c)) > params.cutOffset;
}

/** Komórka za płaszczyzną z pokrywką (`cutLid`): dla floodu ściana, powietrze nie wchodzi od strony odciętej. */
fn lidCell(c: vec3<u32>) -> bool {
    return params.cutLid != 0u && cutCell(c);
}

/**
 * Ściana odcięcia wzdłuż n (n · x): ściana voxela między ostatnią komórką zachowaną a pierwszą odciętą, tam leży zaślepka. Środki
 * komórek wzdłuż n leżą co h od n · (origin + h/2) (normalna osiowa).
 */
fn cutWall() -> f32 {
    let first = dot(params.cutNormal, params.origin + vec3f(0.5 * params.h));
    return first + (floor((params.cutOffset - first) / params.h) + 0.5) * params.h;
}

/**
 * Odległość punktu od ściany odcięcia po stronie zachowanej (za ścianą ujemna); bez odcięcia 1e30. Płaszczyzna jest dla
 * dociągania i owijania drugą powierzchnią obok celu, którego część za przekrojem zostaje: punkt bliżej ściany niż celu
 * (`cutGap(p) < odległość od celu`) należy do zaślepki i leży na ścianie.
 */
fn cutGap(p: vec3f) -> f32 {
    let n = params.cutNormal;
    if (dot(n, n) == 0.0) { return 1e30; }
    return cutWall() - dot(n, p);
}

/** Punkt rzucony wzdłuż n na ścianę odcięcia. */
fn toCutWall(p: vec3f) -> vec3f {
    return p + params.cutNormal * cutGap(p);
}

/**
 * Punkt za ścianą odcięcia odbity na stronę zachowaną, inne bez zmian. Za ścianą leży tylko odbita połowa folii z lustrem
 * (`pullToCut` i `clampCut` zbierają resztę), a kontrole czytające cel i błotko sprawdzają ją w odbiciu, jak pierwszą.
 */
fn keepSide(p: vec3f) -> vec3f {
    let g = cutGap(p);
    return select(p, p + 2.0 * params.cutNormal * g, g < 0.0);
}

/** Kierunek wyliczony w `keepSide(p)` z powrotem w układzie punktu p. */
fn keepSideDir(v: vec3f, p: vec3f) -> vec3f {
    return select(v, v - 2.0 * params.cutNormal * dot(params.cutNormal, v), cutGap(p) < 0.0);
}

fn reach() -> f32 {
    return skinMax() + params.ramp + params.h;
}

fn cellCoord(i: u32) -> vec3<u32> {
    return vec3<u32>(i % params.res, (i / params.res) % params.res, i / (params.res * params.res));
}

fn cellIndex(c: vec3<u32>) -> u32 {
    return (c.z * params.res + c.y) * params.res + c.x;
}

fn cellCenter(c: vec3<u32>) -> vec3f {
    return params.origin + (vec3f(c) + 0.5) * params.h;
}

fn inGrid(c: vec3<i32>) -> bool {
    let r = i32(params.res);
    return all(c >= vec3<i32>(0)) && all(c < vec3<i32>(r));
}
