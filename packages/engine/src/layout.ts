export const LIMITS = {
  // Jednolite Surface Nets przy res 256 na celu wypełniającym kratkę (sześcian): ~365 tys. wierzchołków.
  MAX_VERTS: 1 << 19,
  MAX_EDGES: 3 << 19,
  MAX_TRIS: 1 << 20,
  MAX_ITERATIONS: 256,
  MAX_TARGET_VERTS: 1 << 23,
  MAX_TARGET_TRIS: 1 << 24,
  MAX_GRID_RES: 256,
} as const;

export const UNIFORM_STRIDE = 256;
export const ITERATION_BYTES = 8;
export const SWEEP_BYTES = 4;
export const JUMP_BYTES = 4;
export const ADAPT_BYTES = 4;
export const CARVE_BYTES = 4;
/**
 * Adaptacyjne Surface Nets: komórki dualne scalają się w kostki 2^l (l = 1…ADAPT_LEVELS), gdy
 * topologia na to pozwala, a powierzchnia w kostce jest płaska albo cel mało widoczny (przy
 * v ≥ ADAPT_FULL_VISIBILITY widoczność nie pozwala, przy v = 0 pozwala na najgrubszy poziom). Płaskość mierzy
 * tolerancja zależna od widoczności: `Params.adaptTolerance` przy v = 0 i bez pomiaru, najwyżej
 * ADAPT_TOLERANCE_VISIBLE przy v ≥ ADAPT_FULL_VISIBILITY, pomiędzy liniowo. Te same liczby w `includes/octree.wgsl`.
 */
export const ADAPT_LEVELS = 4;
export const ADAPT_FULL_VISIBILITY = 0.5;
export const ADAPT_TOLERANCE_VISIBLE = 0.5;
/** Rundy wyrównania 2:1 (każda: poziomy od najgrubszego do 2). */
export const BALANCE_ROUNDS = 3;
/** Domyślna odległość dociągniętej folii od celu w h (`Params.pullOffset`). */
export const PULL_OFFSET = 0.25;
/** Rundy więzu cięciw po dociągnięciu (`pushChords`, `pushVerts`). */
export const PULL_ROUNDS = 4;
/** Rundy relaksacji stycznej po dociągnięciu (`relaxFoil`, `commitRelax`). */
export const RELAX_ROUNDS = 4;
/** Rundy flipów krawędzi po relaksacji (każda: krawędź → trójkąty, kandydaci, flipy, nowe CSR). */
export const FLIP_ROUNDS = 3;
/** Rundy flipów wzdłuż grani po owijaniu (`proposeCrease`; każda: krawędź → trójkąty, sąsiedzi trójkątów, kandydaci, flipy, nowe CSR). */
export const CREASE_ROUNDS = 4;
/** Kolaps krawędzi krótszych niż COLLAPSE_EDGE · h (ta sama liczba w `includes/collapse.wgsl`), rundy z kompaktowaniem. */
export const COLLAPSE_EDGE = 0.1;
export const COLLAPSE_ROUNDS = 3;
/**
 * Rundy domykania zaślepki przed lustrem (`closeSeam`, `commitRelax`): wierzchołki przy cięciwach i ściśniętych wierzchołkach
 * szwu oraz dna dołków w zaślepce idą na ścianę. Runda bez zmian zostawia siatkę bez zmian; pistolet przy 32 zbiega w 3.
 */
export const SEAM_ROUNDS = 8;
/**
 * Rundy upraszczania QEM po dociągnięciu (kolaps do punktu najmniejszego kosztu, gdy koszt ≤ tolerancja²
 * z widoczności, z kontrolą wachlarza i odstępu od celu); stałe kontroli w `includes/simplify.wgsl`. Zwycięzca
 * rundy ma całe otoczenie obu końców dla siebie, więc runda zwija najwyżej ok. 3 % wierzchołków.
 */
export const SIMPLIFY_ROUNDS = 40;
/** Najwyższy stopień wierzchołka po kolapsie upraszczania (ta sama liczba w `includes/simplify.wgsl`). */
export const SIMPLIFY_DEGREE = 10;
/**
 * Najwięcej rund naprawy na końcu budowy: kontrola folii, kolaps krawędzi trójkątów przecinających się, igieł
 * i odwróconych (z warunkiem łącza i jakości wachlarza); stałe w `includes/repairFan.wgsl`. Runda zwija jedną
 * krawędź na skupisko (zwycięzcy mają rozłączne wachlarze). Runda bez kolapsu zostawia siatkę bez zmian, więc kolejne
 * dają to samo: wynik jest wynikiem zbieżności, o ile `meshStats.repairRounds` (rundy z kolapsem) nie dobił do limitu.
 */
export const REPAIR_ROUNDS = 32;
/**
 * Owijanie (`wrapStart`, potem WRAP_SUBSTEPS podstepów): krawędzie skrócone do WRAP_SHRINK obecnej długości
 * (`wrapRest`), ssanie w stronę celu (`foilNormals`, `suckFoil`, krok WRAP_SUCTION), WRAP_ITERATIONS iteracji Jacobiego
 * więzów krawędzi, każda z kontaktem (`contactFoil`), i kontakt cięciw (`chordFoil`, `pushFoil`). Stałe w shaderach.
 */
export const WRAP_SUBSTEPS = 40;
export const WRAP_ITERATIONS = 8;
/** Offset owijania na krawędź (`Params.pullEdge`, przełącznik w GUI): offset wierzchołka najmniej tyle średniej długości jego krawędzi. */
export const WRAP_EDGE_OFFSET = 0.25;
/** Rundy dociągania odwzorowaniem offsetu (`farGoal`, `mapGoal`, `mapStep`, `commitRelax`). */
export const MAP_ROUNDS = 24;
/** Rundy wygładzania skali długości do offsetu na krawędź (`spreadScale`, `commitScale`). */
export const WRAP_SCALE_ROUNDS = 8;
/**
 * Kubełki zawierają trójkąty, których prostopadłościany przecinają kubełek.
 * Wspólna tablica list ma TARGET_BIN_ENTRIES wpisów. Te same liczby w
 * `includes/targetBins.wgsl`.
 */
export const TARGET_BIN = 2;
export const TARGET_BIN_MIN = 64;
export const targetBinRes = (res: number) => Math.max(Math.ceil(res / TARGET_BIN), TARGET_BIN_MIN);
export const TARGET_REACH = 0.75;
export const TARGET_BINS = Math.ceil(LIMITS.MAX_GRID_RES / TARGET_BIN) ** 3;
export const TARGET_BIN_ENTRIES = 1 << 25;
/** Grupa sumy prefiksowej listy sąsiadów; ta sama liczba w `includes/scan.wgsl`. */
export const SCAN_GROUP = 256;
/** Domyślna tolerancja płaskości scalania w h (`Params.adaptTolerance`). */
export const ADAPT_TOLERANCE = 0.5;
export const SYM_PASS_BYTES = 8;
/**
 * Szukanie pionowej płaszczyzny symetrii: siatka SYM_THETAS × SYM_OFFSETS kandydatów na poziom,
 * okno każdego poziomu to 4 kroki poprzedniego wokół najlepszego kandydata. Te same liczby
 * kandydatów w `symmetryScore.wgsl` i `symmetryBest.wgsl`.
 */
export const SYM_THETAS = 32;
export const SYM_OFFSETS = 32;
export const SYM_LEVELS = [
  { thetaSpan: Math.PI, offsetSpan: 0.4 },
  { thetaSpan: (4 * Math.PI) / 32, offsetSpan: (4 * 0.4) / 32 },
  { thetaSpan: (16 * Math.PI) / (32 * 32), offsetSpan: (16 * 0.4) / (32 * 32) },
] as const;
/**
 * Rzuty, z których ogląda się asset, w konwencji glTF: Y w górę, przód patrzy w +Z, więc lewy bok
 * postaci jest w +X, a prawy w −X. Przód, tył, oba boki i cztery ujęcia izometryczne z góry po
 * przekątnych (elewacja 35.3°), jednostkowe. Ta sama lista w `includes/visibility.wgsl`.
 */
const ISO = 1 / Math.sqrt(3);
export const VIS_VIEWS = [
  [0, 0, 1],
  [0, 0, -1],
  [1, 0, 0],
  [-1, 0, 0],
  [ISO, ISO, ISO],
  [-ISO, ISO, ISO],
  [-ISO, ISO, -ISO],
  [ISO, ISO, -ISO],
] as const;
/** Kierunki linii rzeźbienia na wylot (`carveView`): 13 kierunków kratki i spirala na półsferze; ta sama liczba w `includes/carveLines.wgsl`. */
export const CARVE_LINES = 253;
/** Domyślna głębokość płytkiego kopania (`carveShallow`) w h: tyle błotka linia trafiająca w model może wyciąć od powietrza na wylot. */
export const CARVE_DEPTH = 4;
/** Domyślna liczba rund wygładzania powietrza po rzeźbieniu liniami (`smoothAir`). */
export const CARVE_SMOOTH = 4;
/**
 * Zamykanie tuneli (`Params.tunnelRadius` = K komórek): rundy odrostu powietrza na warstwę zasięgu, każda po ośmiu
 * podkratkach (`growAir`). Rekord `carvePass` to 8 · warstwa + podkratka, więc K ≤ TUNNEL_MAX_RADIUS.
 */
export const TUNNEL_ROUNDS = 2;
export const TUNNEL_MAX_RADIUS = Math.floor((2 * CARVE_LINES) / 8) - 1;
/** Rundy etykietowania kawałków folii (`linkLabels` i dwa `jumpLabels`). */
export const COMPONENT_ROUNDS = 32;
/** Rekordy `triDraw`: 0 rysuje folię, 1 + k rysuje ją dla rzutu arkusza k (firstInstance = k). */
export const FOIL_DRAWS = 4;
/** Promienie na rzut, rozłożone w stożku tolerancji `Params.viewCone`. */
export const VIS_VIEW_RAYS = 48;
/** Promień otwarcia wolnej przestrzeni przy rzeźbieniu, w komórkach; ta sama stała w `includes/carve.wgsl`. */
export const CARVE_WIDTH = 1;
/** Domyślna tolerancja rzutu: półkąt stożka. */
export const VIEW_CONE = (30 * Math.PI) / 180;
/** Histogram widoczności celu: koszyki na [0, VIS_HIST_MAX], ostatni zbiera resztę; te same liczby w `histogramVisibility.wgsl`. */
export const VIS_HIST_BINS = 32;
export const VIS_HIST_MAX = 1;
/**
 * Odległość od celu do folii: histogram ważony polem trójkątów celu, koszyki na [0, GAP_HIST_MAX] h,
 * ostatni zbiera resztę. Te same liczby w `includes/gap.wgsl`.
 */
export const GAP_HIST_BINS = 32;
/**
 * Kontrola folii: trójkąty w kubełkach CHECK_BIN³ komórek (listy we wspólnej tablicy CHECK_BIN_ENTRIES) do testu
 * samoprzecięć, igła to jakość 4√3·pole / Σ l² poniżej NEEDLE_QUALITY. Te same liczby w `includes/check.wgsl`.
 */
export const CHECK_BIN = 4;
/** Wpisy wspólnej tablicy list kubełków: trójkąt trafia średnio do kilku kubełków. */
export const CHECK_BIN_ENTRIES = 8 * LIMITS.MAX_TRIS;
export const NEEDLE_QUALITY = 0.1;
export const SHORT_EDGE = 0.05;
export const CHECK_BINS = Math.ceil(LIMITS.MAX_GRID_RES / CHECK_BIN) ** 3;
export const GAP_HIST_MAX = 8;
/**
 * Pokrycie folii (pole widocznego celu przypisane trójkątowi folii / jego pole): histogram ważony polem folii
 * na log₂ pokrycia w [−COVER_HIST_LOG2, COVER_HIST_LOG2]. Te same liczby w `includes/cover.wgsl`.
 */
export const COVER_HIST_BINS = 32;
export const COVER_HIST_LOG2 = 4;
/** Krok próbek celu w h i największy podział boku trójkąta celu; te same liczby w `includes/cover.wgsl`. */
export const COVER_STEP = 0.25;
export const COVER_MAX_DIV = 64;
/** Pole trójkąta w histogramie jako u32: pole · 2^24 (cel mieści się w [-1, 1]³). */
export const VIS_HIST_AREA_SCALE = 1 << 24;
/** Podłoga skinu w ułamku h; ta sama wartość co `SKIN_FLOOR` w `includes/grid.wgsl`. */
export const SKIN_FLOOR = 0.6;
/** Kroki jump floodingu w komórkach; parzysta liczba przejść kończy ping-pong w `nearA`. */
export const JUMP_STEPS = [64, 32, 16, 8, 4, 2, 1, 1] as const;
export const CELL_GROUP = 4;
export const LINE_GROUP = 8;
export const REDUCE_GROUP = 256;
export const MAX_PARTIALS = (LIMITS.MAX_GRID_RES / CELL_GROUP) ** 3;

export const SHADER_NAMES = [
  "integrate",
  "resetLambda",
  "solveDistance",
  "chebyshev",
  "clearStats",
  "measureResidual",
  "clearGrid",
  "splatDistance",
  "clearFeatureArea",
  "splatFeatureArea",
  "filterFeatures",
  "splatNearest",
  "seedNearTarget",
  "jumpFloodAll",
  "markHidden",
  "seedAir",
  "floodAxis",
  "smoothAir",
  "commitAir",
  "dropAir",
  "saveMud",
  "reduceMud",
  "cutAir",
  "clampCut",
  "clearCutDepth",
  "splatCutDepth",
  "pullToCut",
  "closeSeam",
  "markSeam",
  "mirrorVerts",
  "mirrorEdges",
  "mirrorTris",
  "mirrorKeep",
  "startMirror",
  "finishMirror",
  "markWide",
  "carveView",
  "carveShallow",
  "widenAir",
  "settleHeld",
  "repairMud",
  "seedNearAir",
  "jumpFlood",
  "measureBurial",
  "clearVisibility",
  "measureVisibility",
  "bakeVisibility",
  "clearVisHistogram",
  "histogramVisibility",
  "clearSymmetry",
  "symmetryScore",
  "symmetryBest",
  "measureMud",
  "finalizeMud",
  "clearMesh",
  "seedAdapt",
  "collapseBlocks",
  "balanceLeaves",
  "buildVertices",
  "buildTriangles",
  "countNonManifold",
  "prepareDispatch",
  "clearAdjacency",
  "countAdjacency",
  "scanAdjacency",
  "fillAdjacency",
  "sortAdjacency",
  "checkAdjacency",
  "pullFoil",
  "smoothPull",
  "finishPull",
  "relaxFoil",
  "commitRelax",
  "clearFlips",
  "linkEdges",
  "proposeFlips",
  "proposeCrease",
  "claimFlips",
  "applyFlips",
  "proposeCollapse",
  "claimCollapse",
  "ringCollapse",
  "tieCollapse",
  "applyCollapse",
  "scanCompact",
  "moveVerts",
  "moveEdges",
  "moveTris",
  "commitMesh",
  "finishCompact",
  "initQuadrics",
  "edgeCost",
  "proposeSimplify",
  "mergeQuadrics",
  "applySimplify",
  "moveVertData",
  "commitVertData",
  "finishSimplify",
  "markRepair",
  "proposeRepair",
  "finishRepair",
  "pushChords",
  "pushVerts",
  "restEdges",
  "measureMesh",
  "finalizeMesh",
  "clearGap",
  "splatFoil",
  "splatFoilNearest",
  "measureGap",
  "clearCover",
  "measureCover",
  "linkTriangles",
  "finalizeCover",
  "clearCheck",
  "measureQuality",
  "countBins",
  "scanBins",
  "binFoil",
  "intersectFoil",
  "clearChord",
  "measureChord",
  "wrapStart",
  "edgeScale",
  "spreadScale",
  "commitScale",
  "wrapOffset",
  "farGoal",
  "mapGoal",
  "mapStrain",
  "membraneGoal",
  "membraneLimit",
  "mapStep",
  "wrapRest",
  "foilNormals",
  "suckFoil",
  "contactFoil",
  "clearContact",
  "measureContact",
  "measureFolds",
  "clearTargetBins",
  "countTargetBins",
  "scanTargetBins",
  "fillTargetBins",
  "chordFoil",
  "pushFoil",
  "depthAir",
  "erodeAir",
  "seedCore",
  "floodCore",
  "reachAir",
  "spreadReach",
  "growAir",
  "seedLabels",
  "linkLabels",
  "jumpLabels",
  "countComponents",
] as const;
export type ShaderName = (typeof SHADER_NAMES)[number];

export const INCLUDE_NAMES = ["geometry", "grid", "density", "reduce", "mesh", "edge", "field", "visibility", "argmin", "jump", "octree", "nets", "carve", "carveLines", "gap", "gapField", "cover", "coverWalk", "check", "pull", "pullStart", "pullScale", "scan", "relax", "flip", "dead", "collapse", "collapseKey", "collapseFan", "collapseWin", "collapseApply", "cutDepth", "cap", "mirror", "seam", "compact", "tolerance", "quadric", "fan", "clearance", "simplify", "crease", "repairFan", "targetBins", "targetRange", "targetNear", "wrapPushScale", "wrap", "tunnel"] as const;
export type IncludeName = (typeof INCLUDE_NAMES)[number];

export const BUFFER_LABELS = {
  verts: "verts",
  adjacency: "adjacency",
  vertEdges: "vertEdges",
  edges: "edges",
  params: "params",
  counts: "counts",
  iteration: "iteration",
  stats: "stats",
  targetVerts: "targetVerts",
  targetTris: "targetTris",
  sweep: "sweep",
  dist: "dist",
  air: "air",
  wideMask: "wideMask",
  airNext: "airNext",
  partials: "partials",
  mudStats: "mudStats",
  cellVert: "cellVert",
  tris: "tris",
  meshStats: "meshStats",
  triDispatch: "triDispatch",
  triDraw: "triDraw",
  chordStats: "chordStats",
  skin: "skin",
  nearTri: "nearTri",
  nearA: "nearA",
  nearB: "nearB",
  jump: "jump",
  adaptPass: "adaptPass",
  carvePass: "carvePass",
  foilDist: "foilDist",
  foilTri: "foilTri",
  targetGap: "targetGap",
  gapStats: "gapStats",
  gapHistogram: "gapHistogram",
  foilCover: "foilCover",
  coverHistogram: "coverHistogram",
  triNeighbors: "triNeighbors",
  vertClaim: "vertClaim",
  ringClaim: "ringClaim",
  vertIndex: "vertIndex",
  edgeIndex: "edgeIndex",
  triIndex: "triIndex",
  vertsScratch: "vertsScratch",
  edgesScratch: "edgesScratch",
  trisScratch: "trisScratch",
  compactCounts: "compactCounts",
  quadrics: "quadrics",
  quadricsScratch: "quadricsScratch",
  pullDirScratch: "pullDirScratch",
  edgeTarget: "edgeTarget",
  binCount: "binCount",
  cutDepth: "cutDepth",
  binTris: "binTris",
  binStart: "binStart",
  foilCheck: "foilCheck",
  checkStats: "checkStats",
  pullPush: "pullPush",
  pullDir: "pullDir",
  vertDegree: "vertDegree",
  edgeTriCount: "edgeTriCount",
  edgeTris: "edgeTris",
  edgeFlip: "edgeFlip",
  triClaim: "triClaim",
  triLock: "triLock",
  cellLevel: "cellLevel",
  blockVis: "blockVis",
  wrapStats: "wrapStats",
  visibility: "visibility",
  visStats: "visStats",
  targetVisibility: "targetVisibility",
  visHistogram: "visHistogram",
  symPass: "symPass",
  symScores: "symScores",
  symResult: "symResult",
  wrapVerts: "wrapVerts",
  targetBinCount: "targetBinCount",
  targetBinStart: "targetBinStart",
  targetBinTris: "targetBinTris",
  wrapPush: "wrapPush",
  contactStats: "contactStats",
} as const;

/** Dispatch 1D rozłożony na dwa wymiary, gdy grup jest więcej niż limit jednego wymiaru. */
export function wideWorkgroups(items: number, groupSize = 64, maxPerDimension = 65535): [number, number, number] {
  const groups = Math.ceil(items / groupSize);
  const y = Math.ceil(groups / maxPerDimension);
  return [Math.ceil(groups / y), y, 1];
}

export interface ChebyshevSchedule {
  readonly iterations: number;
  readonly rho: number;
  readonly gamma: number;
  readonly delay: number;
}

export function chebyshevOmegas({ iterations, rho, delay }: ChebyshevSchedule): number[] {
  const omegas: number[] = [];
  let omega = 1;
  for (let k = 0; k < iterations; k++) {
    const j = k - delay;
    if (j <= 0) omega = 1;
    else if (j === 1) omega = 2 / (2 - rho * rho);
    else omega = 4 / (4 - rho * rho * omega);
    omegas.push(omega);
  }
  return omegas;
}
