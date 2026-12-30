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
import type { CutPlane, ShrinkwrapEngine } from "./engine";
import type { OrbitCamera } from "./camera";
import { SheetCamera } from "./sheetCamera";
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
const FOIL = { glass: 0, sheet: 1, solid: 2, cover: 3, model: 4, depth: 5, held: 6 } as const;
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
/**
 * Dopasowanie i test głębi obrazu (niżej, `sheetDepthTile`): kafle na bok obrazu, wątki grupy kafla, co który piksel
 * mapy, skok głębi celu wykluczający próbkę, koszyki histogramu reszt i ich szerokość, rundy, próg przyjęcia próbki
 * w rozrzutach (najmniej SHEET_DEPTH_INLIER_FLOOR), domyślna tolerancja testu w rozrzutach (`setDepthTolerance`), najmniejsza tolerancja i promień
 * poszerzenia testu w pikselach głębi obrazu (`sheetDepthMismatch`).
 */
const SHEET_DEPTH_TILES = 16;
const SHEET_DEPTH_GROUP = 128;
const SHEET_DEPTH_STRIDE = 2;
const SHEET_DEPTH_JUMP = 0.02;
/** Ściągnięcie nachylenia kafla ku medianie nachyleń rzutu (wariancja głębi obrazu v, `sheetDepthTile`). */
const SHEET_DEPTH_RIDGE = 1e-4;
const SHEET_DEPTH_BINS = 64;
const SHEET_DEPTH_BIN = 0.0005;
const SHEET_DEPTH_ROUNDS = 3;
const SHEET_DEPTH_INLIER = 2.5;
const SHEET_DEPTH_INLIER_FLOOR = 0.002;
export const SHEET_DEPTH_TOLERANCE = 3;
const SHEET_DEPTH_FLOOR = 0.01;
const SHEET_DEPTH_DILATE = 2;
/** Test głębi gaśnie przy ślizgowym zwróceniu (cos, `sheetDepthMismatch`): głębia obrazu przy sylwetce jest rozmyta. */
const SHEET_DEPTH_GRAZE_LO = 0.2;
const SHEET_DEPTH_GRAZE_HI = 0.4;
/** Zgoda trójkąta folii ze średniej zgody głębi w 7 punktach (`sheetMajority`, `SHEET_TRI_ACCEPT`). */
const SHEET_MAJORITY_LO = 0.4;
const SHEET_MAJORITY_HI = 0.6;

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
let pixel = vec2f(view.pixel.x + (dot(world, view.right) - view.plane.x) * view.scale / w, view.pixel.y - (dot(world, view.up) - view.plane.y) * view.scale / w);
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

// Jeden bufor na dwa rozłączne formaty. W szczególności nie dokładamy
// dziewiątego storage do shaderów dopasowania koloru i szwu.
const TARGET_ATTRIBUTE = /* wgsl */ `
fn targetUv(id: u32) -> vec2f {
    return bitcast<vec2f>(vec2u(targetData[2u * id], targetData[2u * id + 1u]));
}
fn targetRgb(id: u32) -> vec3f {
    return unpack4x8unorm(targetData[id]).rgb;
}`;

/** Kolor w najbliższym punkcie celu; alfa 0 bez trójkąta. */
const TARGET_TEXEL = /* wgsl */ `
${TARGET_ATTRIBUTE}
fn targetTexel(p: vec3f) -> vec4f {
    var ids = vec3u(0u);
    var bary = vec3f(0.0);
    if (targetHit(p, &ids, &bary).w == 0.0) { return vec4f(0.0); }
    if (camera.appearance == ${COLOR.vertex}u) {
        return vec4f(bary.x * targetRgb(ids.x) + bary.y * targetRgb(ids.y) + bary.z * targetRgb(ids.z), 1.0);
    }
    let uv = bary.x * targetUv(ids.x) + bary.y * targetUv(ids.y) + bary.z * targetUv(ids.z);
    return vec4f(textureSampleLevel(baseColor, baseSampler, uv, 0.0).rgb, 1.0);
}`;

/**
 * Tekstura celu pod folią z kamer wzdłuż osi (\`targetProjected\`). Najbliższy punkt celu (\`targetTexel\`) na wypukłościach
 * pod folią (paski i kieszenie plecaka) ściągał wiele punktów folii na grzbiet, a wklęsłości pomijał, więc detal tekstury
 * się rozmazywał. Sześć kamer ortograficznych wzdłuż ±z, ±x, ±y na [−SHEET_EXTENT, SHEET_EXTENT]³ rysuje cel do map
 * głębokości i koloru przy wgraniu modelu. Rzut może sięgać w głąb fałdy pod folią, ale ma ograniczony
 * zasięg po obu stronach. Po odrzuceniu wszystkich rzutów kolor daje lokalny trójkąt celu.
 */
const TARGET_VIEW_SIZE = 1536;
const TARGET_VIEWS = 6;
const TARGET_VIEW_FACING = 0.2;
const TARGET_VIEW_BEHIND = 2;
const TARGET_VIEW_AHEAD = 4;

const TARGET_VIEW_AXES = /* wgsl */ `
/** Kamera v: kolumny prawo, góra, kierunek patrzenia (przód, tył, boki, z góry, z dołu). */
fn targetViewAxes(v: u32) -> mat3x3f {
    var forwards = array<vec3f, ${TARGET_VIEWS}>(vec3f(0.0, 0.0, -1.0), vec3f(0.0, 0.0, 1.0), vec3f(-1.0, 0.0, 0.0), vec3f(1.0, 0.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 1.0, 0.0));
    let forward = forwards[v];
    let up = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, select(-1.0, 1.0, v == 5u)), v >= 4u);
    return mat3x3f(normalize(cross(forward, up)), up, forward);
}

/** Punkt świata w kamerze v: współrzędne mapy w [0, 1]² i głębokość w [0, 1] (większa dalej). */
fn targetViewPoint(v: u32, p: vec3f) -> vec3f {
    let axes = targetViewAxes(v);
    return vec3f(dot(p, axes[0]), -dot(p, axes[1]), dot(p, axes[2])) / ${2 * SHEET_EXTENT} + 0.5;
}`;

/**
 * Dwuliniowo po czterech tekselach wokół punktu, każdy z własnym testem głębokości: teksel poza zakresem wypada z wag,
 * więc barwa nie przecieka przez skok głębokości, a granica zasięgu kamery przechodzi płynnie. Waga kamery to cos⁴ razy
 * udział przyjętych tekseli.
 */
const TARGET_PROJECTED = /* wgsl */ `
fn targetProjected(world: vec3f, normal: vec3f) -> vec4f {
    let size = vec2i(textureDimensions(targetViewColor).xy);
    var sum = vec3f(0.0);
    var weight = 0.0;
    for (var v = 0u; v < ${TARGET_VIEWS}u; v++) {
        let c = abs(dot(normal, targetViewAxes(v)[2]));
        if (c < ${TARGET_VIEW_FACING}) { continue; }
        let q = targetViewPoint(v, world);
        if (any(q.xy < vec2f(0.0)) || any(q.xy >= vec2f(1.0))) { continue; }
        let f = q.xy * vec2f(size) - 0.5;
        let t = f - floor(f);
        let base = vec2i(floor(f));
        let w = c * c * c * c;
        for (var k = 0u; k < 4u; k++) {
            let o = vec2u(k & 1u, k >> 1u);
            let pixel = clamp(base + vec2i(o), vec2i(0), size - vec2i(1));
            let seen = textureLoad(targetViewDepth, pixel, i32(v), 0);
            if (seen >= 1.0) { continue; }
            let dz = (q.z - seen) * ${2 * SHEET_EXTENT} / params.h;
            if (dz > ${TARGET_VIEW_BEHIND} || dz < -${TARGET_VIEW_AHEAD}) { continue; }
            let b = select(1.0 - t.x, t.x, o.x == 1u) * select(1.0 - t.y, t.y, o.y == 1u);
            sum += w * b * textureLoad(targetViewColor, pixel, i32(v), 0).rgb;
            weight += w * b;
        }
    }
    if (weight == 0.0) { return targetTexel(world); }
    return vec4f(sum / weight, 1.0);
}`;

/**
 * Odplamianie map celu po narysowaniu (\`targetViewRaw\` → \`targetViewColor\`). Teksel mapy to jeden trójkąt celu w środku
 * teksela, więc gęsty cel zostawia pojedyncze teksele innej barwy: prześwit przez dziurę w powłoce (włosy, kołnierz) albo
 * odstający kolor wierzchołka. Sąsiad jest na tej samej powierzchni, gdy jego głębokość różni się o mniej niż
 * TARGET_VIEW_SURFACE tekseli. Teksel z co najwyżej jednym takim sąsiadem (dziura, odstający punkt) bierze średnią barwę
 * sąsiadów leżących przy medianie ich głębokości. Pozostałe są przycinane na kanał do zakresu sąsiadów z tej samej
 * powierzchni bez skrajnych: drugi od dołu i drugi od góry przy co najmniej 5 sąsiadach, inaczej najmniejszy i największy.
 * Pojedyncza plamka i para znikają, linia szerokości teksela (dwóch sąsiadów wzdłuż niej) i granica barw zostają.
 */
const TARGET_VIEW_SURFACE = 4;
const TARGET_VIEW_FILTER_GROUP = 8;
const TARGET_VIEW_FILTER = /* wgsl */ `
let size = vec2i(${TARGET_VIEW_SIZE});
let p = vec2i(gid.xy);
let layer = i32(gid.z);
if (any(p >= size)) { return; }
let raw = textureLoad(targetViewRaw, p, layer, 0);
let own = textureLoad(targetViewDepth, p, layer, 0);
if (own >= 1.0) {
    textureStore(targetViewColor, p, layer, raw);
    return;
}
let tolerance = ${TARGET_VIEW_SURFACE}.0 / ${TARGET_VIEW_SIZE}.0;
var depths: array<f32, 8>;
var colors: array<vec3f, 8>;
var count = 0u;
var same = 0u;
var lo = array<vec3f, 2>(vec3f(2.0), vec3f(2.0));
var hi = array<vec3f, 2>(vec3f(-1.0), vec3f(-1.0));
for (var k = 0u; k < 9u; k++) {
    if (k == 4u) { continue; }
    let q = p + vec2i(i32(k % 3u) - 1, i32(k / 3u) - 1);
    if (any(q < vec2i(0)) || any(q >= size)) { continue; }
    let d = textureLoad(targetViewDepth, q, layer, 0);
    if (d >= 1.0) { continue; }
    let rgb = textureLoad(targetViewRaw, q, layer, 0).rgb;
    depths[count] = d;
    colors[count] = rgb;
    count++;
    if (abs(d - own) < tolerance) {
        same++;
        lo[1] = min(lo[1], max(lo[0], rgb));
        lo[0] = min(lo[0], rgb);
        hi[1] = max(hi[1], min(hi[0], rgb));
        hi[0] = max(hi[0], rgb);
    }
}
if (same <= 1u) {
    // Mediana głębokości sąsiadów: teksel o randze ⌊count / 2⌋.
    var middle = own;
    for (var i = 0u; i < count; i++) {
        var below = 0u;
        var equal = 0u;
        for (var j = 0u; j < count; j++) {
            below += select(0u, 1u, depths[j] < depths[i]);
            equal += select(0u, 1u, depths[j] == depths[i]);
        }
        if (below <= count / 2u && count / 2u < below + equal) { middle = depths[i]; }
    }
    var sum = vec3f(0.0);
    var members = 0.0;
    for (var i = 0u; i < count; i++) {
        if (abs(depths[i] - middle) < tolerance) {
            sum += colors[i];
            members += 1.0;
        }
    }
    textureStore(targetViewColor, p, layer, select(raw, vec4f(sum / max(members, 1.0), raw.a), members >= 2.0));
    return;
}
let rank = select(0u, 1u, same >= 5u);
textureStore(targetViewColor, p, layer, vec4f(clamp(raw.rgb, lo[rank], hi[rank]), raw.a));`;

const TARGET_VIEW_VERTEX = /* wgsl */ `
let tri = unpack_target_tri(targetTris[vertexIndex / 3u]);
let k = vertexIndex % 3u;
let id = select(select(tri.c, tri.b, k == 1u), tri.a, k == 0u);
let v = unpack_target_vertex(targetVerts[id]);
let q = targetViewPoint(instanceIndex, vec3f(v.x, v.y, v.z));
out.position = vec4f(2.0 * q.x - 1.0, 1.0 - 2.0 * q.y, q.z, 1.0);
out.color = vec3f(0.0);
out.uv = vec2f(0.0);
if (camera.appearance == ${COLOR.vertex}u) { out.color = targetRgb(id); }
if (camera.appearance == ${COLOR.texture}u) { out.uv = targetUv(id); }`;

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
    let pixel = vec2f(view.pixel.x + (u - view.plane.x) * scale, view.pixel.y - (dot(world, view.up) - view.plane.y) * scale);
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

/** Prosta głębi obrazu → głębia celu (a, b) rzutu k w punkcie obrazu: dwuliniowo między środkami kafli (\`sheetDepthTiles\`). */
fn depthLine(k: u32, uv: vec2f) -> vec2f {
    let f = clamp(uv * ${SHEET_DEPTH_TILES}.0 - 0.5, vec2f(0.0), vec2f(${SHEET_DEPTH_TILES - 1}.0));
    let i = vec2u(floor(f));
    let j = min(i + vec2u(1u), vec2u(${SHEET_DEPTH_TILES - 1}u));
    let t = f - floor(f);
    let base = k * ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u;
    let a = sheetDepthTiles[base + i.y * ${SHEET_DEPTH_TILES}u + i.x].xy;
    let b = sheetDepthTiles[base + i.y * ${SHEET_DEPTH_TILES}u + j.x].xy;
    let c = sheetDepthTiles[base + j.y * ${SHEET_DEPTH_TILES}u + i.x].xy;
    let d = sheetDepthTiles[base + j.y * ${SHEET_DEPTH_TILES}u + j.x].xy;
    return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

/**
 * Niezgodność głębi ze znakiem w jednym punkcie obrazu (bez tolerancji): głębokość widocznej powierzchni celu minus
 * głębokość z obrazu, czyli dodatnia, gdy obraz jest bliżej niż cel; 0 poza celem.
 */
fn depthResidual(k: u32, uv: vec2f) -> f32 {
    let seen = seenDepth(k, uv);
    if (seen > 1e8) { return 0.0; }
    let line = depthLine(k, uv);
    return seen - line.x * imageDepth(uv) - line.y;
}

/** Z dwóch niezgodności ta o większej wartości bezwzględnej, ze znakiem. */
fn widerResidual(a: f32, b: f32) -> f32 {
    return select(b, a, abs(a) >= abs(b));
}

/**
 * Tolerancja testu głębi rzutu k: \`SheetView.depth\` rozrzutów (\`sheetFit.depthSpread\`, mediana kafli; z panelu,
 * domyślnie SHEET_DEPTH_TOLERANCE), najmniej SHEET_DEPTH_FLOOR przy domyślnym mnożniku (podłoga skaluje się razem z nim).
 */
fn depthTolerance(k: u32, spread: f32) -> f32 {
    return sheetViews[k].depth * max(${SHEET_DEPTH_FLOOR / SHEET_DEPTH_TOLERANCE}, spread);
}

/**
 * Niezgodność głębi rzutu k w punkcie obrazu ze znakiem (dodatnia: obraz bliżej niż cel): głębia widocznej powierzchni celu w pikselu (\`seenDepth\`) od głębi
 * obrazu po dopasowaniu kafla (\`depthLine\`) przez tolerancję (\`depthTolerance\`). Ta o największej wartości bezwzględnej z punktu i czterech sąsiadów o SHEET_DEPTH_DILATE pikseli głębi obrazu: na brzegu
 * niezgodnego pasa głębia i kolor obrazu mieszają się dwuliniowo, więc tuż za brzegiem niezgodność była już pod progiem,
 * a kolor jeszcze z pasa (test sheetDepth: przy jednym pikselu magenta pasa przesuwała dopasowanie barw przy res 64 o 3 %).
 * Test gaśnie przy ślizgowym zwróceniu \`facing\` (cos od SHEET_DEPTH_GRAZE_HI do _LO): głębokość zmienia się tam o wiele
 * na piksel, a głębia obrazu (Depth Anything) jest przy sylwetce rozmyta, więc niezgodność skakała co wiersz obrazu i
 * rzut gasł zębami na bokach płaszcza, twarzy i żuchwy. 0 bez głębi obrazu, bez dopasowania (rozrzut ≤ 0) i poza celem.
 */
fn sheetDepthSigned(k: u32, uv: vec2f, facing: f32) -> f32 {
    let spread = sheetFit.depthSpread[k];
    if (sheetViews[k].depth <= 0.0 || spread <= 0.0) { return 0.0; }
    let step = ${SHEET_DEPTH_DILATE}.0 / vec2f(textureDimensions(sheetImageDepth));
    var worst = depthResidual(k, uv);
    worst = widerResidual(worst, widerResidual(depthResidual(k, uv + vec2f(step.x, 0.0)), depthResidual(k, uv - vec2f(step.x, 0.0))));
    worst = widerResidual(worst, widerResidual(depthResidual(k, uv + vec2f(0.0, step.y)), depthResidual(k, uv - vec2f(0.0, step.y))));
    return smoothstep(${SHEET_DEPTH_GRAZE_LO}, ${SHEET_DEPTH_GRAZE_HI}, facing) * worst / depthTolerance(k, spread);
}

/** Niezgodność bez znaku (\`sheetDepthSigned\`): rzut gaśnie od 1 do 1.5. */
fn sheetDepthMismatch(k: u32, uv: vec2f, facing: f32) -> f32 {
    return abs(sheetDepthSigned(k, uv, facing));
}

/** Głębokość widocznej powierzchni celu (z = forward · punkt) w pikselu mapy rzutu k; 1e9 poza celem. */
fn seenTexel(k: u32, pixel: vec2i) -> f32 {
    let d = textureLoad(sheetSeen, pixel, i32(k), 0);
    return select((d - 0.5) * ${2 * SHEET_EXTENT}, 1e9, d >= 1.0);
}

/**
 * Głębokość widocznej powierzchni celu w punkcie obrazu rzutu k: dwuliniowo z czterech pikseli mapy, a gdy któryś leży
 * poza celem (brzeg sylwetki), najbliższy piksel; 1e9 poza celem i poza obrazem. Najbliższy piksel wszędzie dawał
 * głębokość schodkami, więc zwrócenie z nachylenia skakało co piksel mapy i rzut na ślizgowej powierzchni (bok twarzy
 * przy włosach) gasł i zapalał się zębami.
 */
fn seenDepth(k: u32, uv: vec2f) -> f32 {
    if (any(uv < vec2f(0.0)) || any(uv >= vec2f(1.0))) { return 1e9; }
    let size = vec2i(textureDimensions(sheetSeen).xy);
    let last = size - vec2i(1);
    let f = uv * vec2f(size) - 0.5;
    let i = vec2i(floor(f));
    let t = f - floor(f);
    let d00 = seenTexel(k, clamp(i, vec2i(0), last));
    let d10 = seenTexel(k, clamp(i + vec2i(1, 0), vec2i(0), last));
    let d01 = seenTexel(k, clamp(i + vec2i(0, 1), vec2i(0), last));
    let d11 = seenTexel(k, clamp(i + vec2i(1, 1), vec2i(0), last));
    if (max(max(d00, d10), max(d01, d11)) > 1e8) { return seenTexel(k, min(vec2i(uv * vec2f(size)), last)); }
    return mix(mix(d00, d10, t.x), mix(d01, d11, t.x), t.y);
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
 * gasiła rzut. Normalne ścian widocznego celu zamiast nachylenia dawały zwrócenie wyższe na drobnej geometrii (włosy) i
 * większe zęby na boku twarzy. Próbka za skokiem głębi (inna powierzchnia przed albo za) albo poza celem się nie liczy;
 * bez celu w pikselu 0.
 */
fn seenFacing(k: u32, p: vec3f) -> f32 {
    let view = sheetViews[k];
    let center = seenDepth(k, sheetUv(k, p));
    if (center > 1e8) { return 0.0; }
    let step = ${SHEET_FACING_STEP} * params.h;
    var slope = vec2f(0.0);
    for (var axis = 0u; axis < 2u; axis++) {
        let dir = select(view.up, view.right, axis == 0u);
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

/**
 * Niezgodność głębi ze znakiem (w tolerancjach, jak \`sheetDepthSigned\`) punktu folii zasłoniętego w swoim pikselu
 * pierwszą powierzchnią celu: głębokość najbliższego punktu celu minus głębokość z obrazu (prosta kafla) w pikselu
 * \`source\`. Obraz nie musi pokazywać tego, co model ma z przodu: pod rondem modelu niższym niż na obrazie obraz pokazuje
 * twarz głębiej niż rondo, więc rzut nie kończy się na pierwszej powierzchni, tylko na tej, której głębokość zgadza się
 * z obrazem. 1e9 bez głębi obrazu, bez dopasowania i bez celu.
 */
fn sheetBehind(k: u32, world: vec3f, source: vec3f) -> f32 {
    let spread = sheetFit.depthSpread[k];
    if (sheetViews[k].depth <= 0.0 || spread <= 0.0) { return 1e9; }
    let at = targetPoint(world);
    if (at.w <= 0.0) { return 1e9; }
    let uv = sheetUv(k, source);
    if (seenDepth(k, uv) > 1e8) { return 1e9; }
    let line = depthLine(k, uv);
    return (dot(at.xyz, sheetViews[k].forward) - line.x * imageDepth(uv) - line.y) / depthTolerance(k, spread);
}

/** Punkt folii albo piksel, który bierze, leży za pierwszą powierzchnią celu w swoim pikselu. */
fn sheetOccluded(k: u32, world: vec3f, source: vec3f) -> bool {
    return sheetHidden(k, world) || sheetHidden(k, source);
}

/**
 * Zgoda głębi zasłoniętego punktu folii (0–1): głębia obrazu zgadza się z jego głębokością (\`sheetBehind\`), a nie zgadza
 * z pierwszą powierzchnią celu w pikselu \`source\`. Piksel obrazu trafia na jedną powierzchnię: pod rondem modelu niższym
 * niż na obrazie przód (rondo) się nie zgadza i twarz za nim bierze obraz, a przy głębi obrazu płytszej niż model (Depth
 * Pro po dopasowaniu kafla) zgadzały się oba i końcówka rączki sejfu rzucała się też na drzwi za nią.
 */
fn sheetBehindAccept(k: u32, world: vec3f, source: vec3f) -> f32 {
    let front = sheetDepthMismatch(k, sheetUv(k, source), seenFacing(k, source));
    return (1.0 - smoothstep(1.0, 1.5, abs(sheetBehind(k, world, source)))) * smoothstep(1.0, 1.5, front);
}

/**
 * Zgoda głębi rzutu k w punkcie folii (0–1). Obraz mówi o innej głębokości niż folia (pasmo włosów przed czołem, którego
 * model nie ma): rzut nie kryje od 1 do 1.5 tolerancji niezgodności. Za pierwszą powierzchnią celu w pikselu
 * \`sheetBehindAccept\`, bez głębi obrazu taki punkt jest zasłonięty.
 */
fn sheetAccept(k: u32, world: vec3f) -> f32 {
    let source = sheetSource(k, world);
    if (sheetOccluded(k, world, source)) { return sheetBehindAccept(k, world, source); }
    return 1.0 - smoothstep(1.0, 1.5, sheetDepthMismatch(k, sheetUv(k, source), seenFacing(k, source)));
}

/**
 * Zgoda trójkąta folii ze średniej zgody w jego punktach (\`sheetTriAccept\`): większość pasuje, to cały trójkąt bierze
 * rzut, większość nie, to cały bez. Folia jest rzadka, a granica niezgodności przecina trójkąty: dolna krawędź ronda
 * modelu niższego niż na obrazie zostawiała w poprzek oczu pas tekstury Trellisa, a brzeg zgody szedł zębami.
 */
fn sheetMajority(mean: f32) -> f32 {
    return smoothstep(${SHEET_MAJORITY_LO}, ${SHEET_MAJORITY_HI}, mean);
}

/**
 * Piksel rzutu k w punkcie folii: kolor i krycie wycinka razy zgoda głębi \`accept\` (trójkąta, \`sheetMajority\`); 0 przy
 * wyłączonym rzucie. Zasłonięcie rozstrzyga się na piksel, nie trójkątem: punkt za pierwszą powierzchnią celu bierze rzut
 * tylko przez \`sheetBehindAccept\`. Duży trójkąt drzwi sejfu, w większości widocznych, brał całością i piksele schowane
 * za końcówką rączki dostawały z obrazu tę końcówkę.
 */
fn sheetRegion(k: u32, world: vec3f) -> f32 {
    let fade = sheetViews[k].fadeY;
    if (fade.y <= fade.x) { return 1.0; }
    // Profil głowy wycentrowanej na osi Y: przód twarzy zostaje z przedniego rzutu.
    let side = -dot(world.xz, sheetViews[k].forward.xz);
    let front = max(world.z, 0.0);
    let facing = side / max(length(vec2f(side, front)), 1e-5);
    return smoothstep(fade.x, fade.y, world.y) * smoothstep(0.32, 0.60, facing);
}

fn sheetSample(k: u32, world: vec3f, accept: f32) -> vec4f {
    if (sheetViews[k].enabled == 0u) { return vec4f(0.0); }
    let region = sheetRegion(k, world);
    if (region == 0.0) { return vec4f(0.0); }
    let source = sheetSource(k, world);
    let texel = sheetTexel(k, source);
    let gate = select(1.0, sheetBehindAccept(k, world, source), sheetOccluded(k, world, source));
    return vec4f(texel.rgb, texel.a * accept * gate * region);
}

/**
 * Zwrócenie do kamery rzutu k w punkcie folii: z mapy widocznej powierzchni (\`seenFacing\`) w pikselu punktu, którego
 * piksel bierze folia (\`sheetSource\`). Normalna folii jest pochylona na jej załamaniach (rondo beretu, brwi, palce),
 * choć cel pod nią patrzy w kamerę, i stała na płaskich trójkątach po upraszczaniu (granica rzutu schodkami), więc liczy
 * się tylko tam, gdzie piksel folii wypada poza wycinek i folia bierze piksel najbliższego punktu celu: wtedy zwrócenie
 * to mniejsze z obu (\`normal\`, normalna folii, znak bez znaczenia). Na bokach rąk i płaszcza najbliższy punkt celu leży
 * na sylwetce obrazu, a zwrócenie z mapy przy sylwetce wychodzi średnie (brak próbek po stronie tła, strome odrzucone
 * jako skoki), więc rzut rozciągał 1–2 piksele brzegu obrazu na cały ślizgowy pas folii; na palcach folia patrzy w
 * kamerę i rzut zostaje.
 */
fn sheetFacing(k: u32, world: vec3f, normal: vec3f) -> f32 {
    let source = sheetSource(k, world);
    // Za pierwszą powierzchnią mapa widzi tę pierwszą powierzchnię (rondo), więc zwrócenie z normalnej folii.
    if (sheetOccluded(k, world, source)) { return abs(dot(normal, sheetViews[k].forward)); }
    let facing = seenFacing(k, source);
    if (sheetTexel(k, world).a >= 0.5) { return facing; }
    return min(facing, abs(dot(normal, sheetViews[k].forward)));
}

fn sheetCover(k: u32, world: vec3f, normal: vec3f) -> f32 {
    return smoothstep(${SHEET_COVER_LO}, ${SHEET_COVER_HI}, sheetFacing(k, world, normal));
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

/**
 * Średnia zgoda głębi rzutów w trójkącie folii (`sheetAccept` w 7 punktach: środek, trzy przy
 * wierzchołkach i trzy przy krawędziach, ważona kryciem wycinka), xyz na rzut; 1 bez punktów w wycinku. Indeks trójkąta
 * folii to też indeks trójkąta atlasu eksportu (xatlas zachowuje kolejność), więc wypiekanie bierze tę samą decyzję.
 */
const SHEET_TRI_ACCEPT = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.triCount)) { return; }
let t = tris[gid.x];
let a = verts[t.a].pos;
let b = verts[t.b].pos;
let c = verts[t.c].pos;
let points = array<vec3f, 7>(
    vec3f(1.0 / 3.0), vec3f(2.0 / 3.0, 1.0 / 6.0, 1.0 / 6.0), vec3f(1.0 / 6.0, 2.0 / 3.0, 1.0 / 6.0), vec3f(1.0 / 6.0, 1.0 / 6.0, 2.0 / 3.0),
    vec3f(1.0 / 6.0, 5.0 / 12.0, 5.0 / 12.0), vec3f(5.0 / 12.0, 1.0 / 6.0, 5.0 / 12.0), vec3f(5.0 / 12.0, 5.0 / 12.0, 1.0 / 6.0),
);
var accept = vec4f(1.0);
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    if (sheetViews[k].enabled == 0u) { continue; }
    var sum = 0.0;
    var weight = 0.0;
    for (var i = 0u; i < 7u; i++) {
        let p = points[i].x * a + points[i].y * b + points[i].z * c;
        let w = sheetTexel(k, sheetSource(k, p)).a * sheetRegion(k, p);
        if (w == 0.0) { continue; }
        sum += w * sheetAccept(k, p);
        weight += w;
    }
    if (weight > 0.0) { accept[k] = sum / weight; }
}
sheetTriAccept[4u * gid.x] = accept;`;

/**
 * Zgoda w wierzchołkach i narożnikach trójkątów folii: suma zgody trójkątów (`sheetTriAccept`) w każdym wierzchołku
 * (`sheetVertAccept`, stały przecinek SHEET_VERT_ONE, licznik w czwartym słowie), potem w narożnikach średnia wierzchołka
 * (`sheetTriAccept` ma 4 wektory na trójkąt: średnią trójkąta i trzy narożniki). Fragment interpoluje ją barycentrycznie, więc granica rzutu idzie płynnie za zgodnością głębi przez
 * kolejne trójkąty; decyzja jednego trójkąta szła zębami (dolny brzeg daszka czapki).
 */
const SHEET_VERT_ONE = 65536;
const SHEET_VERT_STRIDE = SHEET_VIEWS + 1;
const SHEET_VERT_CLEAR = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.vertCount)) { return; }
for (var i = 0u; i < ${SHEET_VERT_STRIDE}u; i++) { atomicStore(&sheetVertAccept[${SHEET_VERT_STRIDE}u * gid.x + i], 0u); }`;
const SHEET_VERT_ACCEPT = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.triCount)) { return; }
let t = tris[gid.x];
let accept = clamp(sheetTriAccept[4u * gid.x], vec4f(0.0), vec4f(1.0));
for (var c = 0u; c < 3u; c++) {
    let v = select(select(t.c, t.b, c == 1u), t.a, c == 0u);
    for (var k = 0u; k < ${SHEET_VIEWS}u; k++) { atomicAdd(&sheetVertAccept[${SHEET_VERT_STRIDE}u * v + k], u32(round(accept[k] * ${SHEET_VERT_ONE}.0))); }
    atomicAdd(&sheetVertAccept[${SHEET_VERT_STRIDE}u * v + ${SHEET_VIEWS}u], 1u);
}`;
const SHEET_CORNERS = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.triCount)) { return; }
let t = tris[gid.x];
for (var c = 0u; c < 3u; c++) {
    let v = select(select(t.c, t.b, c == 1u), t.a, c == 0u);
    let n = max(f32(atomicLoad(&sheetVertAccept[${SHEET_VERT_STRIDE}u * v + ${SHEET_VIEWS}u])), 1.0);
    var corner = vec4f(1.0);
    for (var k = 0u; k < ${SHEET_VIEWS}u; k++) { corner[k] = f32(atomicLoad(&sheetVertAccept[${SHEET_VERT_STRIDE}u * v + k])) / ${SHEET_VERT_ONE}.0 / n; }
    sheetTriAccept[4u * gid.x + 1u + c] = corner;
}`;

const SHEET_FIT_SAMPLE = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.triCount)) { return; }
let t = tris[gid.x];
let a = verts[t.a].pos;
let b = verts[t.b].pos;
let c = verts[t.c].pos;
let p = (a + b + c) / 3.0;
let normal = normalize(cross(b - a, c - a));
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    // Lokalny profil nie może zmieniać dopasowania barw całej postaci.
    if (sheetViews[k].fadeY.y > sheetViews[k].fadeY.x) { continue; }
    let sheet = sheetSample(k, p, sheetMajority(sheetTriAccept[4u * gid.x][k]));
    if (sheet.a * sheetCover(k, p, normal) < 0.5) { continue; }
    let texel = targetProjected(p, normal);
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
 * Dopasowanie głębi obrazu do celu w przestrzeni obrazu, osobno na rzut i kafel (SHEET_DEPTH_TILES × SHEET_DEPTH_TILES
 * na obraz): głębia widocznej powierzchni celu d (`sheetSeen`) ≈ a · v + b, v to głębia obrazu (względna). Jedna prosta
 * na całą postać zostawiała rozrzut 0.03–0.04 w gładkich pasach (Depth Anything i Depth Pro wyginają głębię klatki
 * piersiowej względem rąk i nóg), więc tolerancja testu wynosiła ok. 0.1, a rondo kapelusza z twarzą z obrazu na sobie
 * (ok. 0.05) przechodziło; prosta na kafel ma rozrzut ok. 0.006. Próbki: co SHEET_DEPTH_STRIDE piksel mapy kafla w
 * wycinku (alfa ≥ 0.98), z celem w pikselu i w sąsiadach o ±2 px bez skoku głębi ponad SHEET_DEPTH_JUMP (brzegi
 * sylwetki i zasłonięć). Grupa SHEET_DEPTH_GROUP wątków na kafel: sumy n, Σv, Σv², Σd, Σvd w f32 i drzewo w pamięci
 * grupy (sumy atomowe w stałym przecinku obciążały prostą o 2–3 %), potem SHEET_DEPTH_ROUNDS rund: histogram |reszt| w
 * pamięci grupy daje odporny rozrzut 1.4826 · mediana, a dopasowanie bierze próbki w SHEET_DEPTH_INLIER takiego rozrzutu.
 * Kafel bez SHEET_FIT_MIN próbek albo z płaską głębią obrazu (wariancja v ≤ 1e-5) jest pusty (w = 0).
 * Dwa przebiegi: drugi (`prior`) ściąga nachylenie ku medianie nachyleń dopasowanych kafli rzutu z pierwszego
 * (`sheetFit.depthSlope`), a = (cov + λ · a_med) / (var + λ), λ = SHEET_DEPTH_RIDGE. W kaflu, w którym głębia obrazu
 * prawie się nie zmienia (twarz pod rondem, środek sfery), nachylenie było nieokreślone i kilkanaście procent próbek
 * przesłaniacza (rondo modelu, którego obraz nie ma) przechylało prostą tak, że rundy odporne nie miały czego odrzucić:
 * na teście sheetSeen a = −3.6…−4.6 zamiast −2 w czterech kaflach wokół małej sfery. Kafel z dużym zakresem v trzyma
 * swoje nachylenie, a kafel o płaskiej głębi obrazu dostaje medianę i dopasowuje tylko przesunięcie.
 */
const SHEET_DEPTH_SAMPLE = /* wgsl */ `
/** Próbka dopasowania głębi rzutu k w pikselu mapy: (v, d, 1); z = 0 bez próbki. */
fn depthSample(k: u32, pixel: vec2i) -> vec3f {
    let size = vec2i(textureDimensions(sheetSeen).xy);
    let d = seenTexel(k, pixel);
    if (d > 1e8) { return vec3f(0.0); }
    for (var n = 0u; n < 4u; n++) {
        let o = select(vec2i(0, select(-2, 2, n == 3u)), vec2i(select(-2, 2, n == 1u), 0), n < 2u);
        let q = clamp(pixel + o, vec2i(0), size - vec2i(1));
        if (abs(seenTexel(k, q) - d) > ${SHEET_DEPTH_JUMP}) { return vec3f(0.0); }
    }
    let uv = (vec2f(pixel) + 0.5) / vec2f(size);
    if (textureSampleLevel(sheetTexture, sheetSampler, uv, 0.0).a < 0.98) { return vec3f(0.0); }
    return vec3f(imageDepth(uv), d, 1.0);
}`;

const SHEET_DEPTH_SHARED = /* wgsl */ `
var<workgroup> depthPartials: array<array<f32, 5>, ${SHEET_DEPTH_GROUP}>;
var<workgroup> depthHistogram: array<atomic<u32>, ${SHEET_DEPTH_BINS}>;
var<workgroup> depthLineShared: vec2f;
var<workgroup> depthSpreadShared: f32;`;

const sheetDepthTile = (prior: boolean) => /* wgsl */ `
let tile = gid.x / ${SHEET_DEPTH_GROUP}u;
let k = tile / ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u;
let cell = tile % ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u;
let size = vec2u(textureDimensions(sheetSeen).xy);
let lo = vec2u(cell % ${SHEET_DEPTH_TILES}u, cell / ${SHEET_DEPTH_TILES}u) * size / ${SHEET_DEPTH_TILES}u;
let hi = (vec2u(cell % ${SHEET_DEPTH_TILES}u, cell / ${SHEET_DEPTH_TILES}u) + vec2u(1u)) * size / ${SHEET_DEPTH_TILES}u;
let span = (hi - lo + vec2u(${SHEET_DEPTH_STRIDE - 1}u)) / ${SHEET_DEPTH_STRIDE}u;
let enabled = sheetViews[k].enabled != 0u && sheetViews[k].depth > 0.0;
let count = select(0u, span.x * span.y, enabled);
let slope = select(0.0, sheetFit.depthSlope[k], ${prior});
let ridge = select(0.0, ${SHEET_DEPTH_RIDGE}, slope != 0.0);
if (lix == 0u) {
    depthLineShared = vec2f(0.0);
    depthSpreadShared = -1.0;
}
var valid = false;
for (var round = 0u; round <= ${SHEET_DEPTH_ROUNDS}u; round++) {
    workgroupBarrier();
    let line = depthLineShared;
    let gate = max(${SHEET_DEPTH_INLIER_FLOOR}, ${SHEET_DEPTH_INLIER} * depthSpreadShared);
    var sums: array<f32, 5>;
    for (var i = lix; i < count; i += ${SHEET_DEPTH_GROUP}u) {
        let p = depthSample(k, vec2i(lo + vec2u(i % span.x, i / span.x) * ${SHEET_DEPTH_STRIDE}u));
        if (p.z == 0.0) { continue; }
        if (round > 0u && abs(p.y - line.x * p.x - line.y) > gate) { continue; }
        sums[0] += 1.0;
        sums[1] += p.x;
        sums[2] += p.x * p.x;
        sums[3] += p.y;
        sums[4] += p.x * p.y;
    }
    depthPartials[lix] = sums;
    workgroupBarrier();
    for (var stride = ${SHEET_DEPTH_GROUP / 2}u; stride > 0u; stride /= 2u) {
        if (lix < stride) {
            for (var j = 0u; j < 5u; j++) { depthPartials[lix][j] += depthPartials[lix + stride][j]; }
        }
        workgroupBarrier();
    }
    if (lix == 0u) {
        let n = depthPartials[0][0];
        let mv = depthPartials[0][1] / max(n, 1.0);
        let vv = depthPartials[0][2] / max(n, 1.0) - mv * mv;
        let md = depthPartials[0][3] / max(n, 1.0);
        let vd = depthPartials[0][4] / max(n, 1.0) - mv * md;
        if (n >= ${SHEET_FIT_MIN}.0 && vv + ridge > 1e-5) {
            let a = (vd + ridge * slope) / (vv + ridge);
            depthLineShared = vec2f(a, md - a * mv);
        }
    }
    if (lix < ${SHEET_DEPTH_BINS}u) { atomicStore(&depthHistogram[lix], 0u); }
    workgroupBarrier();
    let fitted = depthLineShared;
    for (var i = lix; i < count; i += ${SHEET_DEPTH_GROUP}u) {
        let p = depthSample(k, vec2i(lo + vec2u(i % span.x, i / span.x) * ${SHEET_DEPTH_STRIDE}u));
        if (p.z == 0.0) { continue; }
        let bin = min(u32(abs(p.y - fitted.x * p.x - fitted.y) / ${SHEET_DEPTH_BIN}), ${SHEET_DEPTH_BINS - 1}u);
        atomicAdd(&depthHistogram[bin], 1u);
    }
    workgroupBarrier();
    if (lix == 0u) {
        var total = 0u;
        for (var b = 0u; b < ${SHEET_DEPTH_BINS}u; b++) { total += atomicLoad(&depthHistogram[b]); }
        var below = 0u;
        var median = ${SHEET_DEPTH_BINS - 1}u;
        for (var b = 0u; b < ${SHEET_DEPTH_BINS}u; b++) {
            below += atomicLoad(&depthHistogram[b]);
            if (2u * below >= total) { median = b; break; }
        }
        let n = depthPartials[0][0];
        let mv = depthPartials[0][1] / max(n, 1.0);
        valid = n >= ${SHEET_FIT_MIN}.0 && depthPartials[0][2] / max(n, 1.0) - mv * mv + ridge > 1e-5;
        depthSpreadShared = select(-1.0, 1.4826 * (f32(median) + 0.5) * ${SHEET_DEPTH_BIN}, valid);
    }
}
if (lix == 0u) {
    sheetDepthTiles[tile] = vec4f(depthLineShared, depthSpreadShared, select(0.0, 1.0, valid));
}`;

/**
 * Po kaflach, jeden wątek: puste kafle dostają średnią sąsiadów (4) z kafli dopasowanych albo wypełnionych w poprzednich
 * rundach (w = runda + 2), rozrzut rzutu to mediana rozrzutów dopasowanych kafli (bez nich −1, test się nie włącza), a
 * nachylenie rzutu mediana ich nachyleń (wzorzec drugiego przebiegu kafli; bez nich 0).
 */
const SHEET_DEPTH_FINALIZE = /* wgsl */ `
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    let base = k * ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u;
    for (var round = 0u; round < ${SHEET_DEPTH_TILES}u; round++) {
        for (var i = 0u; i < ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u; i++) {
            if (sheetDepthTiles[base + i].w != 0.0) { continue; }
            let x = i32(i % ${SHEET_DEPTH_TILES}u);
            let y = i32(i / ${SHEET_DEPTH_TILES}u);
            var sum = vec2f(0.0);
            var n = 0.0;
            for (var d = 0u; d < 4u; d++) {
                let o = select(vec2i(0, select(-1, 1, d == 3u)), vec2i(select(-1, 1, d == 1u), 0), d < 2u);
                let q = vec2i(x, y) + o;
                if (any(q < vec2i(0)) || any(q >= vec2i(${SHEET_DEPTH_TILES}))) { continue; }
                let w = sheetDepthTiles[base + u32(q.y) * ${SHEET_DEPTH_TILES}u + u32(q.x)].w;
                if (w == 0.0 || w > f32(round) + 1.0) { continue; }
                sum += sheetDepthTiles[base + u32(q.y) * ${SHEET_DEPTH_TILES}u + u32(q.x)].xy;
                n += 1.0;
            }
            if (n > 0.0) { sheetDepthTiles[base + i] = vec4f(sum / n, -1.0, f32(round) + 2.0); }
        }
    }
    var fitted = 0u;
    for (var i = 0u; i < ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u; i++) { if (sheetDepthTiles[base + i].w == 1.0) { fitted++; } }
    var median = -1.0;
    var slope = 0.0;
    for (var i = 0u; i < ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u; i++) {
        let t = sheetDepthTiles[base + i];
        if (t.w != 1.0) { continue; }
        var below = 0u;
        var steeper = 0u;
        for (var j = 0u; j < ${SHEET_DEPTH_TILES * SHEET_DEPTH_TILES}u; j++) {
            let u = sheetDepthTiles[base + j];
            if (u.w != 1.0) { continue; }
            if (u.z < t.z || (u.z == t.z && j < i)) { below++; }
            if (u.x < t.x || (u.x == t.x && j < i)) { steeper++; }
        }
        if (below == fitted / 2u) { median = t.z; }
        if (steeper == fitted / 2u) { slope = t.x; }
    }
    sheetFit.depthSpread[k] = median;
    sheetFit.depthSlope[k] = slope;
}`;

/**
 * Szew barw na brzegu rzutu. Tekstura celu po dopasowaniu (`sheetFit`, jedno przekształcenie na całą teksturę) ma
 * lokalnie inny ton niż obraz: skóra Trellisa jaśniejsza i bardziej różowa niż skóra obrazu w cieniu przy włosach, więc
 * tam, gdzie rzut gaśnie (pod uchem, na żuchwie), widać plamę. Siatka SEAM_RES³ na [−SHEET_EXTENT, SHEET_EXTENT]³:
 * w punktach folii, które rzut pokrywa (środki trójkątów, jak dopasowanie barw), różnica obraz − dopasowana tekstura
 * (`seamSample`, sumy w stałym przecinku SEAM_ONE z przesunięciem o 1), średnia w komórce (`seamResolve`), potem
 * SEAM_ROUNDS rund fali (`seamDiffuse`, ping-pong): pusta komórka z wypełnionym sąsiadem bierze średnią wypełnionych
 * sąsiadów i odległość o 1 większą od najmniejszej z nich, wypełniona uśrednia się z wypełnionymi sąsiadami (komórki z
 * pomiarem stałe). Folia dodaje różnicę do tekstury celu z zanikiem exp(−(odległość / SEAM_REACH)²) (`seamOffset`,
 * trójliniowo). Rozlewanie Jacobiego z zanikiem w całej siatce rozcieńczało różnicę pustymi komórkami powietrza: w komórce
 * na brzegu rzutu zostawała ⅓, komórkę dalej 1/10.
 */
export const SEAM_RES = 64;
const SEAM_ONE = 1024;
const SEAM_ROUNDS = 24;
const SEAM_REACH = 12;

const SEAM_CELL = /* wgsl */ `
fn seamCell(p: vec3f) -> vec3f {
    return (p / ${2 * SHEET_EXTENT} + 0.5) * ${SEAM_RES}.0;
}

fn seamIndex(c: vec3i) -> u32 {
    return u32((c.z * ${SEAM_RES} + c.y) * ${SEAM_RES} + c.x);
}`;

const SEAM_SAMPLE = /* wgsl */ `
if (gid.x >= atomicLoad(&counts.triCount)) { return; }
let t = tris[gid.x];
let p = (verts[t.a].pos + verts[t.b].pos + verts[t.c].pos) / 3.0;
let normal = normalize(cross(verts[t.b].pos - verts[t.a].pos, verts[t.c].pos - verts[t.a].pos));
let texel = targetProjected(p, normal);
if (texel.a == 0.0) { return; }
let fitted = clamp(sheetFit.offset + sheetFit.scale * texel.rgb, vec3f(0.0), vec3f(1.0));
for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
    if (sheetViews[k].fadeY.y > sheetViews[k].fadeY.x) { continue; }
    let sheet = sheetSample(k, p, sheetMajority(sheetTriAccept[4u * gid.x][k]));
    if (sheet.a * sheetCover(k, p, normal) < 0.5) { continue; }
    let c = clamp(vec3i(floor(seamCell(p))), vec3i(0), vec3i(${SEAM_RES - 1}));
    let i = 4u * seamIndex(c);
    let d = clamp(sheet.rgb - fitted, vec3f(-1.0), vec3f(1.0)) + 1.0;
    atomicAdd(&seamSums[i], u32(round(d.x * ${SEAM_ONE}.0)));
    atomicAdd(&seamSums[i + 1u], u32(round(d.y * ${SEAM_ONE}.0)));
    atomicAdd(&seamSums[i + 2u], u32(round(d.z * ${SEAM_ONE}.0)));
    atomicAdd(&seamSums[i + 3u], 1u);
    return;
}`;

const SEAM_RESOLVE = /* wgsl */ `
if (any(gid >= vec3u(${SEAM_RES}u))) { return; }
let i = seamIndex(vec3i(gid));
let n = atomicLoad(&seamSums[4u * i + 3u]);
var v = vec4f(0.0, 0.0, 0.0, -1.0);
if (n > 0u) {
    let sum = vec3f(f32(atomicLoad(&seamSums[4u * i])), f32(atomicLoad(&seamSums[4u * i + 1u])), f32(atomicLoad(&seamSums[4u * i + 2u])));
    v = vec4f(sum / (f32(n) * ${SEAM_ONE}.0) - 1.0, 0.0);
}
seamDst[i] = v;
seamSrcInit[i] = v;
for (var j = 0u; j < 4u; j++) { atomicStore(&seamSums[4u * i + j], 0u); }`;

const SEAM_DIFFUSE = /* wgsl */ `
if (any(gid >= vec3u(${SEAM_RES}u))) { return; }
let c = vec3i(gid);
let i = seamIndex(c);
let own = seamSrc[i];
// w: odległość od komórki z pomiarem w krokach (0 pomiar, < 0 jeszcze nieosiągnięta).
if (own.w == 0.0) {
    seamDst[i] = own;
    return;
}
var sum = vec3f(0.0);
var count = 0.0;
var near = 1e9;
for (var n = 0u; n < 6u; n++) {
    let o = select(vec3i(0), select(vec3i(-1), vec3i(1), n % 2u == 0u), vec3<bool>(n / 2u == 0u, n / 2u == 1u, n / 2u == 2u));
    let q = c + o;
    if (any(q < vec3i(0)) || any(q >= vec3i(${SEAM_RES}))) { continue; }
    let v = seamSrc[seamIndex(q)];
    if (v.w < 0.0) { continue; }
    sum += v.xyz;
    count += 1.0;
    near = min(near, v.w);
}
if (count == 0.0) {
    seamDst[i] = own;
    return;
}
if (own.w < 0.0) {
    seamDst[i] = vec4f(sum / count, near + 1.0);
    return;
}
seamDst[i] = vec4f((own.xyz + sum) / (count + 1.0), min(own.w, near + 1.0));`;

const SEAM_OFFSET = /* wgsl */ `
/** Różnica obraz − dopasowana tekstura celu w punkcie (trójliniowo z siatki szwu). */
fn seamOffset(p: vec3f) -> vec3f {
    let f = seamCell(p) - 0.5;
    let base = vec3i(floor(f));
    let t = f - floor(f);
    var sum = vec3f(0.0);
    for (var k = 0u; k < 8u; k++) {
        let o = vec3i(vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u));
        let c = clamp(base + o, vec3i(0), vec3i(${SEAM_RES - 1}));
        let w = mix(1.0 - t, t, vec3f(o));
        let v = seam[seamIndex(c)];
        if (v.w < 0.0) { continue; }
        sum += w.x * w.y * w.z * exp(-(v.w / ${SEAM_REACH}.0) * (v.w / ${SEAM_REACH}.0)) * v.xyz;
    }
    return sum;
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
    var front = vec4f(0.0);
    var weight = 0.0;
    var cover = 0.0;
    for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
        // Zgoda z narożników trójkąta interpolowana barycentrycznie (\`sheetTriAccept\`, narożniki).
        let corner = 4u * tri.x + 1u;
        let accept = bary.x * sheetTriAccept[corner][k] + bary.y * sheetTriAccept[corner + 1u][k] + bary.z * sheetTriAccept[corner + 2u][k];
        let sheet = sheetSample(k, world, sheetMajority(accept));
        if (sheet.a == 0.0) { continue; }
        let c = sheetFacing(k, world, normal);
        // Przód (+Z) przejmuje kolor tylko tam, gdzie jest widoczny i nie jest ślizgowy.
        // Waga zawiera maskę i zgodę głębi, więc odrzucony przód nie wygasza profilu.
        let confidence = smoothstep(${SHEET_COVER_LO}, ${SHEET_COVER_HI}, c) * sheet.a;
        if (sheetViews[k].forward.z < -0.8) {
            if (confidence > front.a) { front = vec4f(sheet.rgb, confidence); }
        }
        let w = c * c * sheet.a;
        sum += w * sheet.rgb;
        weight += w;
        cover = max(cover, confidence);
    }
    let texel = targetProjected(world, normal);
    // Tekstura celu w barwach rzutu: dopasowanie na całą teksturę i różnica przy brzegu rzutu (szew).
    let fitted = clamp(sheetFit.offset + sheetFit.scale * texel.rgb + seamOffset(world), vec3f(0.0), vec3f(1.0));
    let surface = select(vec3f(0.72, 0.74, 0.78), fitted, camera.appearance != ${COLOR.gray}u && texel.a > 0.0);
    let projected = mix(sum / max(weight, 1e-6), front.rgb, camera.frontPriority * front.a);
    base = mix(surface, projected, select(0.0, cover, weight > 0.0));
    alpha = 1.0;
}
if (camera.foilSource == ${FOIL.model}u) {
    // Kolor celu bez arkusza i bez dopasowania barw.
    let texel = targetProjected(world, normal);
    base = select(vec3f(0.72, 0.74, 0.78), texel.rgb, camera.appearance != ${COLOR.gray}u && texel.a > 0.0);
    alpha = 1.0;
}
if (camera.foilSource == ${FOIL.depth}u) {
    // Niezgodność głębi rzutu ze znakiem (\`depthColor\`) na piksel: czerwony obraz bliżej niż cel, niebieski dalej, pełny od
    // dwóch tolerancji (rzut wyłączony od 1.5, w trybie sheet decyduje większość trójkąta); z kilku rzutów ta o największej
    // wartości bezwzględnej; szary bez rzutu.
    var signed = 0.0;
    var covered = false;
    for (var k = 0u; k < ${SHEET_VIEWS}u; k++) {
        // Na piksel, bez decyzji trójkąta: zasłonięty punkt pokazuje własną niezgodność (\`sheetBehind\`), bez głębi obrazu
        // poza rzutem. Krycie wycinka bez bramki zasłonięcia, żeby było widać niezgodność także tam, gdzie rzut gaśnie.
        let source = sheetSource(k, world);
        let occluded = sheetOccluded(k, world, source);
        let behind = select(0.0, sheetBehind(k, world, source), occluded);
        if (sheetViews[k].enabled == 0u || behind > 1e8 || sheetTexel(k, source).a * sheetCover(k, world, normal) * sheetRegion(k, world) < 0.5) { continue; }
        let own = select(sheetDepthSigned(k, sheetUv(k, source), seenFacing(k, source)), behind, occluded);
        signed = widerResidual(signed, own);
        covered = true;
    }
    base = select(vec3f(0.55, 0.58, 0.62), depthColor(signed), covered);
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
let wire = select(0.0, (1.0 - smoothstep(0.0, 1.2, min(px.x, min(px.y, px.z)))) * smoothstep(4.0, 12.0, 1.0 / max(fw.x, max(fw.y, fw.z))), camera.wire != 0u);`;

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
out.color = vec3f(0.72, 0.74, 0.78);
out.uv = vec2f(0.0);
if (camera.colorSource == ${COLOR.vertex}u) { out.color = targetRgb(ids[k]); }
if (camera.colorSource == ${COLOR.texture}u) { out.uv = targetUv(ids[k]); }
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

/** Folia w trybach wyświetlania: dodatkowo indeks trójkąta folii (zgoda głębi na trójkąt, `sheetTriAccept`) i maska `held` (`invMass == 0`). */
const FOIL_VERTEX_TRI = /* wgsl */ `${FOIL_VERTEX}
let heldMask = u32(verts[tri.a].invMass <= 0.0) | (u32(verts[tri.b].invMass <= 0.0) << 1u) | (u32(verts[tri.c].invMass <= 0.0) << 2u);
out.tri = vec2u(vertexIndex / 3u, heldMask);`;

/**
 * Wypiekanie barw folii do atlasu eksportu (`bake`): siatka atlasu (`bakeVerts`: pozycja, potem UV, na wierzchołek;
 * `bakeIndices`) rysowana w przestrzeni UV, a fragment liczy kolor tym samym kodem co tryb folii (`SHEET_COLOR`), bez
 * cieniowania i siatki. Normalna z pochodnych pozycji świata jak przy rysowaniu folii.
 */
const BAKE_VERTEX = /* wgsl */ `
let index = bakeIndices[vertexIndex];
let world = bakeVerts[2u * index].xyz;
let uv = bakeVerts[2u * index + 1u].xy;
out.position = vec4f(2.0 * uv.x - 1.0, 1.0 - 2.0 * uv.y, 0.5, 1.0);
out.world = world;
let corner = vertexIndex % 3u;
out.bary = vec3f(f32(corner == 0u), f32(corner == 1u), f32(corner == 2u));
out.tri = vec2u(vertexIndex / 3u, 0u);`;

const BAKE_FRAGMENT = /* wgsl */ `
let normal = normalize(cross(dpdx(world), dpdy(world)));
var base = vec3f(0.55, 0.62, 0.7);
var alpha = 1.0;
${SHEET_COLOR}
out.color = vec4f(base, 1.0);`;

/** Połowa boku podglądu płaszczyzny odcięcia: model leży w [-1, 1]³. */
const PREVIEW_EXTENT = 1.05;
/** Podgląd płaszczyzny odcięcia (`RenderCamera.previewNormal`, osiowa): kwadrat w płaszczyźnie, ramka i wypełnienie. */
const PREVIEW_VERTEX = /* wgsl */ `
let corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
let c = corners[vertexIndex] * ${PREVIEW_EXTENT};
let n = camera.previewNormal;
let u = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.5);
let v = cross(n, u);
let world = n * camera.previewOffset + u * c.x + v * c.y;
let viewProj = mat4x4f(camera.viewProj[0], camera.viewProj[1], camera.viewProj[2], camera.viewProj[3]);
out.position = select(vec4f(2.0, 2.0, 2.0, 1.0), viewProj * vec4f(world, 1.0), dot(n, n) > 0.0);
out.uv = c;`;
const PREVIEW_FRAGMENT = /* wgsl */ `
let edge = ${PREVIEW_EXTENT} - max(abs(uv.x), abs(uv.y));
let frame = 1.0 - smoothstep(0.0, 2.0 * fwidth(edge), edge);
out.color = vec4f(1.0, 0.55, 0.1, 0.15 + 0.7 * frame);`;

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
if (camera.foilSource == ${FOIL.held}u) {
    let h = bary.x * f32(tri.y & 1u) + bary.y * f32((tri.y >> 1u) & 1u) + bary.z * f32((tri.y >> 2u) & 1u);
    base = mix(vec3f(0.45, 0.52, 0.62), vec3f(1.0, 0.42, 0.12), h);
    alpha = 1.0;
}
${SHEET_COLOR}
var shaded = base * (0.45 + 0.55 * abs(dot(normal, toEye)));
if (camera.unlitSheet != 0u && camera.foilSource == ${FOIL.sheet}u) { shaded = base; }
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
export const FOIL_DISPLAYS = ["glass", "solid", "sheet", "depth", "model", "check", "cover", "held", "hidden"] as const;
export type FoilDisplay = (typeof FOIL_DISPLAYS)[number];

/** Stan widoku, który renderer czyta w każdej klatce. */
export interface View {
  active: ObjectName;
  mode: SelectMode;
  target: TargetDisplay;
  foil: FoilDisplay;
  wire: boolean;
}

export class Renderer {
  /** Szew barw na brzegu rzutu (`SEAM_*`); wyłączony tylko do porównań. */
  seam = true;
  readonly view: View = { active: "target", mode: 1, target: "appearance", foil: "glass", wire: true };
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
  /** Mapy celu z kamer wzdłuż osi (`targetProjected`) trzeba narysować po wgraniu tekstury celu. */
  private targetViewsDirty = false;
  /** Płaszczyzna odcięcia ustawiona w panelu, a jeszcze nie zbudowana; null bez podglądu. */
  private preview: CutPlane | null = null;
  /** Widoki wgranego arkusza z flagą głębi z `setSheet` (bez głębi obrazu 0). */
  private sheetViewRecords: SheetViewRecord[] = [];
  private headProfiles = true;
  frontPriority = 0;
  unlitSheet = false;
  /** Środek przejścia `fadeY` boków głowy w Y modelu (szerokość z arkusza); null bierze `fadeY` z arkusza. */
  private profileFrom: number | null = null;
  /** Rzut porównuje głębię obrazu z celem (`SheetView.depth`); wyłączony rzuca arkusz na powierzchnię bez tej zgody. */
  private depthAware = true;
  /** Tolerancja testu głębi w rozrzutach dopasowania (`depthTolerance`). */
  private depthTolerance = SHEET_DEPTH_TOLERANCE;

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
      seam: {
        sample: ReturnType<Sandblaster<typeof $.t>["compute"]>;
        resolve: ReturnType<Sandblaster<typeof $.t>["compute"]>;
        diffuse: ReturnType<Sandblaster<typeof $.t>["compute"]>[];
        grid: { workgroups: [number, number, number] };
        clear: ReturnType<Sandblaster<typeof $.t>["buffer"]>[];
      };
      depthTile: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      depthTilePrior: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      triAccept: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      corners: { clear: ReturnType<Sandblaster<typeof $.t>["compute"]>; accept: ReturnType<Sandblaster<typeof $.t>["compute"]>; write: ReturnType<Sandblaster<typeof $.t>["compute"]> };
      depthFinalize: ReturnType<Sandblaster<typeof $.t>["compute"]>;
      depthTiles: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      imageDepth: ReturnType<Sandblaster<typeof $.t>["texture"]>;
      triDispatch: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      fit: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      views: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      texture: ReturnType<Sandblaster<typeof $.t>["texture"]>;
      depth: ReturnType<Sandblaster<typeof $.t>["texture"]>;
    },
    private readonly camera: ReturnType<Sandblaster<typeof $.t>["buffer"]>,
    private readonly surface: {
      data: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      texture: ReturnType<Sandblaster<typeof $.t>["texture"]>;
      views: {
        program: ReturnType<Sandblaster<typeof $.t>["render"]>;
        filter: ReturnType<Sandblaster<typeof $.t>["compute"]>;
        depth: ReturnType<Sandblaster<typeof $.t>["texture"]>;
        raw: ReturnType<Sandblaster<typeof $.t>["texture"]>;
      };
    },
    private readonly baking: {
      program: ReturnType<Sandblaster<typeof $.t>["render"]>;
      verts: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
      indices: ReturnType<Sandblaster<typeof $.t>["buffer"]>;
    },
    private readonly previewProgram: ReturnType<Sandblaster<typeof $.t>["render"]>,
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
    const targetData = engine.buffer(engine.type("u32"), { label: "targetData", count: 2 * LIMITS.MAX_TARGET_VERTS });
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

    // Mapy głębokości i koloru celu z kamer wzdłuż osi (`targetProjected`), rysowane przy wgraniu tekstury celu; kolor
    // po odplamianiu (`TARGET_VIEW_FILTER`) w `targetViewColor`.
    const targetViewDepth = engine.texture({
      label: "targetViewDepth",
      size: [TARGET_VIEW_SIZE, TARGET_VIEW_SIZE, TARGET_VIEWS],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const targetViewRaw = engine.texture({
      label: "targetViewRaw",
      size: [TARGET_VIEW_SIZE, TARGET_VIEW_SIZE, TARGET_VIEWS],
      format: "rgba8unorm",
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const targetViewColor = engine.texture({
      label: "targetViewColor",
      size: [TARGET_VIEW_SIZE, TARGET_VIEW_SIZE, TARGET_VIEWS],
      format: "rgba8unorm",
      usage: 0,
    });
    const targetViewFilter = engine.compute({
      label: "targetViewFilter",
      resources: {
        targetViewDepth: { resource: targetViewDepth, texture: { sampleType: "depth", viewDimension: "2d-array" }, view: { dimension: "2d-array" } },
        targetViewRaw: { resource: targetViewRaw, texture: { sampleType: "float", viewDimension: "2d-array" }, view: { dimension: "2d-array" } },
        targetViewColor: { resource: targetViewColor, texture: { storageTexture: { access: "write-only", format: "rgba8unorm", viewDimension: "2d-array" } }, view: { dimension: "2d-array" } },
      },
      compute: { entryPoint: "targetViewFilter", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: [TARGET_VIEW_FILTER_GROUP, TARGET_VIEW_FILTER_GROUP, 1], code: TARGET_VIEW_FILTER },
    });
    const targetViewVaryings = engine.type({ position: "builtin_position", color: "location3_vec3f", uv: "location4_vec2f" });
    const targetViewProgram = engine.render({
      label: "targetViews",
      includes: [TARGET_VIEW_AXES, TARGET_ATTRIBUTE],
      resources: {
        camera: { resource: camera, buffer: { type: "uniform" } },
        targetVerts: { resource: targetVerts, buffer: { type: "read-only-storage" } },
        targetTris: { resource: targetTris, buffer: { type: "read-only-storage" } },
        targetData: { resource: targetData, buffer: { type: "read-only-storage" } },
        baseColor,
        baseSampler,
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index", instanceIndex: "instance_index" }), returns: targetViewVaryings, code: TARGET_VIEW_VERTEX },
      fragment: {
        params: targetViewVaryings,
        returns: engine.type({ color: "location0_vec4f" }),
        code: `let texel = textureSample(baseColor, baseSampler, uv).rgb;\nout.color = vec4f(select(color, texel, camera.appearance == ${COLOR.texture}u), 1.0);`,
        targets: [{ format: "rgba8unorm" }],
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
      targetData: { resource: targetData, buffer: { type: "read-only-storage" } },
      baseColor,
      baseSampler,
      targetViewDepth: { resource: targetViewDepth, texture: { sampleType: "depth", viewDimension: "2d-array" }, view: { dimension: "2d-array" } },
      targetViewColor: { resource: targetViewColor, texture: { sampleType: "float", viewDimension: "2d-array" }, view: { dimension: "2d-array" } },
    } as const;
    const sheetFit = engine.buffer(engine.type("SheetFit"), { label: "sheetFit", readback: true });
    // Proste głębi obrazu na kafel: (a, b, rozrzut, w), w = 1 dopasowany, > 1 wypełniony od sąsiadów, 0 pusty.
    const sheetDepthTiles = engine.buffer(engine.type("vec4f"), { label: "sheetDepthTiles", count: SHEET_VIEWS * SHEET_DEPTH_TILES * SHEET_DEPTH_TILES, readback: true });
    const sheet = {
      sheetViews: { resource: sheetViews, buffer: { type: "read-only-storage" } },
      sheetTexture,
      sheetSampler,
      sheetSeen: { resource: sheetSeen, texture: { sampleType: "depth", viewDimension: "2d-array" }, view: { dimension: "2d-array" } },
      sheetImageDepth: { resource: sheetImageDepth, texture: { sampleType: "unfilterable-float" } },
      sheetFit: { resource: sheetFit, buffer: { type: "uniform" } },
      sheetDepthTiles: { resource: sheetDepthTiles, buffer: { type: "read-only-storage" } },
    } as const;
    // Sumy dopasowania barw.
    const sheetFitSums = engine.buffer(engine.type("au32"), { label: "sheetFitSums", count: SHEET_FIT_SUMS });
    const counts = engine.buffer(engine.type("Counts"), { label: "counts", buffer: resources.counts.gpu });
    const triDispatch = engine.buffer(engine.type("DispatchArgs"), { label: "triDispatch", buffer: resources.triDispatch.gpu });
    // Zgoda głębi na trójkąt folii i rzut (`SHEET_TRI_ACCEPT`).
    const sheetTriAccept = engine.buffer(engine.type("vec4f"), { label: "sheetTriAccept", count: 4 * resources.tris.compiledInfo.count });
    const triAccept = { sheetTriAccept: { resource: sheetTriAccept, buffer: { type: "read-only-storage" } } } as const;
    const triAcceptPass = engine.compute({
      label: "sheetTriAccept",
      includes: [TARGET_POINT, SHEET_SAMPLE],
      resources: {
        counts,
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        ...surface,
        ...sheet,
        sheetViews: { resource: sheetViews, buffer: { type: "uniform" } },
        sheetTriAccept,
      },
      compute: { entryPoint: "sheetTriAcceptPass", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SHEET_TRI_ACCEPT },
    });
    // Zgoda w wierzchołkach i narożnikach trójkątów (`SHEET_VERT_ACCEPT`, `SHEET_CORNERS`).
    const sheetVertAccept = engine.buffer(engine.type("au32"), { label: "sheetVertAccept", count: SHEET_VERT_STRIDE * resources.verts.compiledInfo.count });
    const vertClear = engine.compute({
      label: "sheetVertClear",
      resources: { counts, sheetVertAccept },
      compute: { entryPoint: "sheetVertClearPass", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SHEET_VERT_CLEAR },
    });
    const vertAccept = engine.compute({
      label: "sheetVertAccept",
      resources: { counts, tris: { resource: tris, buffer: { type: "read-only-storage" } }, ...triAccept, sheetVertAccept },
      compute: { entryPoint: "sheetVertAcceptPass", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SHEET_VERT_ACCEPT },
    });
    const corners = engine.compute({
      label: "sheetCorners",
      resources: { counts, tris: { resource: tris, buffer: { type: "read-only-storage" } }, sheetVertAccept, sheetTriAccept },
      compute: { entryPoint: "sheetCornersPass", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SHEET_CORNERS },
    });
    const fitSample = engine.compute({
      label: "sheetFitSample",
      includes: [TARGET_POINT, TARGET_TEXEL, TARGET_VIEW_AXES, TARGET_PROJECTED, SHEET_SAMPLE],
      resources: {
        camera: { resource: camera, buffer: { type: "uniform" } },
        counts,
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        ...surface,
        ...sheet,
        // Uniform zamiast storage: program ma już 8 buforów storage (domyślny limit).
        sheetViews: { resource: sheetViews, buffer: { type: "uniform" } },
        sheetFitSums,
        ...triAccept,
      },
      compute: { entryPoint: "sheetFitSample", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SHEET_FIT_SAMPLE },
    });
    // Szew: sumy różnic na komórkę, siatka w dwóch buforach (ping-pong rund rozlewania, wynik w seamA).
    const seamSums = engine.buffer(engine.type("au32"), { label: "seamSums", count: 4 * SEAM_RES ** 3 });
    const seamA = engine.buffer(engine.type("vec4f"), { label: "seamA", count: SEAM_RES ** 3 });
    const seamB = engine.buffer(engine.type("vec4f"), { label: "seamB", count: SEAM_RES ** 3 });
    const seamSample = engine.compute({
      label: "seamSample",
      includes: [TARGET_POINT, TARGET_TEXEL, TARGET_VIEW_AXES, TARGET_PROJECTED, SHEET_SAMPLE, SEAM_CELL],
      resources: {
        camera: { resource: camera, buffer: { type: "uniform" } },
        counts,
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        ...surface,
        ...sheet,
        sheetViews: { resource: sheetViews, buffer: { type: "uniform" } },
        seamSums,
        ...triAccept,
      },
      compute: { entryPoint: "seamSample", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 64, code: SEAM_SAMPLE },
    });
    const seamGrid = { workgroups: [SEAM_RES / 4, SEAM_RES / 4, SEAM_RES / 4] as [number, number, number] };
    const seamResolve = engine.compute({
      label: "seamResolve",
      includes: [SEAM_CELL],
      resources: { seamSums, seamDst: seamA, seamSrcInit: seamB },
      compute: { entryPoint: "seamResolve", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: [4, 4, 4], code: SEAM_RESOLVE },
    });
    const seamDiffuse = [
      engine.compute({
        label: "seamDiffuseAB",
        includes: [SEAM_CELL],
        resources: { seamSrc: { resource: seamA, buffer: { type: "read-only-storage" } }, seamDst: seamB },
        compute: { entryPoint: "seamDiffuseAB", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: [4, 4, 4], code: SEAM_DIFFUSE },
      }),
      engine.compute({
        label: "seamDiffuseBA",
        includes: [SEAM_CELL],
        resources: { seamSrc: { resource: seamB, buffer: { type: "read-only-storage" } }, seamDst: seamA },
        compute: { entryPoint: "seamDiffuseBA", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: [4, 4, 4], code: SEAM_DIFFUSE },
      }),
    ];
    const fitFinalize = engine.compute({
      label: "sheetFitFinalize",
      resources: { sheetFitSums, sheetFit },
      compute: { entryPoint: "sheetFitFinalize", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 1, code: SHEET_FIT_FINALIZE },
    });
    // Dwa przebiegi kafli: bez wzorca i z nachyleniem ściąganym ku medianie z pierwszego (`sheetDepthTile`).
    const depthTileFor = (prior: boolean) => engine.compute({
      label: prior ? "sheetDepthTilePrior" : "sheetDepthTile",
      includes: [TARGET_POINT, SHEET_SAMPLE, SHEET_DEPTH_SAMPLE, SHEET_DEPTH_SHARED],
      resources: {
        params: surface.params,
        nearTri: surface.nearTri,
        targetVerts: surface.targetVerts,
        targetTris: surface.targetTris,
        ...sheet,
        sheetDepthTiles,
      },
      compute: { entryPoint: prior ? "sheetDepthTilePrior" : "sheetDepthTile", params: engine.type({ gid: "global_invocation_id", lix: "local_invocation_index" }), workgroupSize: SHEET_DEPTH_GROUP, code: sheetDepthTile(prior) },
    });
    const [depthTile, depthTilePrior] = [depthTileFor(false), depthTileFor(true)];
    const depthFinalize = engine.compute({
      label: "sheetDepthFinalize",
      resources: { sheetDepthTiles, sheetFit },
      compute: { entryPoint: "sheetDepthFinalize", params: engine.type({ gid: "global_invocation_id" }), workgroupSize: 1, code: SHEET_DEPTH_FINALIZE },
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
      includes: [PALETTE_WGSL, HIGHLIGHT, TARGET_ATTRIBUTE],
      resources: {
        targetVerts: { resource: targetVerts, buffer: { type: "read-only-storage" } },
        targetTris: { resource: targetTris, buffer: { type: "read-only-storage" } },
        params: { resource: params, buffer: { type: "uniform" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
        targetData: { resource: targetData, buffer: { type: "read-only-storage" } },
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
      tri: "flat3_vec2u",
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
      includes: [PALETTE_WGSL, TARGET_POINT, TARGET_TEXEL, TARGET_VIEW_AXES, TARGET_PROJECTED, SHEET_SAMPLE, HIGHLIGHT, SEAM_CELL, SEAM_OFFSET],
      resources: {
        verts: { resource: verts, buffer: { type: "read-only-storage" } },
        tris: { resource: tris, buffer: { type: "read-only-storage" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
        ...surface,
        ...sheet,
        ...triAccept,
        seam: { resource: seamA, buffer: { type: "read-only-storage" } },
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: pickVaryings, code: FOIL_VERTEX_TRI },
      fragment: {
        params: pickVaryings,
        returns: engine.type({ color: "location0_vec4f" }),
        code: FOIL_FRAGMENT,
        targets: [{ blend }],
      },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });

    // Atlas eksportu: do 2 · MAX_VERTS wierzchołków (szwy atlasu rozcinają wierzchołki folii), indeksy trójkątów folii.
    const bakeVerts = engine.buffer(engine.type("vec4f"), { label: "bakeVerts", count: 4 * LIMITS.MAX_VERTS });
    const bakeIndices = engine.buffer(engine.type("u32"), { label: "bakeIndices", count: 3 * LIMITS.MAX_TRIS });
    const bakeVaryings = engine.type({ position: "builtin_position", bary: "location0_vec3f", world: "location1_vec3f", tri: "flat3_vec2u" });
    const bake = engine.render({
      label: "bake",
      includes: [PALETTE_WGSL, TARGET_POINT, TARGET_TEXEL, TARGET_VIEW_AXES, TARGET_PROJECTED, SHEET_SAMPLE, SEAM_CELL, SEAM_OFFSET],
      resources: {
        bakeVerts: { resource: bakeVerts, buffer: { type: "read-only-storage" } },
        bakeIndices: { resource: bakeIndices, buffer: { type: "read-only-storage" } },
        camera: { resource: camera, buffer: { type: "uniform" } },
        ...surface,
        ...sheet,
        ...triAccept,
        seam: { resource: seamA, buffer: { type: "read-only-storage" } },
      },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: bakeVaryings, code: BAKE_VERTEX },
      fragment: { params: bakeVaryings, returns: engine.type({ color: "location0_vec4f" }), code: BAKE_FRAGMENT, targets: [{ format: "rgba8unorm" }] },
      primitive: { topology: "triangle-list" },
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

    const previewVaryings = engine.type({ position: "builtin_position", uv: "location4_vec2f" });
    const previewProgram = engine.render({
      label: "cutPreview",
      resources: { camera: { resource: camera, buffer: { type: "uniform" } } },
      vertex: { params: engine.type({ vertexIndex: "vertex_index" }), returns: previewVaryings, code: PREVIEW_VERTEX },
      fragment: { params: previewVaryings, returns: engine.type({ color: "location0_vec4f" }), code: PREVIEW_FRAGMENT, targets: [{ blend }] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
    });

    const report = await engine.compile({ device, ...(canvasFormat ? { canvasFormat } : {}) });
    if (report.status !== "ok") {
      const failure = report.programs.find((entry) => entry.status === "failed");
      const errors = failure && "errors" in failure ? (failure.errors ?? []).map((e) => `${e.lineNum}:${e.linePos} ${e.message}`) : [];
      throw new Error(`renderer failed to compile:\n${errors.join("\n")}`);
    }
    context?.configure({ device, format: engine.canvasFormat, alphaMode: "premultiplied" });
    const baking = { program: bake, verts: bakeVerts, indices: bakeIndices };
    const renderer = new Renderer(device, context, engine, program, { program: foil, check: foilCheckProgram, draw: resources.triDraw.gpu }, { target: targetPick, foil: foilPick }, { depthProgram: sheetDepth, fitSample, fitFinalize, seam: { sample: seamSample, resolve: seamResolve, diffuse: seamDiffuse, grid: seamGrid, clear: [seamA, seamB] }, depthTile, depthTilePrior, depthFinalize, triAccept: triAcceptPass, corners: { clear: vertClear, accept: vertAccept, write: corners }, depthTiles: sheetDepthTiles, imageDepth: sheetImageDepth, triDispatch, fit: sheetFit, views: sheetViews, texture: sheetTexture, depth: sheetSeen }, camera, { data: targetData, texture: baseColor, views: { program: targetViewProgram, filter: targetViewFilter, depth: targetViewDepth, raw: targetViewRaw } }, baking, previewProgram);
    renderer.writeSheetViews(Array.from({ length: SHEET_VIEWS }, () => DISABLED));
    return renderer;
  }

  private writeSheetViews(records: SheetViewRecord[]): void {
    const { views } = this.sheet;
    const stride = views.compiledInfo.physicalStride;
    const staging = new DataView(new ArrayBuffer(stride * SHEET_VIEWS));
    records.forEach((record, k) => views.encodeInto({ ...record, fadeY: record.fadeY ?? [0, 0] }, staging, k * stride));
    this.device.queue.writeBuffer(views.gpu, 0, staging.buffer);
  }

  /** Podgląd płaszczyzny odcięcia z panelu; null chowa. */
  setCutPreview(plane: CutPlane | null): void {
    this.preview = plane;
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
    this.uploadSheet(sheet.image, sheet.depth);
    this.sheetViewRecords = sheet.depth ? sheet.views : sheet.views.map((view) => ({ ...view, depth: 0 }));
    this.profileFrom = null;
    this.writeSheetViews(this.awareViews());
    this.sheetLoaded = true;
    this.sheetDirty = true;
  }

  /**
   * Inny obraz tego samego arkusza (oryginał sprzed wyrównania, `alignedFrom`) z jego głębią: rejestracje widoków,
   * profile i ustawienia rzutu zostają.
   */
  setSheetImage(image: ImageBitmap | { width: number; height: number; data: Uint8Array }, depth?: { width: number; height: number; data: Float32Array }): void {
    if (!this.sheetLoaded) return;
    this.uploadSheet(image, depth);
    this.sheetDirty = true;
  }

  /** Obraz arkusza do tekstury i głębia obrazu (bez niej 1 × 1); zmiana rozmiaru przebudowuje wiązania. */
  private uploadSheet(image: ImageBitmap | { width: number; height: number; data: Uint8Array }, imageDepthData?: { width: number; height: number; data: Float32Array }): void {
    const { texture } = this.sheet;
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
    const depth = imageDepthData ?? { width: 1, height: 1, data: new Float32Array(1) };
    const imageDepth = this.sheet.imageDepth;
    if (imageDepth.gpu.width !== depth.width || imageDepth.gpu.height !== depth.height) {
      imageDepth.resize([depth.width, depth.height]);
      this.engine.rebindResources();
    }
    this.device.queue.writeTexture({ texture: imageDepth.gpu }, depth.data, { bytesPerRow: 4 * depth.width }, [depth.width, depth.height]);
  }

  /** Nowe rejestracje rzutów wgranego arkusza (np. dopasowana poza) bez ponownego wgrywania obrazu; flaga głębi zostaje. */
  setSheetViews(views: SheetViewRecord[]): void {
    if (!this.sheetLoaded) return;
    this.sheetViewRecords = views.map((view, k) => ({ ...view, depth: this.sheetViewRecords[k]?.depth ?? 0 }));
    this.writeSheetViews(this.awareViews());
    this.sheetDirty = true;
  }

  /** Porównanie głębi obrazu z celem w rzucie arkusza; wyłączone działa jak arkusz bez głębi. */
  setDepthAware(value: boolean): void {
    this.depthAware = value;
    if (!this.sheetLoaded) return;
    this.writeSheetViews(this.awareViews());
    this.sheetDirty = true;
  }

  /** Tolerancja testu głębi w rozrzutach dopasowania; mniejsza gasi rzut przy mniejszej niezgodności. */
  setDepthTolerance(value: number): void {
    this.depthTolerance = value;
    if (!this.sheetLoaded) return;
    this.writeSheetViews(this.awareViews());
    this.sheetDirty = true;
  }

  /** Widoki do bufora: flaga głębi z `setSheet` zamieniona na tolerancję, 0 bez porównania. */
  private awareViews(): SheetViewRecord[] {
    const from = this.profileFrom;
    return this.sheetViewRecords.map((view) => ({
      ...view,
      enabled: view.fadeY && !this.headProfiles ? 0 : view.enabled,
      depth: this.depthAware && view.depth ? this.depthTolerance : 0,
      ...(view.fadeY && from !== null && { fadeY: [from - (view.fadeY[1] - view.fadeY[0]) / 2, from + (view.fadeY[1] - view.fadeY[0]) / 2] as [number, number] }),
    }));
  }

  setHeadProfiles(enabled: boolean): void {
    this.headProfiles = enabled;
    if (!this.sheetLoaded) return;
    this.writeSheetViews(this.awareViews());
    this.sheetDirty = true;
  }

  /** Dolny zasięg boków głowy: środek przejścia `fadeY` w Y modelu, null wraca do arkusza. `setSheet` go zeruje. */
  setProfileFrom(y: number | null): void {
    this.profileFrom = y;
    if (!this.sheetLoaded) return;
    this.writeSheetViews(this.awareViews());
    this.sheetDirty = true;
  }

  /** Przekształcenie tekstury celu do barw rzutów z ostatniego przeliczenia (pomiar w testach). */
  async readSheetFit(): Promise<{ scale: Vec3; offset: Vec3 }> {
    return (await this.sheet.fit.readback({ dropIfBusy: false })) as { scale: Vec3; offset: Vec3 };
  }

  /** Proste głębi obrazu na kafel z ostatniego przeliczenia: (a, b, rozrzut, w) na rzut i kafel (pomiar w testach). */
  async readDepthTiles(): Promise<number[][]> {
    return (await this.sheet.depthTiles.readback({ dropIfBusy: false })) as number[][];
  }

  /**
   * Barwy folii wypieczone do atlasu `mesh` (RGBA `width` × `height`, alfa 255 na wyspach): w barwach arkusza, gdy jest
   * wgrany, inaczej w teksturze celu, a bez niej szaro. Mapy arkusza muszą być przeliczone, czyli po `render` od
   * ostatniej zmiany folii albo arkusza.
   */
  async bake(mesh: { positions: Float32Array; uvs: Float32Array; indices: Uint32Array; width: number; height: number }): Promise<Uint8Array> {
    const n = mesh.positions.length / 3;
    if (2 * n > this.baking.verts.compiledInfo.count || mesh.indices.length > this.baking.indices.compiledInfo.count) {
      throw new Error(`atlas za duży do wypiekania: ${n} wierzchołków, ${mesh.indices.length / 3} trójkątów`);
    }
    const verts = new Float32Array(8 * n);
    for (let i = 0; i < n; i++) {
      verts.set(mesh.positions.subarray(3 * i, 3 * i + 3), 8 * i);
      verts.set(mesh.uvs.subarray(2 * i, 2 * i + 2), 8 * i + 4);
    }
    this.device.queue.writeBuffer(this.baking.verts.gpu, 0, verts);
    this.device.queue.writeBuffer(this.baking.indices.gpu, 0, mesh.indices);
    const source = this.sheetLoaded ? FOIL.sheet : this.colorSource !== COLOR.gray ? FOIL.model : FOIL.solid;
    this.camera.write({ viewProj: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], eye: [0, 0, 0], mode: 1, colorSource: this.colorSource, foilSource: source, appearance: this.colorSource, activeObject: OBJECT.foil, previewNormal: [0, 0, 0], previewOffset: 0, wire: 0, frontPriority: this.frontPriority, unlitSheet: 0 });
    const { width, height } = mesh;
    const target = this.device.createTexture({ size: [width, height], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const row = Math.ceil((4 * width) / 256) * 256;
    const buffer = this.device.createBuffer({ size: row * height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.engine.submit((encoder) => {
      encoder.render(
        { colorAttachments: [{ view: target.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" }] },
        (pass) => {
          pass.setPipeline(this.baking.program);
          pass.draw(mesh.indices.length);
        },
      );
      encoder.gpu.copyTextureToBuffer({ texture: target }, { buffer, bytesPerRow: row }, [width, height]);
    });
    await buffer.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(buffer.getMappedRange());
    const out = new Uint8Array(4 * width * height);
    for (let y = 0; y < height; y++) out.set(mapped.subarray(y * row, y * row + 4 * width), 4 * width * y);
    buffer.unmap();
    buffer.destroy();
    target.destroy();
    return out;
  }

  /** Arkusz jest wgrany dla bieżącego celu. */
  get hasSheet(): boolean {
    return this.sheetLoaded;
  }

  /** Tekstura, gdy model ma UV i obraz; inaczej kolory wierzchołków; inaczej szarość. */
  setAppearance({ colors, uvs, image }: Appearance): void {
    if (uvs && image) {
      this.device.queue.writeBuffer(this.surface.data.gpu, 0, uvs);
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
      this.targetViewsDirty = true;
    } else if (colors) {
      const { texture } = this.surface;
      if (texture.gpu.width !== 1 || texture.gpu.height !== 1) {
        texture.resize([1, 1]);
        this.engine.rebindResources();
      }
      this.device.queue.writeBuffer(this.surface.data.gpu, 0, colors);
      this.colorSource = COLOR.vertex;
      this.targetViewsDirty = true;
    } else {
      this.colorSource = COLOR.gray;
    }
  }

  draw(camera: OrbitCamera | SheetCamera, triCount: number): void {
    if (this.context) this.render(this.context.getCurrentTexture(), camera, triCount);
  }

  render(texture: GPUTexture, camera: OrbitCamera | SheetCamera, triCount: number): void {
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
    const foilSource = view.foil === "model" ? FOIL.model : view.foil === "cover" ? FOIL.cover : view.foil === "solid" ? FOIL.solid : view.foil === "held" ? FOIL.held : view.foil === "sheet" && this.sheetLoaded ? FOIL.sheet : view.foil === "depth" && this.sheetLoaded ? FOIL.depth : FOIL.glass;
    this.camera.write({
      viewProj: camera.viewProj(texture.width / texture.height),
      eye: camera.eye(),
      mode: view.mode,
      colorSource,
      foilSource,
      appearance: this.colorSource,
      activeObject: OBJECT[view.active],
      previewNormal: this.preview?.normal ?? [0, 0, 0],
      previewOffset: this.preview?.offset ?? 0,
      wire: view.wire ? 1 : 0,
      frontPriority: this.frontPriority,
      unlitSheet: this.unlitSheet ? 1 : 0,
    });
    const visible = { target: view.target !== "hidden" && triCount > 0, foil: view.foil !== "hidden" };
    const drawObject = (pass: { setPipeline(program: unknown): void; draw(count: number): void; drawIndirect(buffer: GPUBuffer, offset: number): void }, name: ObjectName, program: unknown) => {
      pass.setPipeline(program);
      if (name === "target") pass.draw(3 * triCount);
      else pass.drawIndirect(this.foil.draw, 0);
    };
    this.engine.submit((encoder) => {
      if (this.targetViewsDirty) {
        this.targetViewsDirty = false;
        const { views } = this.surface;
        for (let v = 0; v < TARGET_VIEWS; v++) {
          encoder.render(
            {
              colorAttachments: [{ view: views.raw.createView({ dimension: "2d", baseArrayLayer: v, arrayLayerCount: 1 }), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" }],
              depthStencilAttachment: {
                view: views.depth.createView({ dimension: "2d", baseArrayLayer: v, arrayLayerCount: 1 }),
                depthClearValue: 1,
                depthLoadOp: "clear",
                depthStoreOp: "store",
              },
            },
            (pass) => {
              pass.setPipeline(views.program);
              pass.draw(3 * triCount, 1, 0, v);
            },
          );
        }
        const groups = TARGET_VIEW_SIZE / TARGET_VIEW_FILTER_GROUP;
        encoder.compute({ label: "targetViewFilter" }, (pass) => pass.run(views.filter, { workgroups: [groups, groups, TARGET_VIEWS] }));
      }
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
          // Głębia obrazu do celu na kafel (grupa na kafel), wypełnienie pustych, rozrzut i mediana nachyleń, drugi przebieg
          // kafli z nachyleniem ściąganym ku tej medianie; barwy już z testem głębi.
          for (const tile of [this.sheet.depthTile, this.sheet.depthTilePrior]) {
            pass.run(tile, { workgroups: [SHEET_VIEWS * SHEET_DEPTH_TILES * SHEET_DEPTH_TILES, 1, 1] });
            pass.run(this.sheet.depthFinalize, { workgroups: [1, 1, 1] });
          }
          // Zgoda głębi na trójkąt folii: decyzja większości dla dopasowania barw, szwu, folii i wypiekania.
          pass.run(this.sheet.triAccept, { indirectBuffer: this.sheet.triDispatch });
          // Zgoda w narożnikach trójkątów do interpolacji w folii i wypiekaniu.
          pass.run(this.sheet.corners.clear, { workgroups: [Math.ceil(LIMITS.MAX_VERTS / 64), 1, 1] });
          pass.run(this.sheet.corners.accept, { indirectBuffer: this.sheet.triDispatch });
          pass.run(this.sheet.corners.write, { indirectBuffer: this.sheet.triDispatch });
          pass.run(this.sheet.fitSample, { indirectBuffer: this.sheet.triDispatch });
          pass.run(this.sheet.fitFinalize, { workgroups: [1, 1, 1] });
          // Szew na brzegu rzutu: różnice po dopasowaniu barw, rozlane od brzegu z zanikiem.
          const { seam } = this.sheet;
          pass.run(seam.sample, { indirectBuffer: this.sheet.triDispatch });
          pass.run(seam.resolve, seam.grid);
          for (let round = 0; round < (this.seam ? SEAM_ROUNDS : 0); round++) pass.run(seam.diffuse[round % 2]!, seam.grid);
        });
        // Bez szwu siatka zostaje pusta (zera): folia dodaje 0.
        if (!this.seam) for (const buffer of this.sheet.seam.clear) encoder.gpu.clearBuffer(buffer.gpu);
      }
      encoder.render(
        {
          colorAttachments: [
            { view: texture.createView(), clearValue: camera instanceof SheetCamera ? [0, 0, 0, 0] : [0.06, 0.07, 0.085, 1], loadOp: "clear", storeOp: "store" },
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
          if (this.preview) {
            pass.setPipeline(this.previewProgram);
            pass.draw(6);
          }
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
