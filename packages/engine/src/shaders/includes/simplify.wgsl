// Upraszczanie folii (QEM). Te same liczby w layout.ts.
/** Cos kąta, o który najwyżej obraca się normalna trójkąta wachlarza po kolapsie. */
const SIMPLIFY_NORMAL: f32 = 0.7;
/** Jakość nowego trójkąta (4√3·pole / Σ l²) nie spada poniżej min(tej liczby, jakości dawnego). */
const SIMPLIFY_QUALITY: f32 = 0.2;
/** Środki nowych trójkątów i ich krawędzi zostają co najmniej o tyle offsetu dociągania od celu. */
const SIMPLIFY_CLEARANCE: f32 = 0.5;
/** Najwyższy stopień wierzchołka po kolapsie: wachlarz zostaje krótki, bez długich promieni z jednego punktu. */
const SIMPLIFY_DEGREE: u32 = 10u;
