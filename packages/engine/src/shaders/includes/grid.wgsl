const INF_BITS: u32 = 0x7f800000u;

fn cellIndex(c: vec3<u32>) -> u32 {
    return (c.z * grid.res + c.y) * grid.res + c.x;
}

fn cellCenter(c: vec3<u32>) -> vec3f {
    return grid.origin + (vec3f(c) + 0.5) * grid.h;
}

fn inGrid(c: vec3<i32>) -> bool {
    let r = i32(grid.res);
    return all(c >= vec3<i32>(0)) && all(c < vec3<i32>(r));
}
