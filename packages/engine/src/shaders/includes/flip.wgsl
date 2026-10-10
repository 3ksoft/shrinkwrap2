// Flipy krawędzi folii. Te same liczby w layout.ts.
/** Najmniejszy względny wzrost najgorszej jakości dwóch trójkątów, przy którym krawędź się flipuje. */
const FLIP_GAIN: f32 = 0.05;
/** Dwa trójkąty krawędzi muszą leżeć prawie w jednej płaszczyźnie (cos kąta między normalnymi). */
const FLIP_FLAT: f32 = 0.866;
/** Trójkąt o jakości poniżej tego progu jest zdegenerowany: jego normalna nic nie znaczy. */
const FLIP_DEGENERATE: f32 = 0.05;
/**
 * Największa odległość między przekątną a–b i c–d w h: o tyle flip przesuwa powierzchnię, więc nie przetnie
 * celu pod folią ani drugiej strony cienkiej ścianki. Dotyczy też trójkątów zdegenerowanych.
 */
const FLIP_SAG: f32 = 0.02;

/**
 * Wierzchołek trójkąta (wierzchołki t, w kolejności nawinięcia) poza krawędzią (a, b) i czy trójkąt idzie
 * a → b (1) czy b → a (0). Typ trójkąta nie ma nazwy w WGSL: schema scala strukturalnie równe typy.
 */
fn opposite(t: vec3u, a: u32, b: u32) -> vec2u {
    if (t.x == a && t.y == b) { return vec2u(t.z, 1u); }
    if (t.y == a && t.z == b) { return vec2u(t.x, 1u); }
    if (t.z == a && t.x == b) { return vec2u(t.y, 1u); }
    if (t.x != a && t.x != b) { return vec2u(t.x, 0u); }
    if (t.y != a && t.y != b) { return vec2u(t.y, 0u); }
    return vec2u(t.z, 0u);
}

/** Jakość trójkąta 4√3·pole / Σ l²: 1 dla równobocznego, 0 dla zdegenerowanego. */
fn flipQuality(a: vec3f, b: vec3f, c: vec3f) -> f32 {
    let sum = dot(b - a, b - a) + dot(c - b, c - b) + dot(a - c, a - c);
    if (sum <= 0.0) { return 0.0; }
    return 2.0 * sqrt(3.0) * length(cross(b - a, c - a)) / sum;
}
