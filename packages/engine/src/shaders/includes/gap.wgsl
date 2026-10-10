// Odległość od celu do folii, mierzona od strony celu. Te same liczby w layout.ts.
const GAP_HIST_BINS: u32 = 32u;
/** Zakres histogramu w h; ostatni koszyk zbiera resztę. */
const GAP_HIST_MAX: f32 = 8.0;
/** Pas splatu folii ponad zasięg pola celu, w h: punkty celu głębiej pod folią są nieosiągnięte. */
const GAP_EXTRA: f32 = 2.0;

fn foilBand() -> f32 {
    return reach() + GAP_EXTRA * params.h;
}

/** Komórki kratki, które pokrywa pas wokół trójkąta (a, b, c): najmniejszy i największy indeks. */
fn bandCells(a: vec3f, b: vec3f, c: vec3f, band: f32) -> array<vec3<i32>, 2> {
    let lo = (min(min(a, b), c) - vec3f(band) - params.origin) / params.h - 0.5;
    let hi = (max(max(a, b), c) + vec3f(band) - params.origin) / params.h - 0.5;
    let m = i32(params.res) - 1;
    return array<vec3<i32>, 2>(clamp(vec3<i32>(ceil(lo)), vec3<i32>(0), vec3<i32>(m)), clamp(vec3<i32>(floor(hi)), vec3<i32>(0), vec3<i32>(m)));
}

