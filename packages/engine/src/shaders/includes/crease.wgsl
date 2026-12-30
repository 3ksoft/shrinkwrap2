// Flipy wzdłuż grani (`proposeCrease`). Rundy w layout.ts (CREASE_ROUNDS).
/** Najmniejszy spadek Σ l·θ czworokąta w h·rad, przy którym krawędź się flipuje. */
const CREASE_GAIN: f32 = 0.05;
/**
 * Cos zagięcia najostrzejszej krawędzi wypukłej, którą flip jeszcze zabiera (60°). Ostrzejsza jest już granią: na krawędzi
 * prostopadłościanu zagięcie folii waha się wokół 90°, a na części cieńszej od kratki (pręt, cienka płyta) dwa trójkąty
 * krawędzi leżą po dwóch stronach tej części. Flip wciągnąłby wtedy przekątną c–d w cel albo przeprowadził ją przez część.
 */
const CREASE_FOLD: f32 = 0.5;

/** Jednostkowa normalna trójkąta t; zero dla zdegenerowanego i za brzegiem (NO_IDX). */
fn triNormal(t: u32) -> vec3f {
    if (t == 0xffffffffu) { return vec3f(0.0); }
    let x = triVerts(t);
    let n = cross(verts[x.y].pos - verts[x.x].pos, verts[x.z].pos - verts[x.x].pos);
    if (dot(n, n) < 1e-30) { return vec3f(0.0); }
    return normalize(n);
}

/** Kąt między jednostkowymi normalnymi. */
fn bend(u: vec3f, v: vec3f) -> f32 {
    return acos(clamp(dot(u, v), -1.0, 1.0));
}
