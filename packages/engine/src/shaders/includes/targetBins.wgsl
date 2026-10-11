// Kubełki celu: kostki TARGET_BIN³ komórek z listami trójkątów celu, których prostopadłościan powiększony o
// TARGET_REACH · h przecina kostkę. Te same liczby w layout.ts.
const TARGET_BIN: u32 = 2u;
const TARGET_REACH: f32 = 0.75;

fn targetBinRes() -> u32 {
    return (params.res + TARGET_BIN - 1u) / TARGET_BIN;
}

fn targetBinCoord(p: vec3f) -> vec3<i32> {
    return vec3<i32>(floor((p - params.origin) / (params.h * f32(TARGET_BIN))));
}

fn targetBinIndex(b: vec3<u32>) -> u32 {
    let n = targetBinRes();
    return (b.z * n + b.y) * n + b.x;
}

