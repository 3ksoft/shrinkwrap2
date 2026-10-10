const SYM_THETAS: u32 = 32u;
const SYM_OFFSETS: u32 = 32u;

var<workgroup> bestScore: array<f32, 256>;
var<workgroup> bestIndex: array<u32, 256>;

/** Płaszczyzna kandydata `index` w oknie wokół (theta, offset): normalna (cos θ, 0, sin θ), n·x = offset. */
fn symCandidate(index: u32, theta: f32, offset: f32, thetaSpan: f32, offsetSpan: f32) -> vec2f {
    let it = index % SYM_THETAS;
    let io = index / SYM_THETAS;
    return vec2f(
        theta + ((f32(it) + 0.5) / f32(SYM_THETAS) - 0.5) * thetaSpan,
        offset + ((f32(io) + 0.5) / f32(SYM_OFFSETS) - 0.5) * offsetSpan,
    );
}
