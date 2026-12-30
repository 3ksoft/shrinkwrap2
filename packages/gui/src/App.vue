<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { VIS_HIST_MAX } from "@shrinkwrap/engine";
import { OrbitCamera } from "./camera";
import { SheetCamera } from "./sheetCamera";
import Gizmo from "./Gizmo.vue";
import HelpPanel from "./HelpPanel.vue";
import CoverHistogram from "./CoverHistogram.vue";
import Histogram from "./Histogram.vue";
import { createEngine, type FoilStats, type ShrinkwrapEngine, type TargetAnalysis } from "./engine";
import { loadModel, parseModel, type TargetMesh } from "./mesh";
import { foilToObj } from "./obj";
import { padAtlas, unwrapFoilInWorker } from "./atlas";
import { encodeGlb } from "./glbExport";
import { Renderer, SHEET_DEPTH_TOLERANCE } from "./renderer";
import { css, DEEP, FLIPPED, INTERSECTION, NEEDLE } from "./palette";
import { fitSheetPose, registerSheet, type SheetPose, type SheetSpec, type SheetViewRecord } from "./sheet";
import { createActions, createUi, DISPLAYS, OBJECTS, POINTER_HINTS, SELECT_MODES } from "./ui";

type ModelEntry = { set: string; name: string; format: string; url: string; sizeMb: number };

/** `?dev` w adresie: katalog modeli, ustawienia warsztatu, statystyki i tryby diagnostyczne. */
const dev = new URLSearchParams(location.search).has("dev");
/** Tryby wyświetlania bez `?dev`. */
const PLAIN_DISPLAYS: readonly string[] = ["appearance", "gray", "hidden", "solid", "glass", "sheet", "model"];
const canvas = ref<HTMLCanvasElement>();
const models = ref<ModelEntry[]>([]);
const modelUrl = ref("");
/** Nazwa wczytanego modelu (bez rozszerzenia) do nazwy pliku eksportu. */
const modelName = ref("");
const status = ref("starting…");
/** Wczytany cel do panelu informacji. */
const target = ref<{ name: string; vertices: number; triangles: number } | null>(null);
/** Liczby w panelu informacji z separatorem tysięcy. */
const count = (n: number) => n.toLocaleString("en-US");
const error = ref("");
const sets = computed(() => [...new Set(models.value.map((m) => m.set))]);
/** Te same kolory co w mapach `check` i `gap`. */
const COLORS = { intersection: css(INTERSECTION), flipped: css(FLIPPED), needle: css(NEEDLE), deep: css(DEEP) };
const RESOLUTIONS = [16, 32, 64, 96, 128, 160, 192, 256];
/** Najdrobniejsza kratka: siatka adaptacyjna scala ją tam, gdzie powierzchnia jest płaska albo zakryta. */
const res = ref(256);
const mudRes = ref(0);
watch(res, (r) => {
  if (mudRes.value && mudRes.value < r) mudRes.value = 0;
});
/** Siatka folii: jednolita albo adaptacyjna (grubsza tam, gdzie cel jest mało widoczny). */
const meshKind = ref<"uniform" | "adaptive">("adaptive");
/** Rozmiar komórki kratki h dla danej rozdzielczości (model w [-1, 1]³, 1 % rozmiaru modelu = 0.02 / h komórek). */
const gridH = (r: number) => 2 / (r - 8);
const pctToH = (pct: number, r: number) => ((pct / 100) * 2) / gridH(r);
/** Dociąganie folii do celu: odległość w % rozmiaru modelu albo wyłączone (folia na skinie). */
const PULLS = [0.5, 0.2, 0.1, 0.05, 0.02, 0];
const pullOffset = ref<number | null>(0);
/** Dociąganie owijaniem (ssanie, naciąg, kontakt) zamiast krokiem do najbliższego punktu celu. */
const wrapOn = ref(true);
/** Offset owijania najmniej ułamek średniej długości krawędzi wierzchołka (grań nie zsuwa się w fazę). */
const edgeOn = ref(false);
watch(edgeOn, (value) => sw?.setPullEdge(value));
/** Owijanie odwzorowaniem offsetu z opcjonalnym więzem długości. */
const mapOn = ref(true);
const strainOn = ref(true);
watch(strainOn, (value) => sw?.setStrain(value));
const membraneOn = ref(true);
/** Trzymanie wierzchołków na ścianach z błotka/naprawy (`invMass = 0`); wyłączenie puszcza je do owijania. */
const holdOn = ref(false);
/** Flipy wzdłuż grani po owijaniu. */
const creaseOn = ref(true);
/** Relaksacja styczna po dociągnięciu. */
const relaxOn = ref(true);
/** Kolaps krótkich krawędzi zaraz po Surface Nets. */
const collapseOn = ref(true);
/** Naprawa przecięć, igieł i odwróconych kolapsem krawędzi na końcu budowy. */
const repairOn = ref(true);
/** Limit rund naprawy przy włączonym `repairOn`. */
const REPAIRS = [4, 8, 16, 32, 64, 128];
const repairRounds = ref(128);
watch([repairOn, repairRounds], () => {
  sw?.setRepair(repairOn.value ? repairRounds.value : 0);
});
/** Upraszczanie QEM po ułożeniu folii. */
const simplifyOn = ref(true);
/** Flipy krawędzi spłaszczonych trójkątów po relaksacji. */
const flipOn = ref(true);
/** Tolerancja płaskości scalania i QEM w % rozmiaru modelu. */
const TOLERANCES = [0, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10];
const tolerance = ref(0);
/** Bias na głowę/twarz: brak scalania kostek i ciaśniejsze QEM w strefie głowy (y ≥ 0.62). */
const faceBiasOn = ref(false);
watch(faceBiasOn, (value) => {
  sw?.setFaceBias(value ? 1 : 0);
});
/** Błotko: flood z brzegu kratki albo rzeźbienie liniami prostymi z rzutów (tylko na wylot). */
const mudKind = ref<"flood" | "views">("views");
watch(mudKind, (kind) => {
  sw?.setMud(kind);
});
/** Zamykanie tuneli: przeloty powietrza węższe niż tyle % rozmiaru modelu zatyka błotko, 0 wyłącza. */
const TUNNELS = [0, 1.5, 2.5, 3.5, 5, 7];
const tunnelWidth = ref(0);
/** Największy promień pomiaru lokalnego pola celu w % rozmiaru modelu (0 wyłącza). */
const MIN_FEATURES = [0, 0.5, 1, 1.5, 2, 3, 5];
const minFeature = ref(1);
/** Płytkie kopanie przy rzeźbieniu liniami w % rozmiaru modelu. */
const DIGS = [0, 1, 2, 5, 10, 25, 50, 100];
const carveDepth = ref(25);
/** Linie na wylot także przez wąskie szczeliny węższe od korytarza (szpary między palcami). */
const narrowOn = ref(true);
watch(narrowOn, (value) => {
  sw?.setNarrow(value);
});
/** Wygładzanie powietrza po rzeźbieniu liniami: zasięg w % rozmiaru modelu (przeliczany na rundy). */
const SMOOTHS = [0, 0.5, 1, 2, 4, 6];
const smoothRounds = ref(6);
function syncScaledParams() {
  if (!sw) return;
  const r = res.value;
  sw.setPull(pullOffset.value === null ? null : pctToH(pullOffset.value, r));
  sw.setAdaptTolerance(pctToH(tolerance.value, r));
  const m = mudRes.value || r;
  sw.setMinFeature(minFeature.value);
  sw.setTunnel(tunnelWidth.value === 0 ? 0 : Math.max(1, Math.round(pctToH(tunnelWidth.value, m) / 2)));
  sw.setCarveDepth(carveDepth.value === 0 ? 0 : pctToH(carveDepth.value, m));
  sw.setSmooth(smoothRounds.value === 0 ? 0 : Math.round(pctToH(smoothRounds.value, m)));
}
watch([res, mudRes, pullOffset, tolerance, minFeature, tunnelWidth, carveDepth, smoothRounds], syncScaledParams);
const ui = createUi();
const sheetAvailable = ref(false);
/** Podgląd obrazu rzutu w panelu budowy: wyrównany (ten, który rzut bierze) i oryginał sprzed wyrównania. */
const sheetPreview = ref<{ image: string; original: string | null; size: string; depth: boolean; profiles: boolean } | null>(null);
const headProfiles = ref(true);
watch(headProfiles, (enabled) => renderer?.setHeadProfiles(enabled));
/** Boki głowy sięgają od czubka modelu w dół o tyle % rozmiaru modelu (środek przejścia `fadeY`); start z arkusza. */
const profileDepth = ref(12);
/** Najwyższe Y celu z arkuszem: od niego liczy się `profileDepth`. */
let profileTop = 1;
watch(profileDepth, (pct) => renderer?.setProfileFrom(profileTop - (pct / 100) * 2));
const sheetOriginal = ref(false);
type SheetImage = { image: ImageBitmap; depth?: { width: number; height: number; data: Float32Array } };
/** Obrazy wgranego arkusza: wyrównany i oryginał sprzed wyrównania (`alignedFrom`, wczytywany przy pierwszym użyciu). */
let sheetImages: { aligned: SheetImage; original: (() => Promise<SheetImage>) | null } | null = null;
/** `original` przełącza obraz rzutu (podgląd, folia, wypiekanie GLB) bez zmiany rejestracji. */
async function applySheetImage() {
  const state = sheetImages;
  if (!state || !renderer) return;
  const wanted = sheetOriginal.value && state.original !== null;
  const use = wanted ? await state.original!() : state.aligned;
  if (sheetImages !== state || (sheetOriginal.value && state.original !== null) !== wanted) return;
  renderer.setSheetImage(use.image, use.depth);
}
watch(sheetOriginal, () => void applySheetImage());
/** Rzut arkusza porównuje głębię obrazu z celem; wyłączony rzuca arkusz na powierzchnię bez tej zgody. */
const depthAware = ref(true);
watch(depthAware, (value) => renderer?.setDepthAware(value));
/** Tolerancja testu głębi rzutu w rozrzutach dopasowania; mniejsza gasi rzut przy mniejszej niezgodności. */
const depthTolerance = ref(SHEET_DEPTH_TOLERANCE);
watch(depthTolerance, (value) => renderer?.setDepthTolerance(value));
const sheetDialog = ref<HTMLDialogElement>();
const sheetSpec = shallowRef<SheetSpec>();
const sheetViews = shallowRef<SheetViewRecord[]>([]);
const reference = ref<SheetCamera | null>(null);
const referenceIndex = ref(-1);
const modelOpacity = ref(50);
const sheetImage = computed(() => sheetOriginal.value && sheetPreview.value?.original || sheetPreview.value?.image);
const referenceStyle = computed(() => {
  const c = reference.value;
  const entry = sheetSpec.value?.views[referenceIndex.value];
  if (!c || !entry || !sheetImages) return;
  const [x, y] = c.origin;
  const [left, top, width, height] = entry.rect;
  const image = sheetImages.aligned.image;
  const vh = 100 / (c.span * c.view.scale);
  return {
    left: `calc(50% - ${x * vh}vh)`,
    top: `calc(50% - ${y * vh}vh)`,
    width: `${image.width * vh}vh`,
    clipPath: `inset(${top * vh}vh ${(image.width - left - width) * vh}vh ${(image.height - top - height) * vh}vh ${left * vh}vh)`,
  };
});

function showReference(index: number) {
  const view = sheetViews.value[index];
  if (!view?.enabled) {
    reference.value = null;
    referenceIndex.value = -1;
    return;
  }
  if (!reference.value) reference.value = new SheetCamera(view);
  reference.value.view = view;
  referenceIndex.value = index;
}

function pickReference(event: MouseEvent) {
  const image = event.currentTarget as HTMLImageElement;
  const x = event.offsetX * image.naturalWidth / image.clientWidth;
  const y = event.offsetY * image.naturalHeight / image.clientHeight;
  const index = sheetSpec.value?.views.findIndex(({ rect: [left, top, w, h] }) =>
    x >= left && x < left + w && y >= top && y < top + h);
  if (index !== undefined && index >= 0) showReference(index);
}

function setSheetViews(views: SheetViewRecord[]) {
  sheetViews.value = views;
  renderer?.setSheetViews(views);
  if (reference.value) showReference(referenceIndex.value);
}

function snap(axis: 0 | 1 | 2, sign: 1 | -1) {
  const index = sheetSpec.value?.views.findIndex(v => v.camera[axis] * sign > 0.95 * Math.hypot(...v.camera)) ?? -1;
  if (textureTab.value && index >= 0) {
    showReference(index);
    return;
  }
  showReference(-1);
  camera.lookAlong(axis, sign);
}
const textureTab = ref(false);
const canPrioritize = ref(false);
const frontPriority = ref(0);
const unlitSheet = ref(false);
watch(frontPriority, (value) => { if (renderer) renderer.frontPriority = value / 100; });
watch(unlitSheet, (value) => { if (renderer) renderer.unlitSheet = value; });
function previewTexture() {
  textureTab.value = true;
  if (!foil.value) return;
  ui.view.foil = "sheet";
  foilVisible.value = true;
  targetVisible.value = false;
}
/**
 * Poza rzutu z frontu (`fitSheetPose`) zamiast rejestracji z obwiedni: z `sheet.json` (`assets/pose.ts`), a gdy jej tam
 * nie ma, liczona tutaj po zaznaczeniu. Arkusz z zapisaną pozą włącza ją przy wczytaniu.
 */
const fitPose = ref(false);
const poseInfo = ref("");
const describePose = (p: SheetPose, focal: number, iouBefore: number, iou: number, stored: boolean) =>
  `pitch ${p.pitch.toFixed(1)}° · yaw ${p.yaw.toFixed(1)}° · roll ${p.roll.toFixed(1)}°${focal > 0 ? " · perspective" : ""} · IoU ${(100 * iouBefore).toFixed(1)} → ${(100 * iou).toFixed(1)} %${stored ? " · from sheet" : ""}`;
/** Wejście dopasowania pozy bieżącego arkusza i jego wynik (z arkusza albo liczony raz na arkusz). */
let sheetPose: { spec: SheetSpec; base: SheetViewRecord[]; mesh: TargetMesh; bitmap: ImageBitmap; focal: number; fitted: SheetViewRecord[] | null } | null = null;
async function applyPose() {
  const state = sheetPose;
  if (!state || !renderer) return;
  if (!fitPose.value) {
    setSheetViews(state.base);
    return;
  }
  if (!state.fitted) {
    poseInfo.value = "fitting pose…";
    const canvas = new OffscreenCanvas(state.bitmap.width, state.bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(state.bitmap, 0, 0);
    const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const alpha = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[4 * i + 3]!;
    const multi = state.spec.views.length > 1;
    const fitted = [...state.base];
    const fits: Awaited<ReturnType<typeof fitSheetPose>>[] = [];
    for (let k = 0; k < state.spec.views.length; k++) {
      const entry = state.spec.views[k]!;
      const fit = await fitSheetPose(
        state.mesh.positions,
        state.mesh.indices,
        state.base[k]!,
        { width: canvas.width, height: canvas.height, data: alpha, ...(multi ? { rect: entry.rect } : {}) },
        state.focal,
        undefined,
        state.focal === 0,
      );
      if (sheetPose !== state) return;
      fitted[k] = fit.view;
      fits.push(fit);
    }
    state.fitted = fitted;
    poseInfo.value =
      fits.length === 1
        ? describePose(fits[0]!.pose, fits[0]!.focal, fits[0]!.iouBefore, fits[0]!.iou, false)
        : `${fits.length} views · IoU ${(100 * (fits.reduce((s, f) => s + f.iouBefore, 0) / fits.length)).toFixed(1)} → ${(100 * (fits.reduce((s, f) => s + f.iou, 0) / fits.length)).toFixed(1)} %`;
  }
  if (fitPose.value) setSheetViews(state.fitted);
}
watch(fitPose, () => void applyPose());
/** Tryby wyświetlania celu i folii (widoczność osobno checkboxem); sheet i depth tylko z wgranym arkuszem. */
const targetVisible = ref(true);
const foilVisible = ref(false);
function swapVisible() {
  if (!foil.value) return;
  if (targetVisible.value !== foilVisible.value) {
    targetVisible.value = !targetVisible.value;
    foilVisible.value = !foilVisible.value;
  } else {
    targetVisible.value = !targetVisible.value;
    foilVisible.value = !targetVisible.value;
  }
}
const targetDisplays = computed(() =>
  DISPLAYS.target.filter((d) => d !== "hidden" && (dev || PLAIN_DISPLAYS.includes(d))),
);
const foilDisplays = computed(() =>
  DISPLAYS.foil.filter((d) => d !== "hidden" && ((d !== "sheet" && d !== "depth") || sheetAvailable.value) && (dev || PLAIN_DISPLAYS.includes(d))),
);
const foil = ref<FoilStats | null>(null);
const analysis = ref<TargetAnalysis | null>(null);
/** Próg widoczności: zakryte poniżej niego wypełnia błotko; 0 wyłącza wypełnianie (folia jak najbliżej celu). */
const threshold = ref(0);
watch(threshold, (value) => {
  sw?.setVisibilityThreshold(value);
});
/** Płaszczyzna odcięcia: strona odcięta (oś i znak normalnej) i położenie w układzie modelu [-1, 1]. */
const CUTS = { off: null, "−x": [0, -1], "+x": [0, 1], "−y": [1, -1], "+y": [1, 1], "−z": [2, -1], "+z": [2, 1] } as const;
const cutSide = ref<keyof typeof CUTS>("off");
const cutAt = ref(0);
/** Lustro folii względem płaszczyzny odcięcia: druga połowa odbita z dociągniętej, rzut arkusza na całości. */
const mirrorOn = ref(false);
watch(mirrorOn, (value) => sw?.setMirror(value));
/** Pokrywka blokuje flood albo kopanie od strony odciętej. */
const lidOn = ref(false);
watch(lidOn, (value) => sw?.setLid(value));
/** Ustawienia budowy: folia jest nieaktualna, gdy różnią się od tych, z którymi ją zbudowano. */
const settingsKey = computed(() =>
  JSON.stringify([res.value, mudRes.value, meshKind.value, pullOffset.value, wrapOn.value, edgeOn.value, strainOn.value, mapOn.value, membraneOn.value, holdOn.value, creaseOn.value, relaxOn.value, collapseOn.value, repairOn.value ? repairRounds.value : 0, simplifyOn.value, flipOn.value, tolerance.value, faceBiasOn.value, mudKind.value, carveDepth.value, narrowOn.value, smoothRounds.value, threshold.value, cutSide.value, cutAt.value, mirrorOn.value, lidOn.value, tunnelWidth.value, minFeature.value]),
);
const cutKey = computed(() => JSON.stringify([res.value, cutSide.value, cutAt.value]));
const builtKey = ref("");
const builtCutKey = ref("");
const building = ref(false);
/** Cel wczytany: etap budowy folii dostępny. */
const loaded = ref(false);
/** Czas budowy: bieżącej (odświeżany co 100 ms) albo ostatniej. */
const buildInfo = ref("");
const exporting = ref(false);
const exportInfo = ref("");
/** Ostatnia budowa folii; wczytanie modelu czeka na nią, zanim podmieni cel. */
let currentBuild: Promise<void> = Promise.resolve();
/** Urządzenie stracone: błędy odczytu po nim to skutek, komunikat zostaje ten o utracie GPU. */
let gpuLost = false;
const stale = computed(() => settingsKey.value !== builtKey.value);
// Płaszczyzna idzie do silnika od razu, a do renderera jako podgląd, dopóki nie jest zbudowana (zbudowaną widać po ukrytej zaślepce).
watch([cutSide, cutAt, res, builtCutKey], () => {
  const side = CUTS[cutSide.value];
  sw?.setCut(side ? { axis: side[0], sign: side[1], at: cutAt.value } : null);
  renderer?.setCutPreview(side && cutKey.value !== builtCutKey.value ? (sw?.cutPlane(res.value) ?? null) : null);
});
const foilIssues = computed(() => {
  const f = foil.value;
  if (!f) return "";
  const issues = [
    f.overflow ? "buffer overflow (lower res)" : "",
    f.nonManifoldEdges ? `${f.nonManifoldEdges} non-manifold edges` : "",
    f.openQuads ? `${f.openQuads} open quads` : "",
    f.check.intersections ? `${f.check.intersections} self-intersecting pairs` : "",
    f.check.binOverflow ? "self-intersection check incomplete (bin overflow)" : "",
    f.contact.binOverflow ? `target contact incomplete (${f.contact.binOverflow} missing bin entries)` : "",
    f.check.adjacencyErrors ? `${f.check.adjacencyErrors} adjacency errors` : "",
  ];
  return issues.filter(Boolean).join(" · ");
});

let sw: ShrinkwrapEngine | null = null;
let renderer: Renderer | null = null;
const camera = new OrbitCamera();
const actions = createActions(ui, { select: (ids) => sw?.select(ids), resetCamera: () => {
  if (reference.value) reference.value = new SheetCamera(reference.value.view);
  else camera.reset();
}, build: () => void rebuildFoil() });
const run = (id: string) => actions.find((a) => a.id === id)?.run();
let triCount = 0;
let frame = 0;

/** Arkusz rzutów obok modelu: `<model>.sheet.json` z obrazem i obwiedniami sylwetek; brak to brak arkusza. */
async function loadSheet(url: string | null, mesh: TargetMesh) {
  sheetAvailable.value = false;
  showReference(-1);
  sheetSpec.value = undefined;
  sheetViews.value = [];
  textureTab.value = false;
  frontPriority.value = 0;
  unlitSheet.value = false;
  if (sheetPreview.value) URL.revokeObjectURL(sheetPreview.value.image);
  sheetPreview.value = null;
  renderer?.setSheet(null);
  sheetImages = null;
  sheetPose = null;
  poseInfo.value = "";
  if (!url || !renderer) return;
  const specUrl = url.replace(/\.(glb|ply)$/i, ".sheet.json");
  const response = await fetch(specUrl).catch(() => null);
  // Serwer deweloperski na brakujący plik odpowiada 200 z index.html, więc liczy się typ treści.
  if (!response?.ok || !response.headers.get("content-type")?.includes("json")) return;
  const spec = (await response.json()) as SheetSpec;
  canPrioritize.value = spec.views.length > 1 && spec.views.some(v => v.camera[2] > 0.8 * Math.hypot(...v.camera));
  const base = new URL(specUrl, location.href);
  const blob = await (await fetch(new URL(spec.image, base))).blob();
  // Głębia obrazu: uint16 LE (0 najdalej) → [0, 1]; bez niej rzut nie porównuje głębi.
  const depth = spec.depth
    ? { ...spec.depth, data: Float32Array.from(new Uint16Array(await (await fetch(new URL(spec.depth.file, base))).arrayBuffer()), (v) => v / 65535) }
    : undefined;
  const bitmap = await createImageBitmap(blob);
  // Rejestracja z obwiedni (bez zapisanej pozy) jako podstawa; poza z arkusza przez `applyPose`.
  const storedViews = spec.views.filter((v) => v.pose);
  const views = registerSheet(mesh.positions, { ...spec, views: spec.views.map(({ pose: _, ...view }) => view) });
  renderer.setSheet({ image: bitmap, views, ...(depth ? { depth } : {}) });
  sheetSpec.value = spec;
  sheetViews.value = views;
  const from = spec.alignedFrom;
  let original: Promise<SheetImage> | null = null;
  sheetImages = {
    aligned: { image: bitmap, ...(depth ? { depth } : {}) },
    // Oryginał ma wymiary wyrównanego (`align.ts` wypieka w jego siatce) i własną głębię, gdy wyrównano też głębię.
    original: from
      ? () => (original ??= (async () => {
          const image = await createImageBitmap(await (await fetch(new URL(from.image, base))).blob());
          const own = depth && from.depth
            ? { ...depth, data: Float32Array.from(new Uint16Array(await (await fetch(new URL(from.depth, base))).arrayBuffer()), (v) => v / 65535) }
            : depth;
          return { image, ...(own ? { depth: own } : {}) };
        })())
      : null,
  };
  if (sheetOriginal.value) void applySheetImage();
  const fade = views.find((view) => view.fadeY)?.fadeY;
  if (fade) {
    profileTop = -Infinity;
    for (let i = 1; i < mesh.positions.length; i += 3) profileTop = Math.max(profileTop, mesh.positions[i]!);
    profileDepth.value = Math.round(((profileTop - (fade[0] + fade[1]) / 2) / 2) * 1000) / 10;
  }
  // Ogniskowa z Depth Pro (px obrazu): perspektywa dopasowania pozy; bez niej dobierana z sylwetki.
  const fov = spec.depth?.fov ?? spec.views[0]?.fov;
  const focal = spec.depth?.focal ?? (fov ? bitmap.width / 2 / Math.tan((fov * Math.PI) / 360) : 0);
  // Obraz wyrównany (`alignedFrom`, `assets/align.ts`) jest już zgięty do sylwetki przy tej rejestracji; poza by go rozjechała.
  sheetPose = spec.alignedFrom ? null : { spec, base: views, mesh, bitmap, focal, fitted: storedViews.length ? registerSheet(mesh.positions, spec) : null };
  if (storedViews.length === 1 && spec.views.length === 1) {
    const s = storedViews[0]!.pose!;
    poseInfo.value = describePose(s, s.focal, s.iouBefore, s.iou, true);
    fitPose.value = true;
  } else if (storedViews.length > 0) {
    const before = storedViews.reduce((acc, v) => acc + v.pose!.iouBefore, 0) / storedViews.length;
    const after = storedViews.reduce((acc, v) => acc + v.pose!.iou, 0) / storedViews.length;
    poseInfo.value = `${storedViews.length} views · IoU ${(100 * before).toFixed(1)} → ${(100 * after).toFixed(1)} % · from sheet`;
    fitPose.value = true;
  }
  void applyPose();
  sheetAvailable.value = true;
  sheetPreview.value = {
    profiles: views.some(view => view.fadeY),
    image: URL.createObjectURL(blob),
    original: spec.alignedFrom ? new URL(spec.alignedFrom.image, base).href : null,
    depth: Boolean(spec.depth),
    size: `${bitmap.width}×${bitmap.height}${spec.depth ? " · depth" : ""}${spec.views[0]?.perspective ? " · perspective" : ""}`,
  };
}

async function show(name: string, load: () => Promise<TargetMesh>, url: string | null = null) {
  if (!sw) return;
  error.value = "";
  status.value = `loading ${name}…`;
  modelName.value = name.replace(/\.[^.]+$/, "");
  try {
    const mesh = await load();
    // Budowa w toku pisze do buforów folii ze starym celem: nowy cel wchodzi dopiero po niej.
    await currentBuild;
    // Do zbudowania nowej folii widać sam nowy cel: bufory folii trzymają jeszcze starą.
    foil.value = null;
    builtKey.value = "";
    builtCutKey.value = "";
    buildInfo.value = "";
    analysis.value = null;
    loaded.value = false;
    target.value = null;
    triCount = 0;
    ui.view.active = "target";
    ui.view.target = "appearance";
    targetVisible.value = true;
    foilVisible.value = false;
    sw.loadTarget(mesh);
    // Obraz dekoduje przeglądarka; zepsuta tekstura nie blokuje modelu, tylko daje szarość.
    const image = mesh.texture
      ? await createImageBitmap(new Blob([mesh.texture.bytes as BlobPart], { type: mesh.texture.mimeType })).catch(() => undefined)
      : undefined;
    renderer?.setAppearance({
      ...(mesh.colors ? { colors: mesh.colors } : {}),
      ...(mesh.uvs ? { uvs: mesh.uvs } : {}),
      ...(image ? { image } : {}),
    });
    triCount = mesh.indices.length / 3;
    ui.selection = [0, 0, 0];
    sw.select(ui.selection);
    camera.reset();
    status.value = name;
    target.value = { name, vertices: mesh.positions.length / 3, triangles: triCount };
    await loadSheet(url, mesh);
    ui.view.foil = sheetAvailable.value ? "sheet" : (image && mesh.uvs) || mesh.colors ? "model" : "solid";
    buildInfo.value = "analyzing the model…";
    analysis.value = await sw.analyzeTarget();
    buildInfo.value = "";
    loaded.value = !gpuLost;
  } catch (e) {
    buildInfo.value = "";
    error.value = e instanceof Error ? e.message : String(e);
  }
}

// Budowa tylko na żądanie (przycisk build, klawisz b), po analizie celu.
function rebuildFoil() {
  // Eksport GLB liczy atlas w workerze na odczytanej folii, a potem wypieka ją z GPU: przebudowa w tym czasie by je rozjechała.
  if (!sw || !loaded.value || triCount === 0 || building.value || exporting.value) return currentBuild;
  return (currentBuild = buildNow(sw));
}

async function buildNow(sw: ShrinkwrapEngine) {
  const firstBuild = !foil.value;
  building.value = true;
  const key = settingsKey.value;
  const cut = cutKey.value;
  const start = performance.now();
  const seconds = () => ((performance.now() - start) / 1000).toFixed(1);
  const at = res.value;
  // Etap z silnika (submit po submicie), czas z zegara: oba odświeża ten sam napis.
  let stage = "starting";
  const show = () => (buildInfo.value = `${at}: ${stage}… ${seconds()} s`);
  const tick = setInterval(show, 100);
  show();
  try {
    foil.value = await sw.buildFoil(at, (label) => {
      stage = label;
      show();
    }, mudRes.value || undefined);
    buildInfo.value = `built in ${seconds()} s`;
    builtKey.value = key;
    builtCutKey.value = cut;
    renderer?.foilChanged();
    if (firstBuild) {
      ui.view.active = "foil";
      targetVisible.value = false;
      foilVisible.value = true;
    }
    // Nowa folia ma nowe id wierzchołków: stare zaznaczenie nic nie znaczy.
    if (ui.view.active === "foil") {
      ui.selection = [0, 0, 0];
      sw.select(ui.selection);
    }
  } catch (e) {
    buildInfo.value = "";
    if (!gpuLost) error.value = e instanceof Error ? e.message : String(e);
  } finally {
    clearInterval(tick);
    building.value = false;
  }
}

/** Folia do pliku OBJ, pobieranego przez przeglądarkę. */
async function exportObj() {
  if (!sw || !foil.value) return;
  const name = `${modelName.value || "foil"}-foil`;
  const text = foilToObj(await sw.readFoil(), name);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "model/obj" }));
  link.download = `${name}.obj`;
  link.click();
  URL.revokeObjectURL(link.href);
  exportInfo.value = `saved ${name}.obj`;
}

/** Bok atlasu tekstury eksportu GLB w tekselach. */
const BAKE_RESOLUTION = 2048;

/**
 * Folia do GLB z teksturą: atlas UV (xatlas), barwy wypieczone w przestrzeni UV tym samym kodem co tryb sheet (bez
 * arkusza tekstura celu, bez niej szarość), wyspy poszerzone o kilka tekseli, PNG z przeglądarki.
 */
async function exportGlb() {
  if (!sw || !renderer || !foil.value) return;
  const name = `${modelName.value || "foil"}-foil`;
  exporting.value = true;
  const start = performance.now();
  try {
    // Atlas w workerze (kilkadziesiąt sekund przy gęstej folii): pod przyciskiem etap i czas.
    let stage = "charts";
    const unwrapStart = performance.now();
    const report = () => (exportInfo.value = `unwrapping UVs: ${stage} · ${((performance.now() - unwrapStart) / 1000).toFixed(0)} s`);
    report();
    const tick = setInterval(report, 500);
    const atlas = await unwrapFoilInWorker(await sw.readFoil(), BAKE_RESOLUTION, (label) => {
      stage = label;
      report();
    }).finally(() => clearInterval(tick));
    exportInfo.value = `baking texture ${atlas.width}×${atlas.height}…`;
    const rgba = padAtlas(await renderer.bake(atlas), atlas.width, atlas.height);
    const canvas = new OffscreenCanvas(atlas.width, atlas.height);
    canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), atlas.width, atlas.height), 0, 0);
    const png = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([encodeGlb(atlas, png, name) as BlobPart], { type: "model/gltf-binary" }));
    link.download = `${name}.glb`;
    link.click();
    URL.revokeObjectURL(link.href);
    exportInfo.value = `saved ${name}.glb in ${((performance.now() - start) / 1000).toFixed(1)} s`;
  } catch (e) {
    exportInfo.value = "";
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    exporting.value = false;
  }
}

function pickModel() {
  const entry = models.value.find((m) => m.url === modelUrl.value);
  if (entry) void show(`${entry.name}.${entry.format}`, () => loadModel(entry.url), entry.url);
}

async function openFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // Ten sam plik wybrany drugi raz też ma wczytać model.
  input.value = "";
  if (file) await loadFile(file);
}

async function loadFile(file: File) {
  modelUrl.value = "";
  await show(file.name, async () => parseModel(file.name, await file.arrayBuffer()));
}

/**
 * Upuszczenie pliku gdziekolwiek na stronę. Na `window`, nie na canvasie: panele zajmują część ekranu, a upuszczenie
 * obok celu nie powinno otwierać pliku w nowej karcie, co przeglądarka robi domyślnie.
 */
const dragging = ref(false);
let dragDepth = 0;
const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
function onDragEnter(event: DragEvent) {
  if (!hasFiles(event)) return;
  dragDepth++;
  dragging.value = true;
}
function onDragLeave(event: DragEvent) {
  if (!hasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dragging.value = false;
}
function onDragOver(event: DragEvent) {
  if (!hasFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
}
function onDrop(event: DragEvent) {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dragging.value = false;
  const file = event.dataTransfer?.files[0];
  if (file) void loadFile(file);
}
const DRAG_EVENTS = { dragenter: onDragEnter, dragleave: onDragLeave, dragover: onDragOver, drop: onDrop } as const;

function onKey(event: KeyboardEvent) {
  if (sheetDialog.value?.open) return;
  if (event.key === "Escape" && reference.value) {
    showReference(-1);
    return;
  }
  // Tab przełącza obiekt także z fokusem na liście, a nie przenosi fokusu.
  if (event.key !== "Tab" && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return;
  const action = actions.find((a) => a.key === event.key);
  if (!action) return;
  event.preventDefault();
  action.run();
}

function attachPointer(el: HTMLCanvasElement) {
  let drag: { button: number; x: number; y: number; moved: number } | null = null;
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  el.addEventListener("pointerdown", (e) => {
    drag = { button: e.button, x: e.clientX, y: e.clientY, moved: 0 };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag = { ...drag, x: e.clientX, y: e.clientY, moved: drag.moved + Math.abs(dx) + Math.abs(dy) };
    if (drag.button === 0) {
      const c = reference.value;
      if (c) {
        c.panX += dx * c.span / el.clientHeight;
        c.panY += dy * c.span / el.clientHeight;
      } else camera.orbit(dx, dy);
    }
  });
  el.addEventListener("pointerup", (e) => {
    el.releasePointerCapture(e.pointerId);
    const click = drag && drag.moved < 4 ? drag.button : null;
    drag = null;
    if (click === null || !renderer || !sw) return;
    const rect = el.getBoundingClientRect();
    const scale = el.width / rect.width;
    void renderer.pick((e.clientX - rect.left) * scale, (e.clientY - rect.top) * scale)?.then(({ ids, hit }) => {
      if (click === 0) {
        ui.selection = ids;
        sw?.select(ids);
      }
      if (click === 2 && hit) (reference.value ?? camera).center(hit);
    });
  });
  el.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (reference.value) reference.value.zoom(e.deltaY, (e.offsetX - el.clientWidth / 2) / el.clientHeight, e.offsetY / el.clientHeight - 0.5);
      else camera.zoom(e.deltaY);
    },
    { passive: false },
  );
}

const gizmoBasis = shallowRef(camera.basis());
let gizmoKey = "";

function loop() {
  const key = `${camera.yaw},${camera.pitch}`;
  if (key !== gizmoKey) {
    gizmoKey = key;
    gizmoBasis.value = camera.basis();
  }
  const el = canvas.value;
  if (el && renderer) {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(el.clientWidth * dpr));
    const height = Math.max(1, Math.round(el.clientHeight * dpr));
    if (el.width !== width || el.height !== height) {
      el.width = width;
      el.height = height;
    }
    Object.assign(renderer.view, ui.view, targetVisible.value ? {} : { target: "hidden" }, foil.value && foilVisible.value ? {} : { foil: "hidden" });
    renderer.draw(reference.value ?? camera, triCount);
  }
  frame = requestAnimationFrame(loop);
}

onMounted(async () => {
  window.addEventListener("keydown", onKey);
  for (const [name, handler] of Object.entries(DRAG_EVENTS)) window.addEventListener(name, handler as EventListener);
  try {
    sw = await createEngine();
    // Utrata urządzenia (przeglądarka zabiła GPU po zbyt długiej pracy albo braku pamięci): bufory przepadły, dalsze
    // budowy nie mają sensu do przeładowania strony.
    void sw.device.lost.then((info) => {
      if (info.reason === "destroyed") return;
      gpuLost = true;
      loaded.value = false;
      building.value = false;
      buildInfo.value = "";
      error.value = `The GPU was reset by the browser (${info.message || "device lost"}). Reload the page to continue.`;
    });
    // Ustawienia budowy z panelu: watch działa dopiero na zmianę, więc stan początkowy idzie do silnika tu.
    sw.setMud(mudKind.value);
    sw.setNarrow(narrowOn.value);
    sw.setAdaptive(meshKind.value === "adaptive");
    sw.setWrap(wrapOn.value);
    sw.setPullEdge(edgeOn.value);
    sw.setStrain(strainOn.value);
    sw.setCrease(creaseOn.value);
    sw.setMap(mapOn.value);
    sw.setMembrane(membraneOn.value);
    sw.setHold(holdOn.value);
    sw.setRelax(relaxOn.value);
    sw.setCollapse(collapseOn.value);
    sw.setRepair(repairOn.value ? repairRounds.value : 0);
    sw.setSimplify(simplifyOn.value);
    sw.setFlip(flipOn.value);
    sw.setFaceBias(faceBiasOn.value ? 1 : 0);
    syncScaledParams();
    sw.setVisibilityThreshold(threshold.value);
    const side = CUTS[cutSide.value];
    sw.setCut(side ? { axis: side[0], sign: side[1], at: cutAt.value } : null);
    sw.setMirror(mirrorOn.value);
    sw.setLid(lidOn.value);
    renderer = await Renderer.create(sw, canvas.value!);
    attachPointer(canvas.value!);
    frame = requestAnimationFrame(loop);
    if (!dev) {
      status.value = "open a model to wrap";
      return;
    }
    models.value = await fetch("/models.json")
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);
    status.value = models.value.length ? "pick a model" : "no model catalog: bun scripts/link-models.ts";
    const first = models.value[0];
    if (first) {
      modelUrl.value = first.url;
      pickModel();
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }
});

onUnmounted(() => {
  cancelAnimationFrame(frame);
  window.removeEventListener("keydown", onKey);
  for (const [name, handler] of Object.entries(DRAG_EVENTS)) window.removeEventListener(name, handler as EventListener);
});
</script>

<template>
  <img v-if="reference" class="reference" :style="referenceStyle" :src="sheetImage" alt="" />
  <canvas ref="canvas" :style="reference ? { opacity: modelOpacity / 100, cursor: 'grab' } : {}" />
  <Gizmo :basis="reference?.view ?? gizmoBasis" @snap="snap" />
  <div class="header">
    <div class="header-pill">
      <div class="group" title="Tab">
        <button v-for="o in OBJECTS" :key="o" :class="{ active: ui.view.active === o }" @click="ui.view.active !== o && run('toggle-active')">
          {{ o }}
        </button>
      </div>
      <div v-if="dev" class="group">
        <button
          v-for="m in SELECT_MODES"
          :key="m.mode"
          :class="{ active: ui.view.mode === m.mode, icon: true }"
          :title="`${m.mode} ${m.label}`"
          @click="run(`select-${m.label}`)"
        >
          <svg viewBox="0 0 16 16" width="16" height="16">
            <rect x="2.5" y="2.5" width="11" height="11" :class="{ fill: m.mode === 3 }" />
            <line v-if="m.mode === 2" x1="2.5" y1="13.5" x2="13.5" y2="13.5" class="accent" />
            <circle v-if="m.mode === 1" cx="2.5" cy="13.5" r="2.2" class="dot" />
          </svg>
        </button>
      </div>
    </div>
    <div class="header-pill">
      <label>
        <input v-model="targetVisible" type="checkbox" title="show target" />
        target
        <select v-model="ui.view.target" :disabled="!targetVisible">
          <option v-for="d in targetDisplays" :key="d" :value="d">{{ d }}</option>
        </select>
      </label>
      <button :disabled="!foil" title="swap target / foil visibility" @click="swapVisible">⇄</button>
      <label :class="{ off: !foil }">
        <input v-model="foilVisible" type="checkbox" :disabled="!foil" title="show foil" />
        foil
        <select v-model="ui.view.foil" :disabled="!foil || !foilVisible">
          <option v-for="d in foilDisplays" :key="d" :value="d">{{ d }}</option>
        </select>
      </label>
      <label title="draw triangle wireframe edges">
        <input v-model="ui.view.wire" type="checkbox" />
        wire
      </label>
    </div>
  </div>
  <!-- Pusta scena: bez modelu pierwszy ekran mówi, co zrobić. -->
  <div v-if="!modelName" class="empty-scene">
    <div class="empty-text">drop a .glb or .ply here</div>
    <label class="button">
      open a model
      <input type="file" accept=".glb,.ply" hidden @change="openFile" />
    </label>
  </div>
  <div v-if="dragging" class="dropping">drop to load</div>
  <div class="panel stages">
    <section>
      <div class="title">1 · model</div>
      <div class="row">
        <select v-if="dev" v-model="modelUrl" @change="pickModel">
          <option value="" disabled>model…</option>
          <optgroup v-for="set in sets" :key="set" :label="set">
            <option v-for="m in models.filter((x) => x.set === set)" :key="m.url" :value="m.url">
              {{ m.name }}.{{ m.format }} ({{ m.sizeMb }} MB)
            </option>
          </optgroup>
        </select>
        <label class="button" title="open a .glb or .ply model">
          {{ dev ? "import" : "open .glb / .ply" }}
          <input type="file" accept=".glb,.ply" hidden @change="openFile" />
        </label>
      </div>
      <div class="muted">{{ status }}</div>
    </section>
    <div v-if="sheetPreview" class="tabs">
      <button :class="{ active: !textureTab }" @click="textureTab = false; showReference(-1)">foil</button>
      <button :class="{ active: textureTab }" @click="previewTexture">texture</button>
    </div>
    <section v-if="!textureTab" :class="{ off: !loaded }">
      <div class="title">2 · foil</div>
      <label title="finest voxel grid of the foil: higher follows more detail and takes longer">
        resolution
        <select v-model.number="res">
          <option v-for="r in RESOLUTIONS" :key="r" :value="r">{{ r }}</option>
        </select>
      </label>
      <label title="Grid for carving and digging. Auto follows foil resolution. A finer grid is cached for reuse across lower foil resolutions.">
        mud res
        <select v-model.number="mudRes">
          <option :value="0">auto</option>
          <option v-for="r in RESOLUTIONS.filter(n => n >= res)" :key="r" :value="r">{{ r }}</option>
        </select>
      </label>
      <label title="pull foil vertices to this distance from the target (% of model size)">
        {{ dev ? "pull" : "offset" }}
        <select v-model="pullOffset">
          <option :value="null">off</option>
          <option v-for="o in PULLS" :key="o" :value="o">{{ o }} %</option>
        </select>
      </label>
      <label v-if="pullOffset !== null" title="keep the foil at least ¼ of its edge length from the target: smoother on details smaller than a triangle and sharp creases, but looser the lower the resolution">
        edge
        <input v-model="edgeOn" type="checkbox" />
      </label>
      <label v-if="pullOffset !== null && wrapOn && mapOn" title="Resist stretching and compression during wrapping. Vertices can slide along the target without increasing the requested offset.">
        strain
        <input v-model="strainOn" type="checkbox" />
      </label>
      <label v-if="meshKind === 'adaptive' || simplifyOn" title="shape tolerance of merging and simplification (% of model size)">
        {{ dev ? "tol" : "simplify hidden" }}
        <select v-model.number="tolerance">
          <option v-for="t in TOLERANCES" :key="t" :value="t">{{ t }} %</option>
        </select>
      </label>
      <label title="collapse edges of self-intersecting, needle and flipped triangles at the end of the build">
        repair
        <input v-model="repairOn" type="checkbox" />
      </label>
      <label title="cut plane: everything on this side of it is removed after the mud is built, so the foil closes with a cap there; snapped to a voxel wall">
        cut
        <select v-model="cutSide">
          <option v-for="(_, side) in CUTS" :key="side" :value="side">{{ side }}</option>
        </select>
      </label>
      <label v-if="cutSide !== 'off'" title="position of the cut plane along its axis, model space [-1, 1]">
        <input v-model.number="cutAt" class="cut-at" type="range" min="-1" max="1" step="0.005" />
        {{ cutAt.toFixed(3) }}
      </label>
      <label v-if="cutSide !== 'off'" title="mirror the kept half across the cut plane right after pulling it onto the plane; repair, measurements and the sheet run on the whole foil">
        mirror
        <input v-model="mirrorOn" type="checkbox" />
      </label>
      <label v-if="cutSide !== 'off' && (mudKind === 'flood' || carveDepth > 0)" :title="mudKind === 'views' ? 'Block digging rays entering the grid on the discarded side of the cut. Through lines are unchanged.' : 'Block flood from entering through the cut plane.'">
        lid
        <input v-model="lidOn" type="checkbox" />
      </label>
      <template v-if="dev">
        <div class="title">advanced</div>
        <label>
          mud
          <select v-model="mudKind">
            <option value="flood">flood</option>
            <option value="views">views</option>
          </select>
        </label>
        <label title="Ignore strands and specks with little surface area up to this radius (% of model size).">
          min feature
          <select v-model.number="minFeature">
            <option v-for="r in MIN_FEATURES" :key="r" :value="r">{{ r === 0 ? "off" : r + " %" }}</option>
          </select>
        </label>
        <label title="close tunnels: air passages narrower than this (% of model size) are plugged with mud">
          tunnels
          <select v-model.number="tunnelWidth">
            <option v-for="w in TUNNELS" :key="w" :value="w">{{ w === 0 ? "off" : w + " %" }}</option>
          </select>
        </label>
        <label v-if="mudKind === 'views'" title="shallow digging depth (% of model size)">
          dig
          <select v-model.number="carveDepth">
            <option v-for="d in DIGS" :key="d" :value="d">{{ d === 0 ? "off" : d + " %" }}</option>
          </select>
        </label>
        <label v-if="mudKind === 'views'" title="lines that pass through also through gaps narrower than the carving corridor (between fingers); blind ones stay closed">
          narrow
          <input v-model="narrowOn" type="checkbox" />
        </label>
        <label v-if="mudKind === 'views'" title="smoothing reach after carving (% of model size, converted to rounds)">
          smooth
          <select v-model.number="smoothRounds">
            <option v-for="n in SMOOTHS" :key="n" :value="n">{{ n === 0 ? "off" : n + " %" }}</option>
          </select>
        </label>
        <label title="preserve head/face geometry (y ≥ 0.62): keep full Surface Nets resolution, tighten QEM error limit (0.2×), and boost visibility in face crevices">
          face bias
          <input v-model="faceBiasOn" type="checkbox" />
        </label>
        <label v-if="repairOn" title="at most this many rounds of collapsing edges of self-intersecting, needle and flipped triangles at the end of the build; once a round collapses nothing, the rest change nothing">
          repair rounds
          <select v-model.number="repairRounds">
            <option v-for="n in REPAIRS" :key="n" :value="n">{{ n }}</option>
          </select>
        </label>
      </template>
      <button class="build" :class="{ active: stale && !building }" :disabled="building || exporting || !stale || !loaded" title="build the foil with these settings (b)" @click="rebuildFoil">
        {{ building ? "building…" : stale ? "build" : "built" }}
      </button>
      <div v-if="building" class="progress" />
      <div class="muted">{{ buildInfo }}</div>
    </section>
    <section v-else-if="sheetPreview">
      <div class="title">2 · texture</div>
      <button class="sheet-preview" title="enlarge sheet" @click="sheetDialog?.showModal()">
        <img :src="sheetImage" alt="sheet image" />
      </button>
      <dialog ref="sheetDialog" aria-label="projection sheet" @click="sheetDialog?.close()">
        <img :src="sheetImage" alt="sheet image" title="click a view to use it as background" @click="pickReference" />
      </dialog>
      <div class="muted">{{ sheetPreview.size }}</div>
      <div class="title">background</div>
      <div class="muted">pick a view or click an axis</div>
      <div class="tabs">
        <button v-for="(entry, i) in sheetSpec?.views" :key="i" :class="{ active: referenceIndex === i }"
          @click="showReference(i)">{{ entry.name }}</button>
      </div>
      <template v-if="reference">
        <label for="model-opacity">model opacity <output>{{ modelOpacity }} %</output></label>
        <input id="model-opacity" v-model.number="modelOpacity" type="range" min="0" max="100" />
        <div class="muted">drag to pan · wheel to zoom</div>
        <div class="tabs">
          <button @click="run('reset-camera')">fit · R</button>
          <button @click="showReference(-1)">orbit · Esc</button>
        </div>
      </template>
      <div class="title">preview</div>
      <label>unlit<input v-model="unlitSheet" type="checkbox" /></label>
      <label>wire<input v-model="ui.view.wire" type="checkbox" /></label>
      <div class="title">projection · GLB</div>
      <template v-if="canPrioritize">
        <label title="Prefer the front image on front-facing surfaces. At 0% all views blend by angle.">
          front priority
          <output>{{ frontPriority }} %</output>
        </label>
        <input v-model.number="frontPriority" aria-label="front priority" type="range" min="0" max="100" />
        <div class="tabs">
          <button :class="{ active: frontPriority === 0 }" @click="frontPriority = 0">blend</button>
          <button :class="{ active: frontPriority === 100 }" @click="frontPriority = 100">front</button>
        </div>
      </template>
      <label v-if="sheetPreview.profiles" title="Use side projections on the head in sheet preview and GLB texture export">
        head profiles
        <input v-model="headProfiles" type="checkbox" />
      </label>
      <label v-if="sheetPreview.profiles && headProfiles" title="side projections reach this far down from the top of the model (% of model size, middle of the blend); below it the front and back views">
        <input v-model.number="profileDepth" class="cut-at" type="range" min="0" max="100" step="0.5" />
        {{ profileDepth.toFixed(1) }} %
      </label>
      <label v-if="sheetPreview.original" title="project and show the image before it was bent to the model silhouette (same registration; also used by the GLB texture export)">
        original
        <input v-model="sheetOriginal" type="checkbox" />
      </label>
      <label v-if="!sheetPreview.original" title="fit the front camera (yaw, pitch, roll, scale, offset; perspective from the Depth Pro field of view) to the image silhouette instead of the bounding-box registration">
        fit pose
        <input v-model="fitPose" type="checkbox" />
      </label>
      <label v-if="sheetPreview.depth" title="compare the image depth with the target and drop the projection where they disagree; off projects the sheet onto the surface without it">
        depth aware
        <input v-model="depthAware" type="checkbox" />
      </label>
      <label v-if="sheetPreview.depth && depthAware" title="depth test tolerance in spreads of the image-to-target depth fit: lower drops the projection at smaller disagreement">
        <input v-model.number="depthTolerance" class="cut-at" type="range" min="0.5" max="8" step="0.25" />
        {{ depthTolerance.toFixed(2) }}
      </label>
    </section>
    <section :class="{ off: !foil || stale || building }">
      <div class="title">3 · export</div>
      <div class="row">
        <button :disabled="!foil || building || exporting" title="download the foil as Wavefront OBJ" @click="exportObj">obj</button>
        <button :disabled="!foil || building || exporting" title="download the foil as GLB with its colors baked into a texture (sheet colors when a sheet is loaded)" @click="exportGlb">glb + texture</button>
      </div>
      <div v-if="exporting" class="progress" />
      <div v-if="exportInfo" class="muted">{{ exportInfo }}</div>
    </section>
  </div>
  <!-- Po prawej: informacje (cel, folia), pod nimi skróty po kliknięciu `?`. -->
  <div class="side">
  <div class="panel info">
    <div class="heading">
      <div class="title">{{ target ? "target" : "" }}</div>
      <button :class="{ active: ui.help }" title="keyboard and mouse (?)" @click="ui.help = !ui.help">?</button>
    </div>
    <dl v-if="target" class="facts">
      <dt>file</dt>
      <dd :title="target.name">{{ target.name }}</dd>
      <dt>vertices</dt>
      <dd>{{ count(target.vertices) }}</dd>
      <dt>triangles</dt>
      <dd>{{ count(target.triangles) }}</dd>
    </dl>
    <template v-if="dev && analysis">
      <div class="muted">
        symmetry θ {{ ((analysis.symmetry.theta * 180) / Math.PI).toFixed(1) }}° · offset {{ analysis.symmetry.offset.toFixed(3) }} · misfit
        {{ (analysis.symmetry.misfit / analysis.h).toFixed(2) }} h
      </div>
      <Histogram v-if="ui.view.target === 'visibility'" v-model="threshold" :bins="analysis.visibility" :max="VIS_HIST_MAX" />
    </template>
    <template v-if="foil">
      <div class="title">foil</div>
      <dl class="facts">
        <dt>vertices</dt>
        <dd>{{ count(foil.vertCount) }}</dd>
        <dt>triangles</dt>
        <dd>{{ count(foil.triCount) }}</dd>
        <template v-if="target">
          <dt>reduction</dt>
          <dd>{{ (target.triangles / Math.max(1, foil.triCount)).toFixed(1) }}×</dd>
        </template>
        <template v-if="dev">
          <dt>χ</dt>
          <dd>{{ foil.vertCount - foil.edgeCount + foil.triCount }}</dd>
          <dt title="connected pieces of the foil">pieces</dt>
          <dd>{{ foil.components }}</dd>
          <dt title="handles summed over the pieces: pieces − χ/2">genus</dt>
          <dd>{{ foil.components - (foil.vertCount - foil.edgeCount + foil.triCount) / 2 }}</dd>
        </template>
      </dl>
      <template v-if="dev">
      <div class="muted">area {{ foil.area.toFixed(4) }} · volume {{ foil.volume.toFixed(4) }}</div>
      <div class="muted">mud repairs {{ foil.repairs }} · collapses {{ foil.collapses }} · flips {{ foil.flips }} · simplified {{ foil.simplified }} · repaired {{ foil.repaired }} in {{ foil.repairRounds }} rounds · h {{ foil.h.toFixed(4) }}</div>
      <div class="muted" title="distance from the target to the foil, measured from the target; s = skin">
        gap max {{ foil.gap.max.toFixed(2) }} h · mean {{ foil.gap.mean.toFixed(2) }} h (s {{ (foil.skin / foil.h).toFixed(2) }} h)<template v-if="foil.gap.unreached">
          · <span :style="{ color: COLORS.deep }" title="purple in the target gap display">{{ foil.gap.unreached }} target triangles deeper than the band</span></template>
      </div>
      <div class="muted">
        <span :style="{ color: COLORS.intersection }" title="red: pairs of foil triangles without a shared vertex that cross each other">■ self-intersections {{ foil.check.intersections }}</span> ·
        <span :style="{ color: COLORS.flipped }" title="purple: triangles facing into the target (against the distance field), e.g. chords cutting through it">■ flipped {{ foil.check.flipped }}</span> ·
        <span :style="{ color: COLORS.needle }" title="orange: quality 4√3·area/Σ edge² below 0.1">■ needles {{ foil.check.needles }}</span> ·
        <span title="triangles with an edge shorter than 0.05 h (not colored, mostly needles too)">short edges {{ foil.check.shortEdges }}</span> · worst quality {{ foil.check.minQuality.toFixed(3) }} ·
        <span title="vertex degree (triangles around a vertex): highest, and vertices above 10">degree max {{ foil.check.maxDegree }} · above 10 {{ foil.check.highDegree }}</span>
      </div>
      <div class="muted">
        <span title="edges whose two triangles differ by more than 60° / 90°">folds {{ foil.check.folds }} · sharp {{ foil.check.sharpFolds }}</span> ·
        <span title="distance to target (exact up to 0.75 h). Held counts vertices excluded from regular contact. Membrane can still move them.">contact {{ foil.contact.min.toFixed(2) }}–{{ foil.contact.max.toFixed(2) }} h · held {{ foil.contact.frozen }}</span>
      </div>
      <CoverHistogram :bins="foil.cover" />
      </template>
      <div v-if="foilIssues" class="error">{{ foilIssues }}</div>
    </template>
    <template v-if="fitPose && poseInfo">
      <div class="title">sheet pose</div>
      <div class="muted">{{ poseInfo }}</div>
    </template>
    <template v-if="dev && ui.selection.some((id) => id > 0)">
      <div class="title">selection</div>
      <div class="muted">{{ ui.view.active }} · {{ ui.selection.filter((id) => id > 0).join(", ") }}</div>
    </template>
    <div v-if="error" class="error">{{ error }}</div>
  </div>
  <HelpPanel v-if="ui.help" :actions="actions" :hints="POINTER_HINTS" />
  </div>
</template>

<style scoped>
.reference {
  position: fixed;
  pointer-events: none;
  user-select: none;
}
canvas {
  position: relative;
}
.header {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
}
.header-pill {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  background: rgba(15, 18, 22, 0.85);
  border: 1px solid #2a3038;
  border-radius: 6px;
}
.group {
  display: flex;
}
.group button {
  border-radius: 0;
}
.group button:first-child {
  border-radius: 4px 0 0 4px;
}
.group button:last-child {
  border-radius: 0 4px 4px 0;
}
button.icon {
  display: flex;
  align-items: center;
  padding: 3px 6px;
}
svg rect,
svg line {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.2;
}
svg rect.fill {
  fill: currentColor;
  fill-opacity: 0.55;
}
svg line.accent {
  stroke-width: 3;
}
svg circle.dot {
  fill: currentColor;
}
.panel {
  position: fixed;
  top: 12px;
  display: flex;
  gap: 6px;
  padding: 8px 10px;
  background: rgba(15, 18, 22, 0.85);
  border: 1px solid #2a3038;
  border-radius: 6px;
}
/* Etapy po lewej, od góry do dołu: model, budowa folii, eksport; etap bez wejścia jest przygaszony. */
.stages {
  box-sizing: border-box;
  scrollbar-width: thin;
  scrollbar-color: #475260 transparent;
  accent-color: #ff9a38;
  left: 12px;
  width: 254px;
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  flex-direction: column;
  gap: 10px;
}
.stages section {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.stages section + section {
  padding-top: 8px;
  border-top: 1px solid #2a3038;
}
.stages section.off {
  opacity: 0.45;
  pointer-events: none;
}
.stages label {
  justify-content: space-between;
  gap: 12px;
}
.stages .row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.stages .row select {
  flex: 1;
  min-width: 0;
}
.stages .build {
  margin-top: 4px;
}
.stages button:disabled {
  cursor: default;
  opacity: 0.6;
}
.empty-scene {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  pointer-events: none;
}
.empty-scene .button {
  pointer-events: auto;
}
.empty-text {
  padding: 28px 44px;
  border: 1px dashed rgba(255, 255, 255, 0.25);
  border-radius: 6px;
  font-size: 15px;
}
.dropping {
  position: fixed;
  inset: 12px;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px dashed #ff8c1a;
  border-radius: 8px;
  background: rgba(12, 14, 18, 0.6);
  font-size: 15px;
  pointer-events: none;
}
/* Pasek bez procentów: silnik nie raportuje postępu w trakcie przebiegu, tylko że trwa. */
.progress {
  height: 3px;
  border-radius: 2px;
  background: linear-gradient(90deg, transparent 0%, #ff8c1a 50%, transparent 100%) 0 0 / 50% 100% no-repeat #1b2027;
  animation: progress 1.2s linear infinite;
}
@keyframes progress {
  from {
    background-position: -100% 0;
  }
  to {
    background-position: 200% 0;
  }
}
.cut-at {
  width: 110px;
}
/* Podgląd obrazu rzutu: przezroczystość na szachownicy, klik powiększa. */
.tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
}
.sheet-preview {
  padding: 0;
  cursor: zoom-in;
  border: 1px solid #2f3640;
  border-radius: 4px;
  background: repeating-conic-gradient(#20252c 0% 25%, #171b21 0% 50%) 50% / 16px 16px;
}
.sheet-preview img {
  display: block;
  width: 100%;
  max-height: 150px;
  object-fit: contain;
}
dialog {
  background: #171b21;
  border: 1px solid #475260;
  padding: 0;
}
dialog::backdrop {
  background: #000a;
}
dialog img {
  display: block;
  max-width: 90vw;
  max-height: 85vh;
  cursor: pointer;
}
/* Jak N-panel w Blenderze: informacje po prawej, pod nimi nic, gizmo w rogu. */
/* Prawa kolumna: panel informacji, pod nim skróty. */
.side {
  position: fixed;
  top: 12px;
  right: 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-height: calc(100vh - 128px);
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: #475260 transparent;
}
@media (max-width: 1480px) {
  .side {
    top: 62px;
    max-height: calc(100vh - 178px);
  }
}
.info {
  position: static;
  width: auto;
  flex-direction: column;
  gap: 4px;
}
.info:has(.facts) {
  width: 340px;
}
.heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.heading button {
  padding: 1px 8px;
}
/* Klucz po lewej, wartość po prawej, liczby w jednej kolumnie. */
.facts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 1px 12px;
  margin: 0 0 4px;
}
.facts dt {
  color: #8a929c;
}
.facts dd {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title {
  margin-top: 4px;
  color: #c9d1d9;
  font-weight: 600;
}
.title:first-child {
  margin-top: 0;
}
select,
button,
.button {
  font: inherit;
  color: inherit;
  background: #1b2027;
  border: 1px solid #2f3640;
  border-radius: 4px;
  padding: 3px 8px;
  cursor: pointer;
}
select {
  max-width: 320px;
}
label {
  display: flex;
  align-items: center;
  gap: 4px;
}
button.active {
  border-color: #ff8c1a;
  color: #ffb066;
}
.muted {
  color: #8a929c;
}
.error {
  color: #ff6b6b;
  white-space: pre-wrap;
}
</style>
