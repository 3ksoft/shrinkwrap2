const VIS_RAYS: u32 = 128u;
const VIS_STEPS: u32 = 512u;
const VIS_VIEW_COUNT: u32 = 8u;
const VIS_VIEW_RAYS: u32 = 48u;

/**
 * Rzuty (glTF: przód +Z, tył −Z, lewy bok +X, prawy bok −X) i cztery ujęcia izometryczne z góry
 * po przekątnych; ta sama lista co `VIS_VIEWS` w layout.ts.
 */
fn visView(view: u32) -> vec3f {
    switch view {
        case 0u: { return vec3f(0.0, 0.0, 1.0); }
        case 1u: { return vec3f(0.0, 0.0, -1.0); }
        case 2u: { return vec3f(1.0, 0.0, 0.0); }
        case 3u: { return vec3f(-1.0, 0.0, 0.0); }
        case 4u: { return normalize(vec3f(1.0, 1.0, 1.0)); }
        case 5u: { return normalize(vec3f(-1.0, 1.0, 1.0)); }
        case 6u: { return normalize(vec3f(-1.0, 1.0, -1.0)); }
        default: { return normalize(vec3f(1.0, 1.0, -1.0)); }
    }
}

/** Promień `k` w stożku tolerancji wokół rzutu: spirala Fibonacciego równa w polu czaszy. */
fn viewDirection(view: u32, k: u32) -> vec3f {
    let d = visView(view);
    let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(d.y) < 0.9);
    let t = normalize(cross(up, d));
    let b = cross(d, t);
    let z = 1.0 - (f32(k) + 0.5) / f32(VIS_VIEW_RAYS) * (1.0 - cos(params.viewCone));
    let s = sqrt(max(1.0 - z * z, 0.0));
    let phi = f32(k) * 2.399963229728653;
    return t * (s * cos(phi)) + b * (s * sin(phi)) + d * z;
}

/** Kierunki na całej sferze (Fibonacci) dla otoczenia punktu: pod nawisem widać całą dolną półsferę. */
fn sphereDirection(k: u32) -> vec3f {
    let y = 1.0 - (2.0 * f32(k) + 1.0) / f32(VIS_RAYS);
    let r = sqrt(max(1.0 - y * y, 0.0));
    let phi = f32(k) * 2.399963229728653;
    return vec3f(r * cos(phi), y, r * sin(phi));
}

fn cellDistance(c: vec3<i32>) -> f32 {
    if (!inGrid(c)) { return reach(); }
    return min(bitcast<f32>(atomicLoad(&dist[cellIndex(vec3<u32>(c))])), reach());
}

/** Kierunek od najbliższej powierzchni celu w stronę komórki (gradient pola bez znaku). */
fn fieldGradient(c: vec3<i32>) -> vec3f {
    let ex = vec3<i32>(1, 0, 0);
    let ey = vec3<i32>(0, 1, 0);
    let ez = vec3<i32>(0, 0, 1);
    return vec3f(
        cellDistance(c + ex) - cellDistance(c - ex),
        cellDistance(c + ey) - cellDistance(c - ey),
        cellDistance(c + ez) - cellDistance(c - ez),
    );
}

/** Odległość od celu w x: trójliniowo z komórek, nasycona do zasięgu pasa. */
fn fieldDistance(x: vec3f) -> f32 {
    let u = (x - params.origin) / params.h - 0.5;
    let base = vec3<i32>(floor(u));
    let f = u - floor(u);
    var d = 0.0;
    for (var k = 0u; k < 8u; k++) {
        let o = vec3<u32>(k & 1u, (k >> 1u) & 1u, (k >> 2u) & 1u);
        let w = select(1.0 - f, f, o == vec3<u32>(1u));
        d += w.x * w.y * w.z * cellDistance(base + vec3<i32>(o));
    }
    return d;
}

/** Promień z punktu w przestrzeni, bez własnej powierzchni: trafia każdy cel bliżej niż 0.75 h. */
fn rayEscapesFrom(start: vec3f, dir: vec3f) -> bool {
    let h = params.h;
    var t = 0.0;
    for (var s = 0u; s < VIS_STEPS; s++) {
        let x = start + dir * t;
        let cell = vec3<i32>(round((x - params.origin) / h - 0.5));
        if (!inGrid(cell)) { return true; }
        let center = params.origin + (vec3f(cell) + 0.5) * h;
        let lower = cellDistance(cell) - distance(x, center);
        if (lower < 0.75 * h && fieldDistance(x) < 0.75 * h) { return false; }
        t += max(lower, 0.25 * h);
    }
    return false;
}

/** Promień ze środka komórki `start`; `p` i `n` to punkt celu pod nią i płaszczyzna styczna. */
/** Gradient trójliniowej odległości w x: wskazuje od najbliższej powierzchni w stronę x. */
fn fieldGradientAt(x: vec3f) -> vec3f {
    let e = 0.5 * params.h;
    return vec3f(
        fieldDistance(x + vec3f(e, 0.0, 0.0)) - fieldDistance(x - vec3f(e, 0.0, 0.0)),
        fieldDistance(x + vec3f(0.0, e, 0.0)) - fieldDistance(x - vec3f(0.0, e, 0.0)),
        fieldDistance(x + vec3f(0.0, 0.0, e)) - fieldDistance(x - vec3f(0.0, 0.0, e)),
    );
}

fn rayEscapes(start: vec3f, p: vec3f, dir: vec3f, n: vec3f) -> bool {
    let h = params.h;
    var t = 0.0;
    for (var s = 0u; s < VIS_STEPS; s++) {
        let x = start + dir * t;
        let cell = vec3<i32>(round((x - params.origin) / h - 0.5));
        if (!inGrid(cell)) { return true; }
        let center = params.origin + (vec3f(cell) + 0.5) * h;
        // Krok z dolnego ograniczenia odległości (pole jest 1-Lipschitz), więc promień nie przeskoczy
        // powierzchni. Jest luźne o do ~0.9 h, dlatego o trafieniu decyduje odległość trójliniowa,
        // zawyżona przy samej powierzchni o do ~0.4 h: przy kroku 0.25 h próbka przy przejściu przez
        // ściankę ma ją poniżej 0.75 h.
        let lower = cellDistance(cell) - distance(x, center);
        if (lower < 0.75 * h && fieldDistance(x) < 0.75 * h) {
            // Własna powierzchnia: nisko nad płaszczyzną styczną, a gradient w x wskazuje stronę n.
            // Po przejściu przez ściankę gradient się odwraca, więc wklęsłość, przeciwległa ścianka
            // i sąsiednia ściana zasłaniają. Gradient liczony w x, nie w najbliższej komórce, bo ta
            // przy skośnej powierzchni bywa już po drugiej stronie.
            let g = fieldGradientAt(x);
            let gl = length(g);
            let own = abs(dot(x - p, n)) <= 2.0 * h && gl >= 0.2 * h && dot(g, n) > 0.9 * gl;
            if (!own) { return false; }
        }
        t += max(lower, 0.25 * h);
    }
    return false;
}
