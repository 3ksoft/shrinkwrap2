// Kubełki celu: kostki o rozdzielczości co najmniej TARGET_BIN_MIN (żeby przy małym res gęsty cel nie
// pakował dziesiątek tysięcy trójkątów do jednego kubełka). Te same liczby w layout.ts.
const TARGET_BIN: u32 = 2u;
const TARGET_BIN_MIN: u32 = 64u;
const TARGET_REACH: f32 = 0.75;

fn targetBinRes() -> u32 {
    return max((params.res + TARGET_BIN - 1u) / TARGET_BIN, TARGET_BIN_MIN);
}

fn targetBinSize() -> f32 {
    return f32(params.res) * params.h / f32(targetBinRes());
}

fn targetBinReach() -> f32 {
    return min(TARGET_REACH * params.h, 0.75 * targetBinSize());
}

fn targetBinCoord(p: vec3f) -> vec3<i32> {
    return vec3<i32>(floor((p - params.origin) / targetBinSize()));
}

fn targetBinIndex(b: vec3<u32>) -> u32 {
    let n = targetBinRes();
    return (b.z * n + b.y) * n + b.x;
}

