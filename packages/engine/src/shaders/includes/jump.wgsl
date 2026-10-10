/** Krok jump floodingu: najbliższa komórka-ziarno wśród własnej i 26 sąsiadów w odległości `step`. */
fn jumpNearest(gid: vec3<u32>, step: i32) -> u32 {
    let c = vec3<i32>(gid);
    var best = nearSrc[cellIndex(gid)];
    var bestD = 0xffffffffu;
    if (best != NO_IDX) {
        let o = vec3<i32>(cellCoord(best)) - c;
        bestD = u32(dot(o, o));
    }
    for (var dz = -1; dz <= 1; dz++) {
        for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
                let n = c + vec3<i32>(dx, dy, dz) * step;
                if (!inGrid(n)) { continue; }
                let candidate = nearSrc[cellIndex(vec3<u32>(n))];
                if (candidate == NO_IDX) { continue; }
                let o = vec3<i32>(cellCoord(candidate)) - c;
                let d = u32(dot(o, o));
                // Remis rozstrzyga mniejszy indeks, więc wynik nie zależy od kolejności sąsiadów.
                if (d < bestD || (d == bestD && candidate < best)) {
                    best = candidate;
                    bestD = d;
                }
            }
        }
    }
    return best;
}
