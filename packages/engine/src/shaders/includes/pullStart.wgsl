/**
 * Wierzchołek dalej od celu niż skin + PULL_WALL · h nie leży na powierzchni d = s, tylko na ścianie błotka
 * wyrzeźbionej z rzutów (zatyczka w poprzek otworu): dociąganie ściągnęłoby ją na ściany otworu.
 */
const PULL_WALL: f32 = 1.0;

/**
 * Wierzchołek przy ścianie z naprawy albo z wypełniania zakrytego: któraś z ośmiu komórek wokół ma skin
 * podniesiony ponad podłogę. Takich dociąganie nie rusza: w głąb rowka przebiłyby folię z drugiej strony.
 */
fn onWall(v: vec3f) -> bool {
    let r = i32(params.res);
    let base = vec3<i32>(floor((v - params.origin) / params.h - 0.5));
    let skinFloor = skinMax();
    for (var k = 0u; k < 8u; k++) {
        let cell = base + vec3<i32>(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u));
        if (any(cell < vec3<i32>(0)) || any(cell >= vec3<i32>(r))) { continue; }
        if (skin[u32((cell.z * r + cell.y) * r + cell.x)] > skinFloor * 1.0001) { return true; }
    }
    return false;
}

/**
 * Kierunek od celu do wierzchołka, gdy wskazuje na zewnątrz: punkt o h dalej w tym kierunku ma leżeć w
 * komórce powietrza. W cienkich elementach albo przy wewnętrznej skórze modelu najbliższy punkt celu bywa
 * z boku albo po drugiej stronie, a wtedy ten punkt trafia w błotko; wierzchołek nie ma kierunku (w = 0)
 * i zostaje. xyz: punkt celu, w: odległość od niego.
 */
fn outwardFrom(v: vec3f) -> vec4f {
    let near = nearestTargetPoint(v);
    let d = distance(v, near.xyz);
    if (near.w == 0.0 || d < 1e-9) { return vec4f(near.xyz, 0.0); }
    let probe = vec3<i32>(round((v + (v - near.xyz) / d * params.h - params.origin) / params.h - 0.5));
    if (!inGrid(probe) || air[cellIndex(vec3<u32>(probe))] == 0u) { return vec4f(near.xyz, 0.0); }
    return vec4f(near.xyz, d);
}
