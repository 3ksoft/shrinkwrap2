// Dogrywka kolapsu (`claimCollapse`, `ringCollapse`, `tieCollapse`): czy krawędź wygrała cały swój wachlarz.

/** Czy krawędź k wygrała dogrywkę na wszystkich trójkątach wachlarzy a i b (wtedy są tylko jej). */
fn wonTie(k: u32) -> bool {
    let e = edges[k];
    // Za ostatnią krawędzią zostają stare wpisy z wierzchołkami bez listy sąsiadów: pusty wachlarz nie wygrywa.
    if (adjacency[e.a].count == 0u || adjacency[e.b].count == 0u) { return false; }
    let ends = array<u32, 2>(e.a, e.b);
    for (var s = 0u; s < 2u; s++) {
        let adj = adjacency[ends[s]];
        for (var j = adj.start; j < adj.start + adj.count; j++) {
            let kk = vertEdges[j];
            if (atomicLoad(&tieClaim[edgeTris[2u * kk]]) != k + 1u || atomicLoad(&tieClaim[edgeTris[2u * kk + 1u]]) != k + 1u) { return false; }
        }
    }
    return true;
}
