// Mapa głębi zaślepki (`cutDepth`): folia oglądana z płaszczyzny odcięcia w stronę zachowaną, teksel h (kratka na płaszczyźnie),
// w tekselu najmniejsza odległość folii od ściany (`cutGap`, bity f32). Wierzchołek, którego z płaszczyzny widać bliżej niż
// CUT_REACH, idzie na ścianę (`pullToCut`), więc zaślepka i to, co do niej przylega, są płaskie (pod lustro).

/** Zasięg dociągania do płaszczyzny w h. */
const CUT_REACH: f32 = 2.0;
/** Zapas widoczności w h: wierzchołek jest widoczny, gdy nic w jego tekselu nie leży bliżej ściany o więcej niż tyle. */
const CUT_SEEN: f32 = 0.5;
/**
 * Wierzchołek, którego normalna ma z normalną płaszczyzny iloczyn poniżej −CUT_FACING (powierzchnia odwrócona od ściany, np.
 * zewnętrzny bok części cieńszej niż CUT_REACH), nie idzie na ścianę: leżałby na zaślepce odwrócony, z zerową grubością.
 */
const CUT_FACING: f32 = 0.0;

/** Oś normalnej i dwie osie płaszczyzny (normalna osiowa). */
fn cutAxes() -> vec3<u32> {
    let n = abs(params.cutNormal);
    var k = 0u;
    if (n.y > n[k]) { k = 1u; }
    if (n.z > n[k]) { k = 2u; }
    return vec3<u32>(k, (k + 1u) % 3u, (k + 2u) % 3u);
}

/** Położenie rzutu na płaszczyźnie w tekselach; środki tekseli w liczbach całkowitych. */
fn cutUv(p: vec3f) -> vec2f {
    let a = cutAxes();
    let q = (p - params.origin) / params.h - 0.5;
    return vec2f(q[a.y], q[a.z]);
}

fn cutTexel(t: vec2<i32>) -> u32 {
    let r = i32(params.res) - 1;
    let c = clamp(t, vec2<i32>(0), vec2<i32>(r));
    return u32(c.y) * params.res + u32(c.x);
}
