// Renderer celu. Program renderu linkuje sandblaster z tym samym scope'em co silnik,
// a bufory celu i `params` są adoptowane z silnika (ten sam GPUBuffer), więc
// renderer czyta dane bez kopii i bez znajomości siatki po stronie CPU. Wygląd
// modelu (kolory wierzchołków z PLY albo UV i tekstura z GLB) siedzi w osobnych
// zasobach renderera: fizyka ich nie czyta. Tekstura zmienia rozmiar z modelem.
//
// Drugi cel koloru (rgba32uint) niesie wybór pod kursorem: 1-based id wierzchołka,
// krawędzi albo ściany zależnie od trybu. Trzeci (rgba16float) niesie punkt świata
// trafienia, w = 1 na modelu. Połowa precyzji wystarcza do centrowania, a trzy cele
// mieszczą się wtedy w domyślnym limicie 32 B na próbkę. Klik czyta z obu po pikselu.
//
// Folia to drugi program: wierzchołki i trójkąty adoptowane z silnika, liczba wierzchołków
// do narysowania z `triDraw` (drawIndirect), bo CPU nie zna siatki. Rysuje się po celu,
// półprzezroczyście, i nie pisze do celów pick, więc klik trafia w cel. W trybie arkusza jest
// nieprzezroczysta i ma kolor rzutowany z rzutów generatora, a tam, gdzie rzuty nie patrzą, wygląd
// celu w najbliższym punkcie; cel zostaje bez zmian.
import { Sandblaster } from "@sandblaster/core";
import { LIMITS, SKIN_FLOOR, VIS_HIST_MAX } from "@shrinkwrap/engine";
import { $ } from "@shrinkwrap/schema";
import type { ShrinkwrapEngine } from "./engine";
import type { OrbitCamera } from "./camera";
import { PALETTE_WGSL } from "./palette";
import { DISABLED, SHEET_VIEWS, type SheetViewRecord } from "./sheet";

export type SelectMode = 1 | 2 | 3;
export type Vec3 = [number, number, number];
export interface PickResult {
  ids: Vec3;
  /** Punkt świata pod kursorem; null na tle. */
  hit: Vec3 | null;
}

/** Wygląd modelu. Obraz przychodzi zdekodowany: przeglądarka daje ImageBitmap, testy surowe RGBA. */
export interface Appearance {
  colors?: Uint32Array;
  uvs?: Float32Array;
  image?: ImageBitmap | { width: number; height: number; data: Uint8Array };
}

/** Źródło koloru w shaderze: `RenderCamera.colorSource`. */
const COLOR = { gray: 0, vertex: 1, texture: 2, visibility: 3, gap: 4 } as const;
/** `RenderCamera.foilSource`: folia półprzezroczysta, w kolorach arkusza, kryjąca, w kolorach pokrycia, w teksturze celu albo w niezgodności głębi rzutu. */
const FOIL = { glass: 0, sheet: 1, solid: 2, cover: 3, model: 4, depth: 5 } as const;
/** `RenderCamera.activeObject`: obiekt, którego dotyczy zaznaczenie. */
const OBJECT = { target: 0, foil: 1 } as const;

/**
 * Rzuty arkusza: mapa głębi celu z kamery każdego rzutu (`sheetSeen`, tablica `depth32float`) w siatce obrazu arkusza
 * (`sheetUv`, z perspektywą), najwyżej SHEET_SEEN_MAX px na dłuższym boku. Model leży w [-1, 1]³, więc głębokość
 * z = forward · punkt z ±SHEET_EXTENT mapuje się liniowo na [0, 1].
 */
const SHEET_SEEN_MAX = 2048;
const SHEET_EXTENT = 1.1;
/** Punkt jest zasłonięty, gdy leży za widoczną powierzchnią celu dalej niż SHEET_SEEN_TOLERANCE · h. */
const SHEET_SEEN_TOLERANCE = 2;
/**
 * Zwrócenie do kamery z nachylenia mapy (`seenFacing`): próbki o SHEET_FACING_STEP · h i dwa razy dalej w obie strony
 * na obu osiach obrazu; próbka za skokiem głębi (nachylenie ponad SHEET_FACING_JUMP) albo poza celem się nie liczy.
 */
const SHEET_FACING_STEP = 1;
const SHEET_FACING_JUMP = 6;
/** Rampa pokrycia rzutu po zwróceniu powierzchni do jego kamery (cos, `sheetCover`). */
export const SHEET_COVER_LO = 0.25;
export const SHEET_COVER_HI = 0.5;
/** Dopasowanie i test głębi obrazu (niżej, `SHEET_DEPTH_FIT`): sumy na rzut, wątki grupy, koszyki histogramu reszt, rundy,
 * próg przyjęcia próbki i tolerancja testu w rozrzutach, najmniejsza tolerancja w jednostkach modelu. */
const SHEET_DEPTH_SUMS = 6;
const SHEET_DEPTH_GROUP = 128;
const SHEET_DEPTH_BINS = 64;
const SHEET_DEPTH_BIN = 0.004;
const SHEET_DEPTH_ROUNDS = 3;
const SHEET_DEPTH_INLIER = 2.5;
const SHEET_DEPTH_TOLERANCE = 3;
const SHEET_DEPTH_FLOOR = 0.01;

/**
 * Cel w siatce obrazu rzutu `instanceIndex`: te same współrzędne co `sheetUv`, w przestrzeni przycięcia z w = (distance + z)
 * / distance przy perspektywie, więc rasteryzacja interpoluje je poprawnie, a głębokość zostaje liniowa w z.
 */
const SHEET_SEEN_VERTEX = /* wgsl */ `
let tri = unpack_target_tri(targetTris[vertexIndex / 3u]);
let k = vertexIndex % 3u;
let v = unpack_target_vertex(targetVerts[select(select(tri.c, tri.b, k == 1u), tri.a, k == 0u)]);
let world = vec3f(v.x, v.y, v.z);
let view = sheetViews[instanceIndex];
let z = dot(world, view.forward);
let w = select(1.0, (view.distance + z) / view.distance, view.distance > 0.0);
let pixel = vec2f(view.pixel.x + (dot(world, view.right) - view.plane.x) * view.scale / w, view.pixel.y - (world.y - view.plane.y) * view.scale / w);
let uv = pixel / vec2f(textureDimensions(sheetTexture));
out.position = select(vec4f(2.0, 2.0, 2.0, 1.0), vec4f((2.0 * uv.x - 1.0) * w, (1.0 - 2.0 * uv.y) * w, (z / ${2 * SHEET_EXTENT} + 0.5) * w, w), view.enabled != 0u);`;

/**
 * Najbliższy punkt celu. `nearTri` (splat w `buildFoil`) daje najbliższy trójkąt środka komórki w pasie przy celu; z
 * ośmiu komórek wokół punktu wygrywa trójkąt najbliższy samemu punktowi. w = 0: poza pasem (korek nad wypełnioną
 * wnęką) nie ma trójkąta.
 */
const TARGET_POINT = /* wgsl */ `
fn closestBary(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> vec3f {
    let ab = b - a;
    let ac = c - a;
    let ap = p - a;
    let d1 = dot(ab, ap);
    let d2 = dot(ac, ap);
    if (d1 <= 0.0 && d2 <= 0.0) { return vec3f(1.0, 0.0, 0.0); }
    let bp = p - b;
    let d3 = dot(ab, bp);
    let d4 = dot(ac, bp);
    if (d3 >= 0.0 && d4 <= d3) { return vec3f(0.0, 1.0, 0.0); }
    let vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) {
        let v = d1 / max(d1 - d3, 1e-20);
        return vec3f(1.0 - v, v, 0.0);
    }
    let cp = p - c;
    let d5 = dot(ab, cp);
    let d6 = dot(ac, cp);
    if (d6 >= 0.0 && d5 <= d6) { return vec3f(0.0, 0.0, 1.0); }
    let vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) {
        let w = d2 / max(d2 - d6, 1e-20);
        return vec3f(1.0 - w, 0.0, w);
    }
    let va = d3 * d6 - d5 * d4;
    if (va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0) {
        let w = (d4 - d3) / max((d4 - d3) + (d5 - d6), 1e-20);
        return vec3f(0.0, 1.0 - w, w);
    }
    let inv = 1.0 / max(va + vb + vc, 1e-20);
    return vec3f(1.0 - (vb + vc) * inv, vb * inv, vc * inv);
}

/** Najbliższy punkt celu (xyz, w = 1) z wierzchołkami i barycentrykami trójkąta; w = 0 bez trójkąta. */
fn targetHit(p: vec3f, ids: ptr<function, vec3u>, bary: ptr<function, vec3f>) -> vec4f {
    let r = i32(params.res);
    let base = vec3<i32>(floor((p - params.origin) / params.h - 0.5));
    var best = 1e30;
    var point = p;
    for (var k = 0u; k < 8u; k++) {
        let cell = base + vec3<i32>(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u));
        if (any(cell < vec3<i32>(0)) || any(cell >= vec3<i32>(r))) { continue; }
        let t = nearTri[u32((cell.z * r + cell.y) * r + cell.x)];
        if (t == 0xffffffffu) { continue; }
        let tri = unpack_target_tri(targetTris[t]);
        let va = unpack_target_vertex(targetVerts[tri.a]);
        let vb = unpack_target_vertex(targetVerts[tri.b]);
        let vc = unpack_target_vertex(targetVerts[tri.c]);
        let a = vec3f(va.x, va.y, va.z);
        let b = vec3f(vb.x, vb.y, vb.z);
        let c = vec3f(vc.x, vc.y, vc.z);
        let w = closestBary(p, a, b, c);
        let d = distance(p, w.x * a + w.y * b + w.z * c);
        if (d < best) {
            best = d;
            *ids = vec3u(tri.a, tri.b, tri.c);
            *bary = w;
            point = w.x * a + w.y * b + w.z * c;
        }
    }
    return vec4f(point, select(0.0, 1.0, best < 1e30));
}

fn targetPoint(p: vec3f) -> vec4f {
    var ids = vec3u(0u);
    var bary = vec3f(0.0);
    return targetHit(p, &ids, &bary);
}
`;

/** Tekstura celu w najbliższym punkcie celu (`targetHit`), w rzucie punktu na trójkąt; alfa 0 bez trójkąta. */
const TARGET_TEXEL = /* wgsl */ `
fn targetTexel(p: vec3f) -> vec4f {
    var ids = vec3u(0u);
    var bary = vec3f(0.0);
    if (targetHit(p, &ids, &bary).w == 0.0) { return vec4f(0.0); }
    let uv = bary.x * targetUvs[ids.x] + bary.y * targetUvs[ids.y] + bary.z * targetUvs[ids.z];
    return vec4f(textureSampleLevel(baseColor, baseSampler, uv, 0.0).rgb, 1.0);
}`;

/**
 * Piksel rzutu k w punkcie folii: kolor i krycie, 0 gdy rzut jest wyłączony albo punkt leży za powierzchnią celu, którą
 * widzi kamera rzutu (`sheetHidden`). Obraz jest zarejestrowany do celu, a folia leży skin nad nim, na palcach sklejonych
 * błotkiem grubiej: tam, gdzie folia wystaje poza sylwetkę celu, piksel bierze najbliższy punkt celu (`sheetSource`),
 * inaczej rzut wychodził za mały (dłoń z obrazu w środku szerszej rękawicy folii). Tło (alfa ~0) nie kryje. Pokrycie
 * rzutu to krycie razy rampa po zwróceniu widocznej powierzchni do kamery rzutu (`sheetFacing`).
 */
const SHEET_SAMPLE = /* wgsl */ `
/**
 * Punkt świata w rzucie k jako współrzędne obrazu arkusza w [0, 1]². Przy \`distance\` > 0 rzut perspektywiczny: skala
 * rośnie ku kamerze jak distance / (distance − z), z = −forward · punkt. Mapa \`sheetSeen\` leży w tych samych współrzędnych.
 */
fn sheetUv(k: u32, world: vec3f) -> vec2f {
    let view = sheetViews[k];
    let u = dot(world, view.right);
    var scale = view.scale;
    if (view.distance > 0.0) { scale *= view.distance / (view.distance + dot(world, view.forward)); }
    let pixel = vec2f(view.pixel.x + (u - view.plane.x) * scale, view.pixel.y - (world.y - view.plane.y) * scale);
    return pixel / vec2f(textureDimensions(sheetTexture));
}

/** Głębia obrazu (względna, większa bliżej) w punkcie obrazu, dwuliniowo (r32float nie ma filtrowania). */
fn imageDepth(uv: vec2f) -> f32 {
    let size = vec2i(textureDimensions(sheetImageDepth));
    let f = uv * vec2f(size) - 0.5;
    let i = vec2i(floor(f));
    let t = f - floor(f);
    let last = size - vec2i(1);
    let d00 = textureLoad(sheetImageDepth, clamp(i, vec2i(0), last), 0).r;
    let d10 = textureLoad(sheetImageDepth, clamp(i + vec2i(1, 0), vec2i(0), last), 0).r;
    let d01 = textureLoad(sheetImageDepth, clamp(i + vec2i(0, 1), vec2i(0), last), 0).r;
    let d11 = textureLoad(sheetImageDepth, clamp(i + vec2i(1, 1), vec2i(0), last), 0).r;
    return mix(mix(d00, d10, t.x), mix(d01, d11, t.x), t.y);
}

/**
 * Niezgodność głębi rzutu k w punkcie folii: odległość głębi punktu od głębi obrazu po dopasowaniu
 * (\`sheetFit.depthScale\`, \`depthOffset\`) przez tolerancję: SHEET_DEPTH_TOLERANCE rozrzutu dopasowania,
 * najmniej SHEET_DEPTH_FLOOR. 0 bez głębi obrazu albo bez dopasowania (rozrzut ≤ 0).
 */
fn sheetDepthMismatch(k: u32, world: vec3f, uv: vec2f) -> f32 {
    let view = sheetViews[k];
    let spread = sheetFit.depthSpread[k];
    if (view.depth == 0u || spread <= 0.0) { return 0.0; }
    let predicted = sheetFit.depthScale[k] * imageDepth(uv) + sheetFit.depthOffset[k];
    return abs(dot(world, view.forward) - predicted) / max(${SHEET_DEPTH_FLOOR}, ${SHEET_DEPTH_TOLERANCE} * spread);
}

/** Głębokość widocznej powierzchni celu (z = forward · punkt) w punkcie obrazu rzutu k; 1e9 poza celem i poza obrazem. */
fn seenDepth(k: u32, uv: vec2f) -> f32 {
    if (any(uv < vec2f(0.0)) || any(uv >= vec2f(1.0))) { return 1e9; }
    let size = vec2i(textureDimensions(sheetSeen).xy);
    let d = textureLoad(sheetSeen, min(vec2i(uv * vec2f(size)), size - vec2i(1)), i32(k), 0);
    return select((d - 0.5) * ${2 * SHEET_EXTENT}, 1e9, d >= 1.0);
}

/** Punkt leży za widoczną powierzchnią celu w swoim pikselu dalej niż SHEET_SEEN_TOLERANCE · h. */
fn sheetHidden(k: u32, p: vec3f) -> bool {
    return dot(p, sheetViews[k].forward) > seenDepth(k, sheetUv(k, p)) + ${SHEET_SEEN_TOLERANCE} * params.h;
}

/**
 * Zwrócenie widocznej powierzchni celu do kamery rzutu k (cos) w pikselu punktu p, z nachylenia mapy \`sheetSeen\` w skali
 * folii: na osi obrazu (prawo, góra) najmniejsze kwadraty przyrostu głębokości z próbek o ±SHEET_FACING_STEP · h i dwa
 * razy dalej. Wgłębienia i fałdy mniejsze od komórki znikają, więc folia, która je przykrywa, bierze obraz; normalna
 * najbliższego punktu celu leżała w nich na ścianie albo pod nawisem (fałda powieki z teksturą Trellisa czarną) i
 * gasiła rzut. Próbka za skokiem głębi (inna powierzchnia przed albo za) albo poza celem się nie liczy; bez celu w
 * pikselu 0.
 */
fn seenFacing(k: u32, p: vec3f) -> f32 {
    let view = sheetViews[k];
    let center = seenDepth(k, sheetUv(k, p));
    if (center > 1e8) { return 0.0; }
    let step = ${SHEET_FACING_STEP} * params.h;
    var slope = vec2f(0.0);
    for (var axis = 0u; axis < 2u; axis++) {
        let dir = select(vec3f(0.0, 1.0, 0.0), view.right, axis == 0u);
        var num = 0.0;
        var den = 0.0;
        for (var j = 0u; j < 4u; j++) {
            let o = step * select(-1.0, 1.0, j % 2u == 0u) * f32(1u + j / 2u);
            let d = seenDepth(k, sheetUv(k, p + o * dir)) - center;
            if (abs(d) > ${SHEET_FACING_JUMP} * abs(o)) { continue; }
            num += o * d;
            den += o * o;
        }
        if (den == 0.0) { return 0.0; }
        slope[axis] = num / den;
    }
    return inverseSqrt(1.0 + dot(slope, slope));
}

/** Piksel rzutu k w punkcie świata: kolor i maska wycinka (alfa ≥ 0.6 kryje, poniżej 0.5 nie). */
fn sheetTexel(k: u32, point: vec3f) -> vec4f {
    let sample = textureSampleLevel(sheetTexture, sheetSampler, sheetUv(k, point), 0.0);
    return vec4f(sample.rgb, smoothstep(0.5, 0.6, sample.a));
}

/**
 * Punkt, którego piksel bierze punkt folii: sam punkt folii, a gdy jego piksel wypada poza wycinek (folia wystaje poza
 * sylwetkę celu), najbliższy punkt celu. Wszędzie najbliższy punkt celu brał w zagłębieniach (oczodoły, boki nosa)
 * piksel z grzbietu obok i rozmywał rysy; rzut wzdłuż osi trafia w ten sam piksel co widoczny punkt celu pod folią.
 */
fn sheetSource(k: u32, world: vec3f) -> vec3f {
    if (sheetTexel(k, world).a >= 0.5) { return world; }
    let at = targetPoint(world);
    return select(world, at.xyz, at.w > 0.0);
}

fn sheetSample(k: u32, world: vec3f, depthTest: bool) -> vec4f {
    if (sheetViews[k].enabled == 0u) { return vec4f(0.0); }
    let source = sheetSource(k, world);
    if (sheetHidden(k, world) || sheetHidden(k, source)) { return vec4f(0.0); }
    let texel = sheetTexel(k, source);
    var cover = texel.a;
    // Obraz mówi o innej głębokości niż folia (pasmo włosów przed czołem, którego model nie ma): rzut nie kryje.
    if (depthTest) { cover *= 1.0 - smoothstep(1.0, 1.5, sheetDepthMismatch(k, source, sheetUv(k, source))); }
    return vec4f(texel.rgb, cover);
}

/**
 * Zwrócenie do kamery rzutu k w punkcie folii: z mapy widocznej powierzchni (\`seenFacing\`) w pikselu punktu, którego
 * piksel bierze folia (\`sheetSource\`). Normalna folii jest pochylona na jej załamaniach (rondo beretu, brwi, palce),
 * choć cel pod nią patrzy w kamerę, i stała na płaskich trójkątach po upraszczaniu (granica rzutu schodkami).
 */
fn sheetFacing(k: u32, world: vec3f) -> f32 {
    return seenFacing(k, sheetSource(k, world));
}

fn sheetCover(k: u32, world: vec3f) -> f32 {
    return smoothstep(${SHEET_COVER_LO}, ${SHEET_COVER_HI}, sheetFacing(k, world));
}`;

/**
 * Dopasowanie kolorów tekstury celu do rzutów. Tekstura z Trellisa to albedo bez oświetlenia i ma
 * inną barwę niż obraz, więc na granicy rzutu widać szew. W punktach folii, które rzut pokrywa
 * (środki trójkątów, pokrycie > 0.5), zbieramy kolor rzutu i tekstury celu: liczność, sumy i sumy
 * kwadratów na kanał w stałym przecinku (`SHEET_FIT_ONE`). Finalizacja daje przekształcenie
 * średnia/odchylenie na kanał (Reinhard): tekstura celu → barwy rzutu, ze skalą w [0.25, 4]
 * i tożsamością przy mniej niż SHEET_FIT_MIN próbkach, po czym zeruje sumy.
 */
const SHEET_FIT_SUMS = 13;
const SHEET_FIT_ONE = 8192;
const SHEET_FIT_MIN = 64;

const SHEET_FIT_SAMPLE = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.triCount)) { return; }
let t = tris[gid.x];
let a = verts[t.a].pos;
let b = verts[t.b].pos;
let c = verts[t.c].pos;
let p = (a + b + c) / 3.0;
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    let sheet = sheetSample(k, p, true);
    if (sheet.a * sheetCover(k, p) < 0.5) { continue; }
    let texel = targetTexel(p);
    if (texel.a == 0.0) { continue; }
    atomicAdd(&sheetFitSums[0], 1u);
    for (var ch = 0u; ch < 3u; ch++) {
        atomicAdd(&sheetFitSums[1u + ch], u32(round(texel[ch] * ${SHEET_FIT_ONE}.0)));
        atomicAdd(&sheetFitSums[4u + ch], u32(round(texel[ch] * texel[ch] * ${SHEET_FIT_ONE}.0)));
        atomicAdd(&sheetFitSums[7u + ch], u32(round(sheet[ch] * ${SHEET_FIT_ONE}.0)));
        atomicAdd(&sheetFitSums[10u + ch], u32(round(sheet[ch] * sheet[ch] * ${SHEET_FIT_ONE}.0)));
    }
}`;

const SHEET_FIT_FINALIZE = /* wgsl */ `
let n = f32(atomicLoad(&sheetFitSums[0]));
var scale = vec3f(1.0);
var offset = vec3f(0.0);
if (n >= ${SHEET_FIT_MIN}.0) {
    let norm = 1.0 / (n * ${SHEET_FIT_ONE}.0);
    var mt = vec3f(0.0);
    var st = vec3f(0.0);
    var ms = vec3f(0.0);
    var ss = vec3f(0.0);
    for (var ch = 0u; ch < 3u; ch++) {
        mt[ch] = f32(atomicLoad(&sheetFitSums[1u + ch])) * norm;
        st[ch] = sqrt(max(f32(atomicLoad(&sheetFitSums[4u + ch])) * norm - mt[ch] * mt[ch], 0.0));
        ms[ch] = f32(atomicLoad(&sheetFitSums[7u + ch])) * norm;
        ss[ch] = sqrt(max(f32(atomicLoad(&sheetFitSums[10u + ch])) * norm - ms[ch] * ms[ch], 0.0));
    }
    scale = clamp(ss / max(st, vec3f(1e-3)), vec3f(0.25), vec3f(4.0));
    offset = ms - scale * mt;
}
sheetFit.scale = scale;
sheetFit.offset = offset;
for (var i = 0u; i < ${SHEET_FIT_SUMS}u; i++) { atomicStore(&sheetFitSums[i], 0u); }`;

/**
 * Dopasowanie głębi obrazu do folii, osobno na rzut: głębia folii d (wzdłuż osi rzutu) ≈ a · v + b, v to głębia
 * obrazu z Depth Anything (względna, afiniczna). Próbki jak w dopasowaniu barw: środki trójkątów, które rzut
 * pokrywa (`depthPoint`). Najmniejsze kwadraty z sum n, Σv, Σv², Σd, Σvd, Σd² w f32: jedna grupa SHEET_DEPTH_GROUP
 * wątków, każdy sumuje swoje trójkąty, potem drzewo w pamięci grupy i prosta w wątku 0. Sumy atomowe w stałym
 * przecinku obciążały prostą: głębia obrazu jest gładka, więc błędy zaokrągleń v² i vd się nie znoszą (sfera przy
 * res 128: nachylenie o 2 % za płaskie). Pierwsze dopasowanie bierze wszystkie próbki, potem SHEET_DEPTH_ROUNDS
 * rund: histogram |reszt| (SHEET_DEPTH_BINS koszyków po SHEET_DEPTH_BIN, atomowo) daje odporny rozrzut
 * 1.4826 · mediana, a dopasowanie bierze tylko próbki w SHEET_DEPTH_INLIER takiego rozrzutu (najmniej
 * SHEET_DEPTH_FLOOR). Próg z odchylenia zwykłych reszt zbiegał za wolno: łata obrazu z głębią bliżej, ok. 18 % pola,
 * zawyżała rozrzut i zostawała w dopasowaniu. Po ostatniej rundzie rozrzut to odchylenie reszt przyjętych próbek;
 * ≤ 0 znaczy brak dopasowania (bez głębi albo mniej niż SHEET_FIT_MIN próbek) i test w `sheetSample` się nie włącza.
 */
const SHEET_DEPTH_POINT = /* wgsl */ `
/** Próbka dopasowania głębi rzutu k w środku trójkąta i: (v, d, 1); z = 0 bez głębi albo poza rzutem. */
fn depthPoint(k: u32, i: u32) -> vec3f {
    let view = sheetViews[k];
    if (view.depth == 0u) { return vec3f(0.0); }
    let t = tris[i];
    let a = verts[t.a].pos;
    let b = verts[t.b].pos;
    let c = verts[t.c].pos;
    let p = (a + b + c) / 3.0;
    if (sheetSample(k, p, false).a * sheetCover(k, p) < 0.5) { return vec3f(0.0); }
    let source = sheetSource(k, p);
    return vec3f(imageDepth(sheetUv(k, source)), dot(source, view.forward), 1.0);
}

fn depthResidual(k: u32, point: vec3f) -> f32 {
    return abs(point.y - sheetFit.depthScale[k] * point.x - sheetFit.depthOffset[k]);
}`;

const SHEET_DEPTH_SHARED = /* wgsl */ `
var<workgroup> depthPartials: array<array<f32, ${SHEET_VIEWS * SHEET_DEPTH_SUMS}>, ${SHEET_DEPTH_GROUP}>;`;

const SHEET_DEPTH_RESET = /* wgsl */ `
sheetFit.depthSpread = vec3f(-1.0);`;

const SHEET_DEPTH_FIT = /* wgsl */ `
var sums: array<f32, ${SHEET_VIEWS * SHEET_DEPTH_SUMS}>;
let count = atomicLoad(&counts.triCount);
for (var i = lix; i < count; i += ${SHEET_DEPTH_GROUP}u) {
    for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
        let point = depthPoint(k, i);
        if (point.z == 0.0) { continue; }
        let spread = sheetFit.depthSpread[k];
        if (spread > 0.0 && depthResidual(k, point) > max(${SHEET_DEPTH_FLOOR}, ${SHEET_DEPTH_INLIER} * spread)) { continue; }
        let s = k * ${SHEET_DEPTH_SUMS}u;
        sums[s] += 1.0;
        sums[s + 1u] += point.x;
        sums[s + 2u] += point.x * point.x;
        sums[s + 3u] += point.y;
        sums[s + 4u] += point.x * point.y;
        sums[s + 5u] += point.y * point.y;
    }
}
depthPartials[lix] = sums;
workgroupBarrier();
for (var stride = ${SHEET_DEPTH_GROUP / 2}u; stride > 0u; stride /= 2u) {
    if (lix < stride) {
        for (var j = 0u; j < ${SHEET_VIEWS * SHEET_DEPTH_SUMS}u; j++) { depthPartials[lix][j] += depthPartials[lix + stride][j]; }
    }
    workgroupBarrier();
}
if (lix != 0u) { return; }
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    let s = k * ${SHEET_DEPTH_SUMS}u;
    let n = depthPartials[0][s];
    var scale = 0.0;
    var offset = 0.0;
    var spread = -1.0;
    if (n >= ${SHEET_FIT_MIN}.0) {
        let mv = depthPartials[0][s + 1u] / n;
        let vv = depthPartials[0][s + 2u] / n - mv * mv;
        let md = depthPartials[0][s + 3u] / n;
        let vd = depthPartials[0][s + 4u] / n - mv * md;
        let dd = depthPartials[0][s + 5u] / n - md * md;
        if (vv > 1e-6) {
            scale = vd / vv;
            offset = md - scale * mv;
            spread = sqrt(max(dd - scale * vd, 1e-8));
        }
    }
    sheetFit.depthScale[k] = scale;
    sheetFit.depthOffset[k] = offset;
    sheetFit.depthSpread[k] = spread;
}`;

const SHEET_DEPTH_HISTOGRAM = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.triCount)) { return; }
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    if (sheetFit.depthSpread[k] <= 0.0) { continue; }
    let point = depthPoint(k, gid.x);
    if (point.z == 0.0) { continue; }
    let bin = min(u32(depthResidual(k, point) / ${SHEET_DEPTH_BIN}), ${SHEET_DEPTH_BINS - 1}u);
    atomicAdd(&sheetFitSums[${SHEET_FIT_SUMS}u + k * ${SHEET_DEPTH_BINS}u + bin], 1u);
}`;

const SHEET_DEPTH_MEDIAN = /* wgsl */ `
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    let h = ${SHEET_FIT_SUMS}u + k * ${SHEET_DEPTH_BINS}u;
    var total = 0u;
    for (var i = 0u; i < ${SHEET_DEPTH_BINS}u; i++) { total += atomicLoad(&sheetFitSums[h + i]); }
    if (total > 0u) {
        var below = 0u;
        var median = ${SHEET_DEPTH_BINS - 1}u;
        for (var i = 0u; i < ${SHEET_DEPTH_BINS}u; i++) {
            below += atomicLoad(&sheetFitSums[h + i]);
            if (2u * below >= total) { median = i; break; }
        }
        sheetFit.depthSpread[k] = 1.4826 * (f32(median) + 0.5) * ${SHEET_DEPTH_BIN};
    }
    for (var i = 0u; i < ${SHEET_DEPTH_BINS}u; i++) { atomicStore(&sheetFitSums[h + i], 0u); }
}`;

/**
 * Kolor folii z rzutów: każdy rzut daje piksel z wagą cos² kąta między normalną a osią rzutu, razy
 * krycie. Tam, gdzie żaden rzut nie pokrywa folii (boki i tył przy samym froncie), kolor przechodzi
 * w teksturę celu w najbliższym punkcie, przekształconą do barw rzutów (`sheetFit`); model bez
 * tekstury daje szarość. Tryb `model` bierze samą teksturę celu w najbliższym punkcie.
 */
const SHEET_COLOR = /* wgsl */ `
if (camera.foilSource == ${FOIL.sheet}u) {
    var sum = vec3f(0.0);
    var weight = 0.0;
    var cover = 0.0;
    for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
        let sheet = sheetSample(k, world, true);
        let c = sheetFacing(k, world);
        let w = c * c * sheet.a;
        sum += w * sheet.rgb;
        weight += w;
        cover = max(cover, smoothstep(${SHEET_COVER_LO}, ${SHEET_COVER_HI}, c) * sheet.a);
    }
    let texel = targetTexel(world);
    let fitted = clamp(sheetFit.offset + sheetFit.scale * texel.rgb, vec3f(0.0), vec3f(1.0));
    let surface = select(vec3f(0.72, 0.74, 0.78), fitted, camera.appearance == ${COLOR.texture}u && texel.a > 0.0);
    base = mix(surface, sum / max(weight, 1e-6), select(0.0, cover, weight > 0.0));
    alpha = 1.0;
}
if (camera.foilSource == ${FOIL.model}u) {
    // Sama tekstura celu w najbliższym punkcie, bez arkusza i bez dopasowania barw.
    let texel = targetTexel(world);
    base = select(vec3f(0.72, 0.74, 0.78), texel.rgb, camera.appearance == ${COLOR.texture}u && texel.a > 0.0);
    alpha = 1.0;
}
if (camera.foilSource == ${FOIL.depth}u) {
    // Niezgodność głębi rzutu w heat: niebieski zgodne, czerwony od dwóch tolerancji (rzut wyłączony od 1.5); szary bez rzutu.
    var mismatch = -1.0;
    for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
        if (sheetSample(k, world, false).a * sheetCover(k, world) < 0.5) { continue; }
        let source = sheetSource(k, world);
        mismatch = max(mismatch, sheetDepthMismatch(k, source, sheetUv(k, source)));
    }
    base = select(vec3f(0.55, 0.58, 0.62), heat(mismatch / 2.0), mismatch >= 0.0);
    alpha = 1.0;
}`;

const PICK_FORMAT: GPUTextureFormat = "rgba32uint";
const HIT_FORMAT: GPUTextureFormat = "rgba16float";

/**
 * Podświetlenie zaznaczenia aktywnego obiektu z `params.selectedVertices` (1-based id wierzchołków):
 * trzy id to ściana, dwa krawędź, jedno wierzchołek. `fw` to fwidth barycentryków.
 */
const HIGHLIGHT = /* wgsl */ `
fn highlight(shaded: vec3f, ids: vec3u, bary: vec3f, fw: vec3f) -> vec3f {
    let px = bary / fw;
    let sel = params.selectedVertices;
    let picked = vec3<bool>(any(sel == vec3u(ids.x)), any(sel == vec3u(ids.y)), any(sel == vec3u(ids.z)));
    let count = u32(sel.x != 0u) + u32(sel.y != 0u) + u32(sel.z != 0u);
    let accent = vec3f(1.0, 0.55, 0.1);
    var result = shaded;
    if (count == 3u && all(picked)) {
        result = mix(result, accent, 0.6);
    }
    if (count == 2u) {
        for (var c = 0u; c < 3u; c++) {
            let a = (c + 1u) % 3u;
            let b = (c + 2u) % 3u;
            if (picked[a] && picked[b] && px[c] < 2.0) { result = accent; }
        }
    }
    if (count == 1u) {
        for (var c = 0u; c < 3u; c++) {
            if (picked[c] && (1.0 - bary[c]) / fw[c] < 5.0) { result = accent; }
        }
    }
    return result;
}`;

/** Id pod kursorem w trybie zaznaczania: najbliższy wierzchołek, krawędź naprzeciw najmniejszego barycentryka albo ściana. */
const PICK_IDS = /* wgsl */ `
fn pickIds(ids: vec3u, bary: vec3f) -> vec4u {
    if (camera.mode == 1u) {
        var c = 0u;
        if (bary.y > bary[c]) { c = 1u; }
        if (bary.z > bary[c]) { c = 2u; }
        return vec4u(ids[c], 0u, 0u, 0u);
    }
    if (camera.mode == 2u) {
        var m = 0u;
        if (bary.y < bary[m]) { m = 1u; }
        if (bary.z < bary[m]) { m = 2u; }
        return vec4u(ids[(m + 1u) % 3u], ids[(m + 2u) % 3u], 0u, 0u);
    }
    return vec4u(ids, 0u);
}`;

/** Odległość od krawędzi trójkąta w pikselach i siatka krawędzi, która wygasa, gdy trójkąt ma na ekranie mniej niż kilka pikseli. */
const WIRE = /* wgsl */ `
let fw = max(fwidth(bary), vec3f(1e-6));
let px = bary / fw;
let wire = (1.0 - smoothstep(0.0, 1.2, min(px.x, min(px.y, px.z)))) * smoothstep(4.0, 12.0, 1.0 / max(fw.x, max(fw.y, fw.z)));`;

const VERTEX = /* wgsl */ `
let t = vertexIndex / 3u;
let k = vertexIndex % 3u;
let tri = unpack_target_tri(targetTris[t]);
let ids = vec3u(tri.a, tri.b, tri.c);
let v = unpack_target_vertex(targetVerts[ids[k]]);
let world = vec3f(v.x, v.y, v.z);
let viewProj = mat4x4f(camera.viewProj[0], camera.viewProj[1], camera.viewProj[2], camera.viewProj[3]);
out.position = viewProj * vec4f(world, 1.0);
out.bary = vec3f(f32(k == 0u), f32(k == 1u), f32(k == 2u));
out.world = world;
out.ids = ids + vec3u(1u);
out.color = select(vec3f(0.72, 0.74, 0.78), unpack4x8unorm(targetColors[ids[k]]).rgb, camera.colorSource == ${COLOR.vertex}u);
out.uv = select(vec2f(0.0), targetUvs[ids[k]], camera.colorSource == ${COLOR.texture}u);
// Widoczność z zewnątrz w heat (zakryte niebiesko, widoczne czerwono), poniżej progu przygaszona.
if (camera.colorSource == ${COLOR.visibility}u) {
    out.color = visibilityColor(targetVisibility[t], params.visibilityThreshold, ${VIS_HIST_MAX});
}
// Odległość od celu do folii ponad skin (z podłogą jak w silniku), nieosiągnięte fioletowe.
if (camera.colorSource == ${COLOR.gap}u) {
    out.color = gapColor(targetGap[t], max(params.skin, ${SKIN_FLOOR} * params.h), params.h);
}`;

/** Cel do przebiegu pick: tylko pozycja, barycentryki, punkt świata i id. */
const TARGET_PICK_VERTEX = /* wgsl */ `
let k = vertexIndex % 3u;
let tri = unpack_target_tri(targetTris[vertexIndex / 3u]);
let ids = vec3u(tri.a, tri.b, tri.c);
let v = unpack_target_vertex(targetVerts[ids[k]]);
let world = vec3f(v.x, v.y, v.z);
let viewProj = mat4x4f(camera.viewProj[0], camera.viewProj[1], camera.viewProj[2], camera.viewProj[3]);
out.position = viewProj * vec4f(world, 1.0);
out.bary = vec3f(f32(k == 0u), f32(k == 1u), f32(k == 2u));
out.world = world;
out.ids = ids + vec3u(1u);`;

const FOIL_VERTEX = /* wgsl */ `
let k = vertexIndex % 3u;
let tri = tris[vertexIndex / 3u];
let world = verts[select(select(tri.c, tri.b, k == 1u), tri.a, k == 0u)].pos;
let viewProj = mat4x4f(camera.viewProj[0], camera.viewProj[1], camera.viewProj[2], camera.viewProj[3]);
out.position = viewProj * vec4f(world, 1.0);
out.bary = vec3f(f32(k == 0u), f32(k == 1u), f32(k == 2u));
out.world = world;
out.ids = vec3u(tri.a, tri.b, tri.c) + vec3u(1u);`;

const FOIL_FRAGMENT = /* wgsl */ `
let normal = normalize(cross(dpdx(world), dpdy(world)));
let toEye = normalize(camera.eye - world);
${WIRE}
var base = vec3f(0.35, 0.72, 0.95);
var alpha = 0.3 + 0.45 * wire;
if (camera.foilSource == ${FOIL.solid}u) {
    base = vec3f(0.55, 0.62, 0.7);
    alpha = 1.0;
}
${SHEET_COLOR}
var shaded = base * (0.45 + 0.55 * abs(dot(normal, toEye)));
shaded = mix(shaded, vec3f(0.85, 0.95, 1.0), wire * select(1.0, 0.2, camera.foilSource != ${FOIL.glass}u));
if (camera.activeObject == ${OBJECT.foil}u) {
    let lit = highlight(shaded, ids, bary, fw);
    // Zaznaczenie na półprzezroczystej folii jest kryjące, żeby nie zginęło na tle celu.
    if (any(lit != shaded)) { alpha = 1.0; }
    shaded = lit;
}
out.color = vec4f(shaded, alpha);`;

const FRAGMENT = /* wgsl */ `
let normal = normalize(cross(dpdx(world), dpdy(world)));
let toEye = normalize(camera.eye - world);
${WIRE}
// textureSample musi stać w jednolitym przepływie sterowania, więc próbkujemy zawsze.
let texel = textureSample(baseColor, baseSampler, uv).rgb;
let base = select(color, texel, camera.colorSource == ${COLOR.texture}u);
var shaded = base * (0.35 + 0.65 * abs(dot(normal, toEye)));
shaded = mix(shaded, vec3f(0.16, 0.17, 0.2), 0.55 * wire);
if (camera.activeObject == ${OBJECT.target}u) { shaded = highlight(shaded, ids, bary, fw); }
out.color = vec4f(shaded, 1.0);`;

/**
 * Folia w trybie kontroli: trójkąty przecinające inne (`foilCheck` bit 1) czerwone, igły (bit 2)
 * pomarańczowe, odwrócone (bit 4) fioletowe, reszta szara. W trybie pokrycia ten sam program barwi
 * trójkąt pokryciem (`foilCover`, bity f32). Zaznaczenie jak w innych trybach.
 */
const FOIL_CHECK_VERTEX = /* wgsl */ `
${FOIL_VERTEX}
out.flags = vec2u(foilCheck[vertexIndex / 3u], foilCover[vertexIndex / 3u]);`;

const FOIL_CHECK_FRAGMENT = /* wgsl */ `
let normal = normalize(cross(dpdx(world), dpdy(world)));
let toEye = normalize(camera.eye - world);
${WIRE}
let base = select(checkColor(flags.x), coverColor(bitcast<f32>(flags.y)), camera.foilSource == ${FOIL.cover}u);
var shaded = base * (0.45 + 0.55 * abs(dot(normal, toEye)));
shaded = mix(shaded, vec3f(0.16, 0.17, 0.2), 0.45 * wire);
if (camera.activeObject == ${OBJECT.foil}u) { shaded = highlight(shaded, ids, bary, fw); }
out.color = vec4f(shaded, 1.0);`;

const PICK_FRAGMENT = /* wgsl */ `
out.pick = pickIds(ids, bary);
out.hit = vec4f(world, 1.0);`;

/** Obiekty sceny: cel i folia. Zaznacza się tylko aktywny. */
export type ObjectName = "target" | "foil";
/** Wyświetlanie celu: wygląd modelu, szarość, widoczność z rzutów, odległość do folii (heat) albo ukryty. */
export const TARGET_DISPLAYS = ["appearance", "gray", "visibility", "gap", "hidden"] as const;
export type TargetDisplay = (typeof TARGET_DISPLAYS)[number];
/** Wyświetlanie folii: półprzezroczysta z siatką, kryjąca, w kolorach rzutów arkusza, tekstura celu w najbliższym punkcie (bez arkusza), kontrola (samoprzecięcia, igły), pokrycie (pole celu pod trójkątem / jego pole) albo ukryta. */
export const FOIL_DISPLAYS = ["glass", "solid", "sheet", "depth", "model", "check", "cover", "hidden"] as const;
export type FoilDisplay = (typeof FOIL_DISPLAYS)[number];

/** Stan widoku, który renderer czyta w każdej klatce. */
export interface View {
  active: ObjectName;
  mode: SelectMode;
  target: TargetDisplay;
  foil: FoilDisplay;
}

export class Renderer {
  readonly view: View = { active: "target", mode: 1, target: "appearance", foil: "glass" };
  /** Mapę widocznego celu i dopasowania rzutów trzeba przeliczyć po zmianie celu, folii albo arkusza. */
  private sheetDirty = false;
  private sheetLoaded = false;
  private depth: GPUTexture | null = null;
  private pickTexture: GPUTexture | null = null;
  private hitTexture: GPUTexture | null = null;
  private pickBuffer: GPUBuffer | null = null;
  private pickRequest: { x: number; y: number; resolve: (result: PickResult) => void } | null = null;
  private pickBusy = false;
  private colorSource: number = COLOR.gray;

  private constructor(
    private readonly device: GPUDevice,
    private readonly context: GPUCanvasContext | null,
    private readonly engine: Sandblaster<typeof $.t>,
    private readonly program: ReturnType<Sandblaster<typeof $.t>["render"]>,
    private readonly foil: { program: ReturnType<Sandblaster<typeof $.t>["render"]>; check: ReturnType<Sandblaster<typeof $.t>["render"]>; draw: GPUBuffer },
    private readonly picking: Record<ObjectName, ReturnType<Sandblaster<typeof $.t>["render"]>>,
    private readonly sheet: {
      depthProgram: ReturnType<Sandblaster<typeof $.t>["render"]>;
      fitSample: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      fitFinalize: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      depthReset: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      depthFit: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      depthHistogram: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      depthMedian: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      imageDepth: ReturnType<Sandblaster<typeof $.t>["texture"]>;
      triDispatch: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      fit: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      views: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      texture: ReturnType<Sandblaster<typeof $.t>["texture"]>;
      depth: ReturnType<Sandblaster<typeof $.t>["texture"]>;
    },
    private readonly camera: ReturnType<Sandblaster<typeof $.t>["buffer"]>,
    private readonly surface: {
      colors: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      uvs: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      texture: ReturnType<Sandblaster<typeof $.t>["texture"]>;
    },
  ) {}

  /** Bez canvasu renderer rysuje tylko przez `render()` do podanej tekstury (testy). */
  static async create(
    sw: Pick<ShrinkwrapEngine, "device" | "resources">,
    canvas: HTMLCanvasElement | null,
    canvasFormat?: GPUTextureFormat,
  ): Promise<Renderer> {
    const { device, resources } = sw;
    const context = canvas?.getContext("webgpu") ?? null;
    if (canvas && !context) throw new Error("no WebGPU context on the canvas");

    const engine = Sandblaster.create($);
    const targetVerts = engine.buffer(engine.type("TargetVertex"), {
      label: "targetVerts",
      count: resources.targetVerts.compiledInfo.count,
      representation: "packed",
      buffer: resources.targetVerts.gpu,
    });
    const targetTris = engine.buffer(engine.type("TargetTri"), {
      label: "targetTris",
      count: resources.targetTris.compiledInfo.count,
      representation: "packed",
      buffer: resources.targetTris.gpu,
    });
    const params = engine.buffer(engine.type("Params"), { label: "params", buffer: resources.params.gpu });
    const verts = engine.buffer(engine.type("Vertex"), {
      label: "verts",
      count: resources.verts.compiledInfo.count,
      buffer: resources.verts.gpu,
    });
    const tris = engine.buffer(engine.type("Tri"), {
      label: "tris",
      count: resources.tris.compiledInfo.count,
      buffer: resources.tris.gpu,
    });
    // Najbliższy trójkąt celu w komórce: w silniku atomowy, renderer tylko go czyta.
    const nearTri = engine.buffer(engine.type("u32"), {
      label: "nearTri",
      count: resources.nearTri.compiledInfo.count,
      buffer: resources.nearTri.gpu,
    });
    const camera = engine.buffer(engine.type("RenderCamera"), { label: "camera" });
    const targetColors = engine.buffer(engine.type("u32"), { label: "targetColors", count: LIMITS.MAX_TARGET_VERTS });
    const targetVisibility = engine.buffer(engine.type("f32"), {
      label: "targetVisibility",
      count: resources.targetVisibility.compiledInfo.count,
      buffer: resources.targetVisibility.gpu,
    });
    const targetGap = engine.buffer(engine.type("f32"), {
      label: "targetGap",
      count: resources.targetGap.compiledInfo.count,
      buffer: resources.targetGap.gpu,
    });
    const targetUvs = engine.buffer(engine.type("vec2f"), { label: "targetUvs", count: LIMITS.MAX_TARGET_VERTS });
    const baseColor = engine.texture({
      label: "baseColor",
      size: [1, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const baseSampler = engine.sampler({
      label: "baseSampler",
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
    });

    const sheetViews = engine.buffer(engine.type("SheetView"), { label: "sheetViews", count: SHEET_VIEWS });
    const sheetTexture = engine.texture({
      label: "sheetTexture",
      size: [1, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const sheetSampler = engine.sampler({ label: "sheetSampler", magFilter: "linear", minFilter: "linear" });
    // Głębia obrazu arkusza (`assets/depth.ts`): r32float, czytana najbliższym pikselem; 1×1 bez głębi.
    const sheetImageDepth = engine.texture({
      label: "sheetImageDepth",
      size: [1, 1],
      format: "r32float",
      usage: GPUTextureUsage.COPY_DST,
    });
    // Rozmiar z obrazem arkusza (`setSheet`).
    const sheetSeen = engine.texture({
      label: "sheetSeen",
      size: [1, 1, SHEET_VIEWS],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const sheetDepth = engine.render({
      label: "sheetSeen",
      resources: {
        targetVerts: { resource: targetVerts, buffer: { type: "read-only-storage" } },
        targetTris: { resource: targetTris, buffer: { type: "read-only-storage" } },
        sheetViews: { resource: sheetViews, buffer: { type: "read-only-storage" } },
        sheetTexture,
      },
      vertex: {
        params: engine.type({ vertexIndex: "vertex_index", instanceIndex: "instance_index" }),
        returns: engine.type({ position: "builtin_position" }),
        code: SHEET_SEEN_VERTEX,
      },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" },
    });

    // Tekstura celu pod folią i rzuty arkusza: wspólne dla folii i dopasowania kolorów.
    const surface = {
      params: { resource: params, buffer: { type: "uniform" } },
      nearTri: { resource: nearTri, buffer: { type: "read-only-storage" } },
      targetVerts: { resource: targetVerts, buffer: { type: "read-only-storage" } },
      targetTris: { resource: targetTris, buffer: { type: "read-only-storage" } },
      targetUvs: { resource: targetUvs, buffer: { type: "read-only-storage" } },
      baseColor,
      baseSampler,
    } as const;
    const sheetFit = engine.buffer(engine.type("SheetFit"), { label: "sheetFit", readback: true });
    const sheet = {
      sheetViews: { resource: sheetViews, buffer: { type: "read-only-storage" } },
      sheetTexture,
      sheetSampler,
      sheetSeen: { resource: sheetSeen, texture: { sampleType: "depth", viewDimension: "2d-array" }, view: { dimension: "2d-array" } },
      sheetImageDepth: { resource: sheetImageDepth, texture: { sampleType: "unfilterable-float" } },
      sheetFit: { resource: sheetFit, buffer: { type: "uniform" } },
    } as const;
    // Sumy dopasowania barw, za nimi histogramy reszt głębi na rzut.
    const sheetFitSums = engine.buffer(engine.type("au32"), { label: "sheetFitSums", count: SHEET_FIT_SUMS + SHEET_VIEWS * SHEET_DEPTH_BINS });
    const counts = engine.buffer(engine.type("Counts"), { label: "counts", buffer: resources.counts.gpu });
    const triDispatch = engine.buffer(engine.type("DispatchArgs"), { label: "triDispatch", buffer: resources.triDispatch.gpu });
    const fitSample = engine.compute({
      label: "sheetFitSample",
      includes: [TARGET_POINT, TARGET_TEXEL, SHEET_SAMPLE],
      resources: {
        counts,
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        ...surface,
        ...sheet,
        // Uniform zamiast storage: program ma już 8 buforów storage (domyślny limit).
        sheetViews: { resource: sheetViews, buffer: { type: "uniform" } },
        sheetFitSums,
      },
      compute: { entryPoint: "sheetFitSample", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SHEET_FIT_SAMPLE },
    });
    const fitFinalize = engine.compute({
      label: "sheetFitFinalize",
      resources: { sheetFitSums, sheetFit },
      compute: { entryPoint: "sheetFitFinalize", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 1, code: SHEET_FIT_FINALIZE },
    });
    const depthReset = engine.compute({
      label: "sheetDepthReset",
      resources: { sheetFit },
      compute: { entryPoint: "sheetDepthReset", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 1, code: SHEET_DEPTH_RESET },
    });
    // Jedna grupa: próg próbki czyta `sheetFit`, a wątek 0 zapisuje go po redukcji, więc storage do zapisu zamiast uniformu.
    const depthFit = engine.compute({
      label: "sheetDepthFit",
      includes: [TARGET_POINT, SHEET_SAMPLE, SHEET_DEPTH_POINT, SHEET_DEPTH_SHARED],
      resources: {
        counts,
        params: surface.params,
        nearTri: surface.nearTri,
        targetVerts: surface.targetVerts,
        targetTris: surface.targetTris,
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        ...sheet,
        sheetFit,
      },
      compute: { entryPoint: "sheetDepthFit", params: engine.type({ lix: "local_invocation_index" }), workgroupSize: SHEET_DEPTH_GROUP, code: SHEET_DEPTH_FIT },
    });
    const depthHistogram = engine.compute({
      label: "sheetDepthHistogram",
      includes: [TARGET_POINT, SHEET_SAMPLE, SHEET_DEPTH_POINT],
      resources: {
        counts,
        params: surface.params,
        nearTri: surface.nearTri,
        targetVerts: surface.targetVerts,
        targetTris: surface.targetTris,
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        ...sheet,
        sheetFitSums,
      },
      compute: { entryPoint: "sheetDepthHistogram", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SHEET_DEPTH_HISTOGRAM },
    });
    const depthMedian = engine.compute({
      label: "sheetDepthMedian",
      resources: { sheetFitSums, sheetFit },
      compute: { entryPoint: "sheetDepthMedian", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 1, code: SHEET_DEPTH_MEDIAN },
    });

    const varyings = engine.type({
      position: "builtin_position",
      bary: "location0_vec3f",
      world: "location1_vec3f",
      ids: "flat2_vec3u",
      color: "location3_vec3f",
      uv: "location4_vec2f",
    });
    const program = engine.render({
      label: "target",
      includes: [PALETTE_WGSL, HIGHLIGHT],
      resources: {
        targetVerts: { resource: targetVerts, buffer: { type: "read-only-storage" } },
        targetTris: { resource: targetTris, buffer: { type: "read-only-storage" } },
        params: { resource: params, buffer: { type: "uniform" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
        targetColors: { resource: targetColors, buffer: { type: "read-only-storage" } },
        targetUvs: { resource: targetUvs, buffer: { type: "read-only-storage" } },
        targetVisibility: { resource: targetVisibility, buffer: { type: "read-only-storage" } },
        targetGap: { resource: targetGap, buffer: { type: "read-only-storage" } },
        baseColor,
        baseSampler,
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: varyings, code: VERTEX },
      fragment: {
        params: varyings,
        returns: engine.type({ color: "location0_vec4f" }),
        code: FRAGMENT,
        targets: [{}],
      },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });

    // Przebieg pick rysuje tylko aktywny obiekt: id pod kursorem i punkt świata.
    const pickVaryings = engine.type({
      position: "builtin_position",
      bary: "location0_vec3f",
      world: "location1_vec3f",
      ids: "flat2_vec3u",
    });
    const pickTargets = {
      params: pickVaryings,
      returns: engine.type({ pick: "location0_vec4u", hit: "location1_vec4f" }),
      code: PICK_FRAGMENT,
      targets: [{ format: PICK_FORMAT }, { format: HIT_FORMAT }],
    };
    const targetPick = engine.render({
      label: "targetPick",
      includes: [PICK_IDS],
      resources: {
        targetVerts: { resource: targetVerts, buffer: { type: "read-only-storage" } },
        targetTris: { resource: targetTris, buffer: { type: "read-only-storage" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: pickVaryings, code: TARGET_PICK_VERTEX },
      fragment: pickTargets,
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });
    const foilPick = engine.render({
      label: "foilPick",
      includes: [PICK_IDS],
      resources: {
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: pickVaryings, code: FOIL_VERTEX },
      fragment: pickTargets,
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });

    const blend: GPUBlendState = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };
    const foil = engine.render({
      label: "foil",
      includes: [PALETTE_WGSL, TARGET_POINT, TARGET_TEXEL, SHEET_SAMPLE, HIGHLIGHT],
      resources: {
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
        ...surface,
        ...sheet,
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: pickVaryings, code: FOIL_VERTEX },
      fragment: {
        params: pickVaryings,
        returns: engine.type({ color: "location0_vec4f" }),
        code: FOIL_FRAGMENT,
        targets: [{ blend }],
      },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });

    const foilCheck = engine.buffer(engine.type("u32"), {
      label: "foilCheck",
      count: resources.foilCheck.compiledInfo.count,
      buffer: resources.foilCheck.gpu,
    });
    const foilCover = engine.buffer(engine.type("u32"), {
      label: "foilCover",
      count: resources.foilCover.compiledInfo.count,
      buffer: resources.foilCover.gpu,
    });
    const checkVaryings = engine.type({
      position: "builtin_position",
      bary: "location0_vec3f",
      world: "location1_vec3f",
      ids: "flat2_vec3u",
      flags: "flat3_vec2u",
    });
    const foilCheckProgram = engine.render({
      label: "foilCheck",
      includes: [PALETTE_WGSL, HIGHLIGHT],
      resources: {
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
        params: { resource: params, buffer: { type: "uniform" } },
        foilCheck: { resource: foilCheck, buffer: { type: "read-only-storage" } },
        foilCover: { resource: foilCover, buffer: { type: "read-only-storage" } },
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: checkVaryings, code: FOIL_CHECK_VERTEX },
      fragment: {
        params: checkVaryings,
        returns: engine.type({ color: "location0_vec4f" }),
        code: FOIL_CHECK_FRAGMENT,
        targets: [{}],
      },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });

    const report = await engine.compile({ device, ...(canvasFormat ? { canvasFormat } : {}) });
    if (report.status !== "ok") {
      const failure = report.programs.find((entry) => entry.status === "failed");
      const errors = failure && "errors" in failure ? (failure.errors ?? []).map((e) => `${e.lineNum}:${e.linePos} ${e.message}`) : [];
      throw new Error(`renderer failed to compile:\n${errors.join("\n")}`);
    }
    context?.configure({ device, format: engine.canvasFormat, alphaMode: "opaque" });
    const renderer = new Renderer(device, context, engine, program, { program: foil, check: foilCheckProgram, draw: resources.triDraw.gpu }, { target: targetPick, foil: foilPick }, { depthProgram: sheetDepth, fitSample, fitFinalize, depthReset, depthFit, depthHistogram, depthMedian, imageDepth: sheetImageDepth, triDispatch, fit: sheetFit, views: sheetViews, texture: sheetTexture, depth: sheetSeen }, camera, { colors: targetColors, uvs: targetUvs, texture: baseColor });
    renderer.writeSheetViews(Array.from({ length: SHEET_VIEWS }, () => DISABLED));
    return renderer;
  }

  private writeSheetViews(records: SheetViewRecord[]): void {
    const { views } = this.sheet;
    const stride = views.compiledInfo.physicalStride;
    const staging = new DataView(new ArrayBuffer(stride * SHEET_VIEWS));
    records.forEach((record, k) => views.encodeInto(record, staging, k * stride));
    this.device.queue.writeBuffer(views.gpu, 0, staging.buffer);
  }

  /** Folia się zmieniła: mapy głębokości rzutów arkusza trzeba przeliczyć. */
  foilChanged(): void {
    if (this.sheetLoaded) this.sheetDirty = true;
  }

  /** Arkusz rzutów z dopasowaniem do bieżącego celu (`registerSheet`); null usuwa arkusz. */
  setSheet(
    sheet: {
      image: ImageBitmap | { width: number; height: number; data: Uint8Array };
      views: SheetViewRecord[];
      /** Głębia względna obrazu w [0, 1] (większa bliżej), w siatce obrazu; widoki z `depth` = 1 ją porównują. */
      depth?: { width: number; height: number; data: Float32Array };
    } | null,
  ): void {
    if (!sheet) {
      this.writeSheetViews(Array.from({ length: SHEET_VIEWS }, () => DISABLED));
      this.sheetLoaded = false;
      return;
    }
    const { texture } = this.sheet;
    const { image } = sheet;
    if (texture.gpu.width !== image.width || texture.gpu.height !== image.height) {
      texture.resize([image.width, image.height]);
      const fit = Math.min(1, SHEET_SEEN_MAX / Math.max(image.width, image.height));
      this.sheet.depth.resize([Math.max(1, Math.round(image.width * fit)), Math.max(1, Math.round(image.height * fit)), SHEET_VIEWS]);
      this.engine.rebindResources();
    }
    if ("data" in image) {
      this.device.queue.writeTexture({ texture: texture.gpu }, image.data, { bytesPerRow: 4 * image.width }, [image.width, image.height]);
    } else {
      this.device.queue.copyExternalImageToTexture({ source: image }, { texture: texture.gpu }, [image.width, image.height]);
    }
    const depth = sheet.depth ?? { width: 1, height: 1, data: new Float32Array(1) };
    const imageDepth = this.sheet.imageDepth;
    if (imageDepth.gpu.width !== depth.width || imageDepth.gpu.height !== depth.height) {
      imageDepth.resize([depth.width, depth.height]);
      this.engine.rebindResources();
    }
    this.device.queue.writeTexture({ texture: imageDepth.gpu }, depth.data, { bytesPerRow: 4 * depth.width }, [depth.width, depth.height]);
    this.writeSheetViews(sheet.depth ? sheet.views : sheet.views.map((view) => ({ ...view, depth: 0 })));
    this.sheetLoaded = true;
    this.sheetDirty = true;
  }

  /** Przekształcenie tekstury celu do barw rzutów z ostatniego przeliczenia (pomiar w testach). */
  async readSheetFit(): Promise<{ scale: Vec3; offset: Vec3 }> {
    return (await this.sheet.fit.readback({ dropIfBusy: false })) as { scale: Vec3; offset: Vec3 };
  }

  /** Arkusz jest wgrany dla bieżącego celu. */
  get hasSheet(): boolean {
    return this.sheetLoaded;
  }

  /** Tekstura, gdy model ma UV i obraz; inaczej kolory wierzchołków; inaczej szarość. */
  setAppearance({ colors, uvs, image }: Appearance): void {
    if (uvs && image) {
      this.device.queue.writeBuffer(this.surface.uvs.gpu, 0, uvs);
      const { texture } = this.surface;
      if (texture.gpu.width !== image.width || texture.gpu.height !== image.height) {
        texture.resize([image.width, image.height]);
        this.engine.rebindResources();
      }
      if ("data" in image) {
        this.device.queue.writeTexture({ texture: texture.gpu }, image.data, { bytesPerRow: 4 * image.width }, [image.width, image.height]);
      } else {
        this.device.queue.copyExternalImageToTexture({ source: image }, { texture: texture.gpu }, [image.width, image.height]);
      }
      this.colorSource = COLOR.texture;
    } else if (colors) {
      this.device.queue.writeBuffer(this.surface.colors.gpu, 0, colors);
      this.colorSource = COLOR.vertex;
    } else {
      this.colorSource = COLOR.gray;
    }
  }

  draw(camera: OrbitCamera, triCount: number): void {
    if (this.context) this.render(this.context.getCurrentTexture(), camera, triCount);
  }

  render(texture: GPUTexture, camera: OrbitCamera, triCount: number): void {
    if (!this.depth || this.depth.width !== texture.width || this.depth.height !== texture.height) {
      this.depth?.destroy();
      this.pickTexture?.destroy();
      this.hitTexture?.destroy();
      this.depth = this.device.createTexture({
        size: [texture.width, texture.height],
        format: "depth24plus",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.pickTexture = this.device.createTexture({
        size: [texture.width, texture.height],
        format: PICK_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      this.hitTexture = this.device.createTexture({
        size: [texture.width, texture.height],
        format: HIT_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
    }
    const view = this.view;
    const colorSource = { appearance: this.colorSource, gray: COLOR.gray, visibility: COLOR.visibility, gap: COLOR.gap, hidden: COLOR.gray }[view.target];
    // Bez wgranego arkusza tryby sheet i depth rysują folię jak glass.
    const foilSource = view.foil === "model" ? FOIL.model : view.foil === "cover" ? FOIL.cover : view.foil === "solid" ? FOIL.solid : view.foil === "sheet" && this.sheetLoaded ? FOIL.sheet : view.foil === "depth" && this.sheetLoaded ? FOIL.depth : FOIL.glass;
    this.camera.write({
      viewProj: camera.viewProj(texture.width / texture.height),
      eye: camera.eye(),
      mode: view.mode,
      colorSource,
      foilSource,
      appearance: this.colorSource,
      activeObject: OBJECT[view.active],
    });
    const visible = { target: view.target !== "hidden" && triCount > 0, foil: view.foil !== "hidden" };
    const drawObject = (pass: { setPipeline(program: unknown): void; draw(count: number): void; drawIndirect(buffer: GPUBuffer, offset: number): void }, name: ObjectName, program: unknown) => {
      pass.setPipeline(program);
      if (name === "target") pass.draw(3 * triCount);
      else pass.drawIndirect(this.foil.draw, 0);
    };
    this.engine.submit((encoder) => {
      if (this.sheetDirty) {
        this.sheetDirty = false;
        for (let k = 0; k < SHEET_VIEWS; k++) {
          encoder.render(
            {
              colorAttachments: [],
              depthStencilAttachment: {
                view: this.sheet.depth.createView({ dimension: "2d", baseArrayLayer: k, arrayLayerCount: 1 }),
                depthClearValue: 1,
                depthLoadOp: "clear",
                depthStoreOp: "store",
              },
            },
            (pass) => {
              pass.setPipeline(this.sheet.depthProgram);
              pass.draw(3 * triCount, 1, 0, k);
            },
          );
        }
        encoder.compute({ label: "sheetFit" }, (pass) => {
          // Głębia obrazu do folii: dopasowanie na wszystkich próbkach, potem rundy z odpornym rozrzutem (mediana reszt) bez
          // odstających; barwy już z testem głębi.
          pass.run(this.sheet.depthReset, { workgroups: [1, 1, 1] });
          pass.run(this.sheet.depthFit, { workgroups: [1, 1, 1] });
          for (let round = 0; round < SHEET_DEPTH_ROUNDS; round++) {
            pass.run(this.sheet.depthHistogram, { indirectBuffer: this.sheet.triDispatch });
            pass.run(this.sheet.depthMedian, { workgroups: [1, 1, 1] });
            pass.run(this.sheet.depthFit, { workgroups: [1, 1, 1] });
          }
          pass.run(this.sheet.fitSample, { indirectBuffer: this.sheet.triDispatch });
          pass.run(this.sheet.fitFinalize, { workgroups: [1, 1, 1] });
        });
      }
      encoder.render(
        {
          colorAttachments: [
            { view: texture.createView(), clearValue: { r: 0.06, g: 0.07, b: 0.085, a: 1 }, loadOp: "clear", storeOp: "store" },
          ],
          depthStencilAttachment: {
            view: this.depth!.createView(),
            depthClearValue: 1,
            depthLoadOp: "clear",
            depthStoreOp: "store",
          },
        },
        (pass) => {
          if (visible.target) drawObject(pass, "target", this.program);
          if (visible.foil) drawObject(pass, "foil", view.foil === "check" || view.foil === "cover" ? this.foil.check : this.foil.program);
        },
      );
      // Pick tylko na żądanie i tylko dla aktywnego obiektu: przy aktywnym celu klik przechodzi przez
      // folię, przy aktywnej folii trafia ją. Ukrytego obiektu nie da się zaznaczyć.
      if (this.pickRequest) {
        encoder.render(
          {
            colorAttachments: [
              { view: this.pickTexture!.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" },
              { view: this.hitTexture!.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" },
            ],
            depthStencilAttachment: {
              view: this.depth!.createView(),
              depthClearValue: 1,
              depthLoadOp: "clear",
              depthStoreOp: "discard",
            },
          },
          (pass) => {
            if (visible[view.active]) drawObject(pass, view.active, this.picking[view.active]);
          },
        );
      }
    });
    this.readPick(texture);
  }

  /** Wynik pod pikselem [x, y] canvasu z następnej klatki; tło daje zera i hit = null. */
  pick(x: number, y: number): Promise<PickResult> | null {
    if (this.pickBusy || this.pickRequest) return null;
    return new Promise((resolve) => (this.pickRequest = { x: Math.floor(x), y: Math.floor(y), resolve }));
  }

  private readPick(texture: GPUTexture): void {
    const request = this.pickRequest;
    if (!request || !this.pickTexture || !this.hitTexture) return;
    this.pickRequest = null;
    if (request.x < 0 || request.y < 0 || request.x >= texture.width || request.y >= texture.height) {
      request.resolve({ ids: [0, 0, 0], hit: null });
      return;
    }
    this.pickBuffer ??= this.device.createBuffer({ size: 512, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const buffer = this.pickBuffer;
    this.pickBusy = true;
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: this.pickTexture, origin: { x: request.x, y: request.y } },
      { buffer, bytesPerRow: 256 },
      [1, 1],
    );
    encoder.copyTextureToBuffer(
      { texture: this.hitTexture, origin: { x: request.x, y: request.y } },
      { buffer, offset: 256, bytesPerRow: 256 },
      [1, 1],
    );
    this.device.queue.submit([encoder.finish()]);
    void buffer.mapAsync(GPUMapMode.READ).then(() => {
      const ids = new Uint32Array(buffer.getMappedRange(0, 16).slice(0));
      const hit = halfs(new Uint16Array(buffer.getMappedRange(256, 8).slice(0)));
      buffer.unmap();
      const result: PickResult = {
        ids: [ids[0]!, ids[1]!, ids[2]!],
        hit: hit[3]! > 0 ? [hit[0]!, hit[1]!, hit[2]!] : null,
      };
      this.pickBusy = false;
      request.resolve(result);
    });
  }
}

/** rgba16float → liczby. */
function halfs(bits: Uint16Array): number[] {
  return [...bits].map((h) => {
    const exponent = (h >> 10) & 0x1f;
    const mantissa = h & 0x3ff;
    const sign = h & 0x8000 ? -1 : 1;
    if (exponent === 0) return sign * mantissa * 2 ** -24;
    if (exponent === 31) return mantissa ? NaN : sign * Infinity;
    return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
  });
}
