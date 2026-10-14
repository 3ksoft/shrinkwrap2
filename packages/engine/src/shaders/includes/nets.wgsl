/** Komórka dualna `c` przecina powierzchnię: jej 8 próbek nie ma jednego znaku. */
fn cellCrossed(c: vec3<u32>) -> bool {
    let first = solid(c);
    for (var k = 1u; k < 8u; k++) {
        if (solid(c + cornerOffset(k)) != first) { return true; }
    }
    return false;
}

/**
 * Przecięcia powierzchni d = s z 12 krawędziami komórki dualnej `c` (8 próbek): suma punktów i ich
 * liczba. Na krawędzi powietrze–błotko powietrze ma d > s, a błotko d ≤ s (inaczej zalałby je flood),
 * więc punkt d − s = 0 leży między próbkami.
 */
fn cellCrossings(c: vec3<u32>) -> vec4f {
    if (!cellCrossed(c)) { return vec4f(0.0); }
    const ea = array<u32, 12>(0u, 2u, 4u, 6u, 0u, 1u, 4u, 5u, 0u, 1u, 2u, 3u);
    const eb = array<u32, 12>(1u, 3u, 5u, 7u, 2u, 3u, 6u, 7u, 4u, 5u, 6u, 7u);
    var sum = vec3f(0.0);
    var n = 0.0;
    for (var e = 0u; e < 12u; e++) {
        let a = c + cornerOffset(ea[e]);
        let b = c + cornerOffset(eb[e]);
        if (solid(a) == solid(b)) { continue; }
        let ia = cellIndex(a);
        let ib = cellIndex(b);
        let da = bitcast<f32>(atomicLoad(&dist[ia])) - skin[ia];
        let db = bitcast<f32>(atomicLoad(&dist[ib])) - skin[ib];
        // Bez ścisłej zmiany znaku d − s na krawędzi przecięcie idzie w połowę: wypełnienie zakrytego daje ściany z
        // d = s = ∞ (poza pasem), rzeźbienie z rzutów zostawia błotko daleko od celu, z d > s po obu stronach, a
        // ściany z naprawy i wypełniania mają s = d, czyli 0 na próbce: z t = 0 wszystkie przecięcia przy niej
        // lądowałyby na niej, a kilka komórek dualnych dostawałoby wierzchołek w tym samym punkcie (zaciśnięta folia).
        let root = abs(da) < 1e30 && abs(db) < 1e30 && da * db < 0.0;
        sum += mix(cellCenter(a), cellCenter(b), select(0.5, clamp(da / (da - db), 0.0, 1.0), root));
        n += 1.0;
    }
    return vec4f(sum, n);
}

/** Normalna powierzchni w komórce: suma kierunków od błotka do powietrza na przeciętych krawędziach. */
fn cellNormal(c: vec3<u32>) -> vec3f {
    var normal = vec3f(0.0);
    for (var k = 0u; k < 8u; k++) {
        let corner = cornerOffset(k);
        // Każdy narożnik powietrza ciągnie normalną w swoją stronę, a błotka w przeciwną; dla jednego płata
        // to średni kierunek z błotka do powietrza.
        normal += (vec3f(corner) - 0.5) * select(-1.0, 1.0, !solid(c + corner));
    }
    return normal;
}

/**
 * Odchylenie wierzchołków Surface Nets komórek kostki (bok `size`, róg `base`) powiększonej o jedną
 * komórkę z każdej strony od płaszczyzny przez ich środek, z normalną z przecięć. Tyle najwyżej odstanie
 * powierzchnia scalonego liścia od drobnej. Margines obejmuje komórki, z którymi liść łączy się
 * trójkątami: bez niego liść płaskiej ściany przy ostrej krawędzi łączył się trójkątem z liściem drugiej
 * ściany na skos przez narożnik, przez drobny pasek wzdłuż krawędzi. 0 bez powierzchni, ∞ gdy normalne
 * się znoszą (dwa płaty).
 */
fn blockDeviation(base: vec3<u32>, size: u32) -> f32 {
    let lo = max(vec3<i32>(base) - vec3<i32>(1), vec3<i32>(0));
    let hi = min(vec3<i32>(base + vec3<u32>(size + 1u)), vec3<i32>(i32(params.res) - 1));
    var sum = vec3f(0.0);
    var normal = vec3f(0.0);
    var n = 0.0;
    for (var z = lo.z; z < hi.z; z++) {
        for (var y = lo.y; y < hi.y; y++) {
            for (var x = lo.x; x < hi.x; x++) {
                let c = vec3<u32>(vec3<i32>(x, y, z));
                let crossing = cellCrossings(c);
                if (crossing.w == 0.0) { continue; }
                sum += crossing.xyz / crossing.w;
                normal += cellNormal(c);
                n += 1.0;
            }
        }
    }
    if (n == 0.0) { return 0.0; }
    if (length(normal) < 0.5 * n) { return 1e30; }
    let mean = sum / n;
    let axis = normalize(normal);
    var deviation = 0.0;
    for (var z = lo.z; z < hi.z; z++) {
        for (var y = lo.y; y < hi.y; y++) {
            for (var x = lo.x; x < hi.x; x++) {
                let crossing = cellCrossings(vec3<u32>(vec3<i32>(x, y, z)));
                if (crossing.w == 0.0) { continue; }
                deviation = max(deviation, abs(dot(axis, crossing.xyz / crossing.w - mean)));
            }
        }
    }
    return deviation;
}
