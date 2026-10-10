// Suma prefiksowa w jednej grupie roboczej SCAN_GROUP wątków: każdy wątek sumuje swój kawałek, potem
// wątek 0 skanuje sumy kawałków. Te same liczby w layout.ts.
const SCAN_GROUP: u32 = 256u;
var<workgroup> scanPartials: array<u32, 256>;
