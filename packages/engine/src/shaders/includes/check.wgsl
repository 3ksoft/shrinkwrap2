// Kontrola folii: kubełki trójkątów do testu samoprzecięć (listy we wspólnej tablicy `binTris` od
// `binStart`, liczności w `binCount`) i jakość trójkątów. Te same liczby w layout.ts.
/** Bok kubełka w komórkach kratki. */
const CHECK_BIN: u32 = 4u;
/** Igła: jakość trójkąta poniżej progu. */
const NEEDLE_QUALITY: f32 = 0.1;
/** Krótka krawędź: poniżej tej długości w h (trójkąt prawie punktowy w jednym narożniku). */
const SHORT_EDGE: f32 = 0.05;

fn binRes() -> u32 {
    return (params.res + CHECK_BIN - 1u) / CHECK_BIN;
}

fn binCoord(p: vec3f) -> vec3<u32> {
    let b = vec3<i32>(floor((p - params.origin) / (params.h * f32(CHECK_BIN))));
    return vec3<u32>(clamp(b, vec3<i32>(0), vec3<i32>(i32(binRes()) - 1)));
}

fn binIndex(b: vec3<u32>) -> u32 {
    let n = binRes();
    return (b.z * n + b.y) * n + b.x;
}

/** Jakość trójkąta 4√3·pole / Σ l²: 1 dla równobocznego, 0 dla zdegenerowanego. */
fn triangleQuality(a: vec3f, b: vec3f, c: vec3f) -> f32 {
    let sum = dot(b - a, b - a) + dot(c - b, c - b) + dot(a - c, a - c);
    if (sum <= 0.0) { return 0.0; }
    return 2.0 * sqrt(3.0) * length(cross(b - a, c - a)) / sum;
}

/**
 * Odcinek przecięcia trójkąta (odległości d od płaszczyzny drugiego, rzuty p na prostą przecięcia
 * płaszczyzn) z tą płaszczyzną, jako przedział rzutów. Zakłada, że trójkąt ją przecina.
 */
fn crossingInterval(d: vec3f, p: vec3f) -> vec2f {
    var lo = 3.0e38;
    var hi = -3.0e38;
    for (var i = 0u; i < 3u; i++) {
        let j = (i + 1u) % 3u;
        if (d[i] == 0.0) {
            lo = min(lo, p[i]);
            hi = max(hi, p[i]);
        }
        if (d[i] * d[j] < 0.0) {
            let x = p[i] + (p[j] - p[i]) * d[i] / (d[i] - d[j]);
            lo = min(lo, x);
            hi = max(hi, x);
        }
    }
    return vec2f(lo, hi);
}

/**
 * Czy trójkąty się przebijają (Möller 1997): oba przecinają płaszczyznę drugiego, a odcinki przecięcia
 * nachodzą na siebie. Współpłaszczyznowe, zdegenerowane i tylko stykające się: nie. Odległość poniżej
 * 1e-4 długości krawędzi liczy się jako 0: płaskie ściany folii mają wierzchołki z szumem f32, a dla
 * prawie równoległych płaszczyzn prosta przecięcia byłaby szumem.
 */
fn trianglesIntersect(a0: vec3f, a1: vec3f, a2: vec3f, b0: vec3f, b1: vec3f, b2: vec3f) -> bool {
    let nb = cross(b1 - b0, b2 - b0);
    let na = cross(a1 - a0, a2 - a0);
    let scale = max(max(length(a1 - a0), length(a2 - a0)), max(length(b1 - b0), length(b2 - b0)));
    let eps = 1e-4 * scale;
    if (length(na) <= eps * scale || length(nb) <= eps * scale) { return false; }
    let ub = normalize(nb);
    let ua = normalize(na);
    // Przebicie właściwe: każdy trójkąt ma wierzchołki po obu stronach płaszczyzny drugiego dalej niż eps.
    // Samo dotknięcie (wierzchołek albo krawędź na płaszczyźnie) przebiciem nie jest.
    var da = vec3f(dot(ub, a0 - b0), dot(ub, a1 - b0), dot(ub, a2 - b0));
    if (!any(da > vec3f(eps)) || !any(da < vec3f(-eps))) { return false; }
    var db = vec3f(dot(ua, b0 - a0), dot(ua, b1 - a0), dot(ua, b2 - a0));
    if (!any(db > vec3f(eps)) || !any(db < vec3f(-eps))) { return false; }
    da = select(da, vec3f(0.0), abs(da) < vec3f(eps));
    db = select(db, vec3f(0.0), abs(db) < vec3f(eps));
    let line = cross(ua, ub);
    let pa = vec3f(dot(line, a0), dot(line, a1), dot(line, a2));
    let pb = vec3f(dot(line, b0), dot(line, b1), dot(line, b2));
    let ia = crossingInterval(da, pa);
    let ib = crossingInterval(db, pb);
    return ia.x <= ib.y && ib.x <= ia.y;
}
