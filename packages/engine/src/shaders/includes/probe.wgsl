// Sondy rzeźbienia: widoczność celu przy komórce stopu promienia.

/** Trójkąt celu najbliższy komórce `c` albo jej sąsiadowi (6) ma widoczność z rzutów co najmniej PROBE_SEEN. */
fn seenNear(c: vec3<i32>) -> bool {
    for (var n = 0u; n < 7u; n++) {
        var q = c;
        if (n > 0u) { q += axisVector((n - 1u) / 2u) * select(-1, 1, n % 2u == 0u); }
        if (!inGrid(q)) { continue; }
        let tri = atomicLoad(&nearTri[cellIndex(vec3<u32>(q))]);
        if (tri == NO_IDX) { continue; }
        return targetVisibility[tri] >= PROBE_SEEN;
    }
    return false;
}
