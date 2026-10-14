/**
 * Kierunki linii rzeźbienia na wylot (`carveView`; CARVE_LINES w layout.ts): najpierw 13 kierunków kratki (3 osie, 6
 * przekątnych ścian, 4 przekątne sześcianu; przy płaskich ścianach równoległych do osi tylko linia dokładnie równoległa
 * przechodzi tuż nad nimi), potem spirala Fibonacciego na półsferze z > 0. Linia na wylot jest symetryczna, więc półsfera
 * wystarcza.
 */
const CARVE_LATTICE: u32 = 13u;
const CARVE_LINES: u32 = 253u;

fn carveDirection(k: u32) -> vec3f {
    var d = vec3f(0.0);
    switch k {
        case 0u: { d = vec3f(1.0, 0.0, 0.0); }
        case 1u: { d = vec3f(0.0, 1.0, 0.0); }
        case 2u: { d = vec3f(0.0, 0.0, 1.0); }
        case 3u: { d = vec3f(1.0, 1.0, 0.0); }
        case 4u: { d = vec3f(1.0, -1.0, 0.0); }
        case 5u: { d = vec3f(1.0, 0.0, 1.0); }
        case 6u: { d = vec3f(1.0, 0.0, -1.0); }
        case 7u: { d = vec3f(0.0, 1.0, 1.0); }
        case 8u: { d = vec3f(0.0, 1.0, -1.0); }
        case 9u: { d = vec3f(1.0, 1.0, 1.0); }
        case 10u: { d = vec3f(-1.0, 1.0, 1.0); }
        case 11u: { d = vec3f(-1.0, 1.0, -1.0); }
        case 12u: { d = vec3f(1.0, 1.0, -1.0); }
        default: {
            let n = f32(CARVE_LINES - CARVE_LATTICE);
            let j = f32(k - CARVE_LATTICE) + 0.5;
            let z = 1.0 - j / n;
            let r = sqrt(max(0.0, 1.0 - z * z));
            let phi = 2.399963 * j;
            d = vec3f(r * cos(phi), r * sin(phi), z);
        }
    }
    return normalize(d);
}

/** Powietrze z płytkiego kopania (`carveShallow`); powietrze na wylot to 1, a `widenAir` pisze numery rund od 2. */
const AIR_SHALLOW: u32 = 0xffffu;
