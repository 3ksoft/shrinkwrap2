/** Komórka dalej od celu niż skin: tylko przez takie idzie powietrze. */
fn free(c: vec3<i32>) -> bool {
    let i = cellIndex(vec3<u32>(c));
    return bitcast<f32>(atomicLoad(&dist[i])) > skin[i];
}

fn axisVector(axis: u32) -> vec3<i32> {
    return vec3<i32>(i32(axis == 0u), i32(axis == 1u), i32(axis == 2u));
}
