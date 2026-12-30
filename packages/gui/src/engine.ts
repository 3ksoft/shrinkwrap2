// Silnik z artefaktu plus jedyne miejsce, które wpisuje `params` (README: jeden
// główny bufor uniformów, wpisywany w całości).
import {
  CELL_GROUP,
  defineShrinkwrapFromArtifact,
  JUMP_STEPS,
  ADAPT_LEVELS,
  ADAPT_TOLERANCE,
  PULL_OFFSET,
  WRAP_EDGE_OFFSET,
  WRAP_SCALE_ROUNDS,
  CREASE_ROUNDS,
  MAP_ROUNDS,
  PULL_ROUNDS,
  RELAX_ROUNDS,
  COLLAPSE_ROUNDS,
  SEAM_ROUNDS,
  SIMPLIFY_ROUNDS,
  REPAIR_ROUNDS,
  FLIP_ROUNDS,
  BALANCE_ROUNDS,
  COVER_HIST_BINS,
  GAP_HIST_BINS,
  CHECK_BIN,
  GAP_HIST_MAX,
  CARVE_LINES,
  CARVE_DEPTH,
  CARVE_SMOOTH,
  COMPONENT_ROUNDS,
  TUNNEL_MAX_RADIUS,
  TUNNEL_ROUNDS,
  CARVE_WIDTH,
  LIMITS,
  LINE_GROUP,
  SKIN_FLOOR,
  SYM_LEVELS,
  SYM_OFFSETS,
  SYM_THETAS,
  UNIFORM_STRIDE,
  VIEW_CONE,
  VIS_HIST_AREA_SCALE,
  targetBinRes,
  WRAP_ITERATIONS,
  WRAP_SUBSTEPS,
  wideWorkgroups,
} from "@shrinkwrap/engine";
import type { ComputePassRunner } from "@sandblaster/core";
import type { TargetMesh } from "./mesh";
import type { FoilMesh } from "./obj";

export type ShrinkwrapEngine = Awaited<ReturnType<typeof createEngine>>;

/** Rundy floodu (po trzy osie) w runtime: stała liczba zamiast czekania na zbieżność. */
const FLOOD_ROUNDS = 8;
/** Przejścia seed → flood → naprawa konfiguracji krytycznych, też stała liczba. */
const REPAIR_PASSES = 4;
/**
 * Docelowy czas jednego submitu długiej pętli budowy folii (ms). Przeglądarka zabija GPU po kilku sekundach jednego
 * submitu, a między submitami maluje klatki.
 */
const SUBMIT_MS = 100;
/** Żądany skin: praktycznie zero, więc engine bierze podłogę SKIN_FLOOR · h. */
const SKIN = 1e-9;
/** Własności celu (widoczność, symetria) liczy się raz po wczytaniu, w najwyższej rozdzielczości kratki. */
const ANALYSIS_RES = LIMITS.MAX_GRID_RES;

/** Własności samego celu, niezależne od folii i jej rozdzielczości. */
export interface TargetAnalysis {
  /** Histogram widoczności celu ważony polem (VIS_HIST_BINS koszyków na [0, VIS_HIST_MAX]). */
  visibility: number[];
  /** Pionowa płaszczyzna symetrii: normalna (cos θ, 0, sin θ), n·x = offset; misfit = średnia odległość odbić od celu. */
  symmetry: { theta: number; offset: number; misfit: number };
  h: number;
}

export interface FoilStats {
  vertCount: number;
  edgeCount: number;
  triCount: number;
  area: number;
  volume: number;
  nonManifoldEdges: number;
  openQuads: number;
  overflow: number;
  /** Krawędzie krótsze niż COLLAPSE_EDGE · h zapadnięte po Surface Nets. */
  collapses: number;
  /** Flipy krawędzi po relaksacji. */
  flips: number;
  /** Wierzchołki usunięte upraszczaniem QEM. */
  simplified: number;
  /** Wierzchołki usunięte naprawą przecięć i odwróconych. */
  repaired: number;
  /** Rundy naprawy, które coś zwinęły; równe limitowi `setRepair` znaczy, że naprawa nie doszła do zbieżności. */
  repairRounds: number;
  /** Kawałki folii (spójne składowe po krawędziach); genus = kawałki − χ/2. */
  components: number;
  /** Próbki powietrza zamienione w błotko przez naprawę konfiguracji krytycznych. */
  repairs: number;
  /** Skin po podłodze: max(skin, SKIN_FLOOR · h); poniżej błotko przestaje być szczelne. */
  skin: number;
  h: number;
  /** Odległość od celu do folii od strony celu, w h: maksimum, średnia ważona polem, trójkąty celu głębiej niż pas. */
  gap: { max: number; mean: number; unreached: number };
  /** Kontrola siatki: pary trójkątów, które się przecinają, igły, najgorsza jakość, przepełnione kubełki. */
  check: { intersections: number; needles: number; minQuality: number; binOverflow: number; flipped: number; adjacencyErrors: number; shortEdges: number; folds: number; sharpFolds: number; maxDegree: number; highDegree: number };
  /** Odległość wierzchołków folii z masą od celu w h (dokładnie do zasięgu kubełków celu), wierzchołki bez masy po owijaniu, przepełnienie kubełków celu. */
  contact: { min: number; max: number; frozen: number; binOverflow: number };
  /** Pokrycie: pole folii w koszykach log₂(pole widocznego celu najbliższego trójkątowi / pole trójkąta), COVER_HIST_BINS na [−COVER_HIST_LOG2, COVER_HIST_LOG2]; pokrycie 0 w pierwszym. */
  cover: number[];
}

/** Płaszczyzna odcięcia: oś, strona odcięta (znak normalnej) i położenie w układzie modelu. */
export type Cut = { axis: 0 | 1 | 2; sign: 1 | -1; at: number };
/** Płaszczyzna jak w `cutCell`: odcięte n · x > offset. */
export type CutPlane = { normal: [number, number, number]; offset: number };

type ParamsRecord = {
  gravity: [number, number, number];
  dt: number;
  origin: [number, number, number];
  h: number;
  selectedVertices: [number, number, number];
  res: number;
  damping: number;
  stretchCompliance: number;
  skin: number;
  ramp: number;
  targetTriCount: number;
  visibilityThreshold: number;
  viewCone: number;
  adaptTolerance: number;
  pullOffset: number;
  pullEdge: number;
  carveDepth: number;
  minFeature: number;
  cutNormal: [number, number, number];
  cutOffset: number;
  cutLid: number;
  digLid: number;
  tunnelRadius: number;
  faceBias: number;
  noHold: number;
  mudRes: number;
};

export async function createEngine() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("this browser does not provide WebGPU");
  // Rzuty arkusza rysują folię przez drawIndirect z numerem rzutu w firstInstance; bez tej funkcji
  // WebGPU traktuje firstInstance w argumentach pośrednich jako 0.
  if (!adapter.features.has("indirect-first-instance")) throw new Error("this GPU does not support indirect-first-instance");
  const device = await adapter.requestDevice({
    requiredFeatures: ["indirect-first-instance"],
    requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      // Programy rzutu arkusza czytają do 10 buforów storage (domyślnie 8).
      maxStorageBuffersPerShaderStage: 10,
      maxBufferSize: adapter.limits.maxBufferSize,
    },
  });
  device.addEventListener("uncapturederror", (event) =>
    console.error((event as GPUUncapturedErrorEvent).error.message),
  );

  const sw = defineShrinkwrapFromArtifact();
  const report = await sw.engine.compile({ device });
  if (report.status !== "ok") throw new Error(`engine failed to compile: ${report.status}`);
  const resources = sw.resources;
  const programs = sw.programs;

  // Harmonogram iteracji owijania: bez przyspieszenia Chebysheva (ω = 1, γ = 1).
  const iterations = new Float32Array((WRAP_ITERATIONS * UNIFORM_STRIDE) / 4);
  for (let k = 0; k < WRAP_ITERATIONS; k++) iterations.set([1, 1], (k * UNIFORM_STRIDE) / 4);
  device.queue.writeBuffer(resources.iteration.gpu, 0, iterations);
  const sweeps = new Uint32Array((3 * UNIFORM_STRIDE) / 4);
  for (let axis = 0; axis < 3; axis++) sweeps[(axis * UNIFORM_STRIDE) / 4] = axis;
  device.queue.writeBuffer(resources.sweep.gpu, 0, sweeps);
  const jumps = new Uint32Array((JUMP_STEPS.length * UNIFORM_STRIDE) / 4);
  JUMP_STEPS.forEach((step, k) => (jumps[(k * UNIFORM_STRIDE) / 4] = step));
  device.queue.writeBuffer(resources.jump.gpu, 0, jumps);
  const levels = new Float32Array((SYM_LEVELS.length * UNIFORM_STRIDE) / 4);
  SYM_LEVELS.forEach(({ thetaSpan, offsetSpan }, k) => levels.set([thetaSpan, offsetSpan], (k * UNIFORM_STRIDE) / 4));
  device.queue.writeBuffer(resources.symPass.gpu, 0, levels);
  const adaptPasses = new Uint32Array((ADAPT_LEVELS * UNIFORM_STRIDE) / 4);
  for (let l = 1; l <= ADAPT_LEVELS; l++) adaptPasses[((l - 1) * UNIFORM_STRIDE) / 4] = l;
  device.queue.writeBuffer(resources.adaptPass.gpu, 0, adaptPasses);
  const carvePasses = new Uint32Array((2 * CARVE_LINES * UNIFORM_STRIDE) / 4);
  for (let k = 0; k < 2 * CARVE_LINES; k++) carvePasses[(k * UNIFORM_STRIDE) / 4] = k;
  device.queue.writeBuffer(resources.carvePass.gpu, 0, carvePasses);

  const params: ParamsRecord = {
    gravity: [0, 0, 0],
    dt: 0,
    origin: [0, 0, 0],
    h: 0,
    selectedVertices: [0, 0, 0],
    res: 0,
    damping: 0,
    stretchCompliance: 0,
    skin: 0,
    ramp: 0,
    targetTriCount: 0,
    visibilityThreshold: 0,
    viewCone: VIEW_CONE,
    adaptTolerance: ADAPT_TOLERANCE,
    pullOffset: PULL_OFFSET,
    pullEdge: 0,
    carveDepth: CARVE_DEPTH,
    minFeature: 0,
    cutNormal: [0, 0, 0],
    cutOffset: 0,
    cutLid: 0,
    digLid: 0,
    tunnelRadius: 0,
    faceBias: 0,
    noHold: 0,
    mudRes: 0,
  };
  const writeParams = () => resources.params.write(params);
  writeParams();
  /** `targetVisibility` należy do bieżącego celu; bez tego wypełnianie czytałoby id innego modelu. */
  let analyzed = false;
  /** Adaptacyjne Surface Nets: scalanie komórek według widoczności (wymaga analizy celu). */
  let adaptive = false;
  /** Dociąganie folii do celu na `params.pullOffset` (w h); wyłączone zostawia folię na skinie. */
  let pull = false;
  /** Dociąganie owijaniem przed upraszczaniem (ssanie, naciąg, kontakt) zamiast kroku do najbliższego punktu celu. */
  let wrap = true;
  /** Owijanie odwzorowaniem offsetu (`mapGoal`, `mapStep`) zamiast dynamiki (naciąg, ssanie). */
  let map = false;
  let strain = false;
  let membrane = false;
  /** Flipy wzdłuż grani po owijaniu (`proposeCrease`), przed upraszczaniem. */
  let crease = false;
  /** Relaksacja styczna po dociągnięciu: wyrównuje trójkąty po powierzchni offsetu. */
  let relax = true;
  /** Flipy krawędzi spłaszczonych trójkątów po relaksacji, potem druga relaksacja. */
  let flip = true;
  let collapse = true;
  let simplify = true;
  /** Najwięcej rund naprawy przecięć, igieł i odwróconych na końcu budowy; 0 wyłącza. */
  let repairRounds = REPAIR_ROUNDS;
  /** Rundy wygładzania powietrza po rzeźbieniu liniami (`smoothAir`); 0 wyłącza. */
  let smoothRounds = CARVE_SMOOTH;
  /** Linie na wylot także przez wąskie szczeliny (komórki tylko wolne, bez korytarza `wide`). */
  let narrowLines = false;
  /** Powietrze błotka: flood z brzegu kratki dowolną drogą albo linie na wylot w kierunkach `CARVE_LINES`. */
  let mudMode: "flood" | "views" = "flood";
  /** Płaszczyzna odcięcia od następnego `buildFoil`; null wyłącza. */
  let cut: Cut | null = null;
  /** Lustro folii względem płaszczyzny odcięcia po dociągnięciu do niej. */
  let mirror = false;
  /** Pokrywka na płaszczyźnie odcięcia: flood nie wchodzi od strony odciętej (tylko przy błotku `flood`). */
  let lid = false;
  /** Zamykanie tuneli po zbudowaniu powietrza błotka: promień K w komórkach (przeloty węższe niż ok. 2K komórek), 0 wyłącza. */
  let tunnel = 0;
  let minFeature = 0;
  // wideMask przechowuje decyzję dla każdego trójkąta niezależnie od LOD.
  let filteredRadius = 0;
  let savedMudKey: string | null = null;
  /** Kratka wokół modelu z [-1, 1]³: skin i 4 komórki zapasu z każdej strony. */
  const gridFor = (res: number) => {
    const h = (2 + 2 * SKIN) / (res - 8);
    return { h, origin: -1 - SKIN - 4 * h };
  };
  /** Płaszczyzna odcięcia przy kratce `res`: położenie przyciągnięte do ściany voxela, tam leży zaślepka. */
  const cutPlane = (res: number): CutPlane | null => {
    if (!cut) return null;
    const { h, origin } = gridFor(res);
    const at = origin + Math.round((cut.at - origin) / h) * h;
    const normal: [number, number, number] = [0, 0, 0];
    normal[cut.axis] = cut.sign;
    return { normal, offset: cut.sign * at };
  };
  const setGrid = (res: number, plane: CutPlane | null) => {
    const { h, origin } = gridFor(res);
    Object.assign(params, {
      origin: [origin, origin, origin], h, res, skin: SKIN, ramp: 2 * h,
      cutNormal: plane?.normal ?? [0, 0, 0], cutOffset: plane?.offset ?? 0,
      cutLid: plane && lid && mudMode === "flood" ? 1 : 0,
      digLid: plane && lid && mudMode === "views" ? 1 : 0,
      tunnelRadius: tunnel,
    });
    writeParams();
    return h;
  };

  return {
    device,
    resources,
    params,
    writeParams,

    loadTarget(mesh: TargetMesh): void {
      savedMudKey = null;
      filteredRadius = 0;
      const verts = mesh.positions.length / 3;
      const tris = mesh.indices.length / 3;
      if (verts > LIMITS.MAX_TARGET_VERTS || tris > LIMITS.MAX_TARGET_TRIS) {
        throw new Error(`model too large: ${verts} vertices, ${tris} triangles`);
      }
      device.queue.writeBuffer(resources.targetVerts.gpu, 0, mesh.positions);
      device.queue.writeBuffer(resources.targetTris.gpu, 0, mesh.indices);
      params.targetTriCount = tris;
      params.selectedVertices = [0, 0, 0];
      writeParams();
      // Bez analizy widoczność jest nieznana (−1): pokrycie folii liczy wtedy cały cel.
      device.queue.writeBuffer(resources.targetVisibility.gpu, 0, new Float32Array(tris).fill(-1));
      analyzed = false;
    },

    /**
     * Widoczność celu (zapisana przy celu, `targetVisibility`) i jego płaszczyzna symetrii, raz po
     * wczytaniu modelu w ANALYSIS_RES. Folia w dowolnej rozdzielczości czyta już gotowe wyniki.
     */
    async analyzeTarget(): Promise<TargetAnalysis> {
      savedMudKey = null;
      // Widoczność i symetria zależą tylko od celu: bez płaszczyzny odcięcia.
      params.minFeature = 0;
      const h = setGrid(ANALYSIS_RES, null);
      const cells = Math.ceil(ANALYSIS_RES / CELL_GROUP);
      const grid = { workgroups: [cells, cells, cells] } as const;
      const triangles = { workgroups: wideWorkgroups(params.targetTriCount) };
      sw.engine.submit((encoder) => {
        encoder.compute({ label: "analyzeTarget" }, (pass) => {
          pass.run(programs.clearGrid, grid);
          pass.run(programs.splatDistance, triangles);
          pass.run(programs.clearVisibility, { items: 1 });
          pass.run(programs.measureVisibility, grid);
          pass.run(programs.bakeVisibility, triangles);
          pass.run(programs.clearVisHistogram, { items: resources.visHistogram.compiledInfo.count });
          pass.run(programs.histogramVisibility, triangles);
          pass.run(programs.clearSymmetry, { items: 1 });
          SYM_LEVELS.forEach((_, k) => {
            const level = { dynamicOffsets: { symPass: k * UNIFORM_STRIDE } };
            pass.run(programs.symmetryScore, { workgroups: [SYM_THETAS * SYM_OFFSETS] }, level);
            pass.run(programs.symmetryBest, { workgroups: [1] }, level);
          });
        });
      });
      const [histogram, symmetry] = await Promise.all([
        resources.visHistogram.readback({ dropIfBusy: false, count: resources.visHistogram.compiledInfo.count }),
        resources.symResult.readback({ dropIfBusy: false }),
      ]);
      analyzed = true;
      const plane = symmetry as { theta: number; offset: number; score: number };
      return {
        visibility: (histogram as number[]).map((area) => area / VIS_HIST_AREA_SCALE),
        symmetry: { theta: plane.theta, offset: plane.offset, misfit: plane.score },
        h,
      };
    },

    /**
     * Błotko wokół celu i siatka folii z niego (Surface Nets), razem z jej polem i objętością.
     */
    async buildFoil(res: number, onStage?: (label: string) => void, fixedMudRes?: number): Promise<FoilStats> {
      const mudRes = fixedMudRes ?? res;
      if (!Number.isInteger(mudRes) || mudRes < res || mudRes > LIMITS.MAX_GRID_RES) throw new RangeError("Invalid mud resolution");
      const plane = cutPlane(res);
      params.minFeature = minFeature;
      params.mudRes = mudRes;
      const reduce = mudRes > res;
      const currentMudKey = () => JSON.stringify([mudRes, mudMode, plane, lid, tunnel, minFeature, params.visibilityThreshold, narrowLines, params.carveDepth, smoothRounds]);
      const mudKey = currentMudKey();
      const cached = reduce && savedMudKey === mudKey;
      const h = gridFor(res).h;
      const lines = Math.ceil(mudRes / LINE_GROUP);
      const dispatchGrid = (size: number) => {
        const cells = Math.ceil(size / CELL_GROUP);
        return { workgroups: [cells, cells, cells] } as const;
      };
      let grid = dispatchGrid(mudRes);
      // Budowa idzie etapami: każdy to osobny submit i czekanie na kolejkę, a długie pętle idą kawałkami. Pierwsza
      // runda pętli idzie sama i jest mierzona, kolejne kawałki mają tyle rund, żeby submit trwał ok. SUBMIT_MS: koszt
      // rundy zależy od res i gęstości celu (owijanie przy niskiej res na celu z milionami trójkątów to sekundy). Między
      // kawałkami przeglądarka maluje klatki (przycisk, pasek), a GUI dostaje nazwę etapu.
      const stage = async (label: string, encode: (pass: ComputePassRunner) => void) => {
        onStage?.(label);
        sw.engine.submit((encoder) => encoder.compute({ label }, encode));
        await device.queue.onSubmittedWorkDone();
      };
      const rounds = async (label: string, count: number, encode: (pass: ComputePassRunner, round: number) => void) => {
        let chunk = 1;
        for (let start = 0; start < count; ) {
          const end = Math.min(count, start + chunk);
          const t0 = performance.now();
          await stage(count > 1 ? `${label} ${end}/${count}` : label, (pass) => {
            for (let round = start; round < end; round++) encode(pass, round);
          });
          const perRound = (performance.now() - t0) / (end - start);
          chunk = Math.max(1, Math.min(4 * chunk, Math.floor(SUBMIT_MS / Math.max(perRound, 0.01))));
          start = end;
        }
      };
      // Naprawa stawia ściany w `skin`, a `air` odbudowuje dopiero kolejny flood albo rzeźbienie, więc
      // ostatnim krokiem jest powietrze.
      const carveMud = async () => {
        for (let repair = 0; repair <= REPAIR_PASSES; repair++) {
          const label = repair > 0 ? `mud repair ${repair}/${REPAIR_PASSES}` : "mud";
          // Linie na wylot liczą się raz; kolejne przebiegi naprawy tylko zabierają powietrze nowym ścianom (`dropAir`).
          if (mudMode === "views" && repair > 0) {
            await stage(label, (pass) => {
              pass.run(programs.repairMud, grid);
              pass.run(programs.dropAir, grid);
              pass.run(programs.cutAir, grid);
            });
            if (tunnel > 0) await closeTunnels(label);
            continue;
          }
          await stage(label, (pass) => {
            if (repair > 0) pass.run(programs.repairMud, grid);
            pass.run(programs.seedAir, grid);
            if (mudMode === "views") pass.run(programs.markWide, grid);
          });
          if (mudMode === "views") {
            const carve = (program: typeof programs.carveView) => (pass: ComputePassRunner, k: number) =>
              pass.run(program, grid, { dynamicOffsets: { carvePass: k * UNIFORM_STRIDE } });
            await rounds(`${label}: carving`, (narrowLines ? 2 : 1) * CARVE_LINES, carve(programs.carveView));
            // Płytkie kopanie: linie trafiające w model w obu zwrotach, od powietrza na wylot najwyżej `params.carveDepth`.
            if (params.carveDepth > 0) await rounds(`${label}: digging`, 2 * CARVE_LINES, carve(programs.carveShallow));
            await stage(`${label}: smoothing`, (pass) => {
              // Wygładzanie: sterczące komórki błotka i ślepe dołki powietrza.
              for (let round = 0; round < smoothRounds; round++) {
                pass.run(programs.smoothAir, grid);
                pass.run(programs.commitAir, grid);
              }
              // Poszerzenie po otwarciu wolnej przestrzeni (`wide` w carve.wgsl); runda w carvePass.view.
              for (let round = 0; round < CARVE_WIDTH; round++) pass.run(programs.widenAir, grid, { dynamicOffsets: { carvePass: round * UNIFORM_STRIDE } });
              // Płaszczyzna odcięcia po każdej odbudowie powietrza: naprawa czyta `air`.
              pass.run(programs.cutAir, grid);
            });
            if (tunnel > 0) await closeTunnels(label);
            continue;
          }
          await rounds(`${label}: flood`, FLOOD_ROUNDS, (pass) => {
            for (let axis = 0; axis < 3; axis++) {
              pass.run(programs.floodAxis, { workgroups: [lines, lines, 1] }, { dynamicOffsets: { sweep: axis * UNIFORM_STRIDE } });
            }
          });
          await stage(label, (pass) => pass.run(programs.cutAir, grid));
          if (tunnel > 0) await closeTunnels(label);
        }
      };
      // Zamykanie tuneli po floodzie albo rzeźbieniu: głębokość powietrza, flood rdzenia, zasięg i odrost warstwami po ośmiu podkratkach.
      const closeTunnels = async (label: string) => {
        const half = Math.ceil(Math.ceil(mudRes / 2) / CELL_GROUP);
        await stage(`${label}: tunnels`, (pass) => {
          pass.run(programs.depthAir, grid);
          for (let k = 0; k < tunnel; k++) pass.run(programs.erodeAir, grid);
          pass.run(programs.seedCore, grid);
        });
        await rounds(`${label}: tunnel core`, FLOOD_ROUNDS, (pass) => {
          for (let axis = 0; axis < 3; axis++) {
            pass.run(programs.floodCore, { workgroups: [lines, lines, 1] }, { dynamicOffsets: { sweep: axis * UNIFORM_STRIDE } });
          }
        });
        await stage(`${label}: tunnel reach`, (pass) => {
          pass.run(programs.reachAir, grid);
          for (let k = 0; k < tunnel; k++) pass.run(programs.spreadReach, grid);
        });
        await rounds(`${label}: tunnel growth`, tunnel * TUNNEL_ROUNDS, (pass, round) => {
          const layer = 1 + Math.floor(round / TUNNEL_ROUNDS);
          for (let sub = 0; sub < 8; sub++) {
            pass.run(programs.growAir, { workgroups: [half, half, half] }, { dynamicOffsets: { carvePass: (8 * layer + sub) * UNIFORM_STRIDE } });
          }
        });
      };
      // Lista sąsiadów (CSR wierzchołek → krawędzie): zliczenie, suma prefiksowa, wypełnienie, sortowanie.
      const adjacency = (pass: ComputePassRunner) => {
        pass.run(programs.clearAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        pass.run(programs.countAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.scanAdjacency, { workgroups: [1, 1, 1] });
        pass.run(programs.fillAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.sortAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
      };
      const relaxation = (pass: ComputePassRunner) => {
        for (let round = 0; round < RELAX_ROUNDS; round++) {
          pass.run(programs.relaxFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        }
      };
      // Upraszczanie QEM: kwadryki z obecnej siatki, potem rundy kolapsów do punktu najmniejszego kosztu
      // (koszt ≤ tolerancja² z widoczności), z kontrolą wachlarza i odstępu od celu, kompaktowaniem i CSR.
      const simplification = async () => {
        await stage("simplifying", (pass) => {
          pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
          pass.run(programs.initQuadrics, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        });
        await rounds("simplifying", SIMPLIFY_ROUNDS, (pass) => {
          pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
          pass.run(programs.linkTriangles, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.edgeCost, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.proposeSimplify, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.claimCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.ringCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.tieCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.mergeQuadrics, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.applySimplify, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.scanCompact, { workgroups: [1, 1, 1] });
          pass.run(programs.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.moveVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) });
          pass.run(programs.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.commitVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.finishSimplify, { items: 1 });
          pass.run(programs.prepareDispatch, { items: 1 });
          adjacency(pass);
        });
      };
      // Owijanie: wierzchołki z masą i górna granica kontaktu, krawędź → trójkąty dla normalnych, potem podstepy:
      // krawędzie skrócone względem obecnej długości, ssanie w stronę celu, iteracje Jacobiego więzów krawędzi z kontaktem
      // po każdej i kontakt cięciw; na końcu długości spoczynkowe z nowych pozycji.
      // Wierzchołki bez masy wśród owiniętych sąsiadów: w dół na ich odległość od celu (kolce). Po owijaniu i drugi raz
      // po upraszczaniu, które scala wierzchołki i zostawia nowe kolce.
      const settle = (pass: ComputePassRunner) => {
        pass.run(programs.settleHeld, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        pass.run(programs.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
      };
      const wrapping = async () => {
        const constrain = map && strain;
        await stage("wrapping", (pass) => {
          if (constrain) pass.run(programs.restEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.wrapStart, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          // Offset kontaktu: bazowy albo z wygładzonej skali długości krawędzi (`params.pullEdge`).
          pass.run(programs.edgeScale, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          for (let round = 0; round < WRAP_SCALE_ROUNDS; round++) {
            pass.run(programs.spreadScale, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.commitScale, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          }
          pass.run(programs.wrapOffset, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
        });
        // Odwzorowanie offsetu z opcjonalnym więzem długości przed kontrolą wachlarza.
        if (map) {
          await rounds("wrapping", MAP_ROUNDS, (pass) => {
            // Cel poza zasięgiem kubełków celu (przy res < 64), potem dokładny w zasięgu.
            pass.run(programs.farGoal, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.mapGoal, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            if (constrain) pass.run(programs.mapStrain, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            if (membrane && mudMode === "views") {
              const vertices = { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) };
              pass.run(programs.foilNormals, vertices);
              pass.run(programs.membraneGoal, vertices);
              pass.run(programs.membraneLimit, vertices);
            }
            pass.run(programs.mapStep, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.chordFoil, { indirectBuffer: resources.triDispatch });
            pass.run(programs.pushFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          });
        } else {
          await rounds("wrapping", WRAP_SUBSTEPS, (pass) => {
            pass.run(programs.wrapRest, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
            pass.run(programs.foilNormals, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.suckFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            for (let k = 0; k < WRAP_ITERATIONS; k++) {
              pass.run(programs.solveDistance, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
              pass.run(programs.chebyshev, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) }, { dynamicOffsets: { iteration: k * UNIFORM_STRIDE } });
              pass.run(programs.contactFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            }
            pass.run(programs.chordFoil, { indirectBuffer: resources.triDispatch });
            pass.run(programs.pushFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          });
        }
        await stage("wrapping", (pass) => {
          settle(pass);
          pass.run(programs.restEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        });
      };

      const distanceField = (forMud: boolean, forFoil: boolean) => stage("distance field", (pass) => {
        pass.run(programs.clearGrid, grid);
        pass.run(programs.splatDistance, { workgroups: wideWorkgroups(params.targetTriCount) });
        // Najbliższy trójkąt celu w komórkach pasa: czyta go wypełnianie zakrytego i renderer folii
        // (wygląd celu pod folią).
        if (forFoil || (analyzed && params.visibilityThreshold > 0)) {
          pass.run(programs.splatNearest, { workgroups: wideWorkgroups(params.targetTriCount) });
        }
        if (forFoil) {
          // Kubełki celu: dokładny najbliższy punkt dla owijania.
          const targetBins = Math.ceil(targetBinRes(res) / CELL_GROUP);
          pass.run(programs.clearTargetBins, { workgroups: [targetBins, targetBins, targetBins] });
          pass.run(programs.countTargetBins, { workgroups: wideWorkgroups(params.targetTriCount) });
          pass.run(programs.scanTargetBins, { workgroups: [1, 1, 1] });
          pass.run(programs.fillTargetBins, { workgroups: wideWorkgroups(params.targetTriCount) });
        }
        if (forMud && analyzed && params.visibilityThreshold > 0) {
          // Wypełnianie zakrytego: jump flooding roznosi najbliższą komórkę celu na całą kratkę,
          // a komórka z zakrytym najbliższym trójkątem we wnęce staje się błotkiem.
          pass.run(programs.seedNearTarget, grid);
          JUMP_STEPS.forEach((_, k) =>
            pass.run(programs.jumpFloodAll, grid, {
              dynamicOffsets: { jump: k * UNIFORM_STRIDE },
              ...(k % 2 ? { resources: { nearSrc: resources.nearB, nearDst: resources.nearA } } : {}),
            }),
          );
          pass.run(programs.markHidden, grid);
        }
      });
      if (!cached) {
        savedMudKey = null;
        if (params.minFeature > 0 && filteredRadius !== params.minFeature) {
          // Na grubej kratce pole płata głowy zasłania nitkę w tej samej komórce.
          setGrid(ANALYSIS_RES, null);
          filteredRadius = 0;
          await stage("filtering small features", (pass) => {
            const triangles = { workgroups: wideWorkgroups(params.targetTriCount) };
            pass.run(programs.clearFeatureArea, dispatchGrid(ANALYSIS_RES));
            pass.run(programs.splatFeatureArea, triangles);
            pass.run(programs.filterFeatures, triangles);
          });
          filteredRadius = params.minFeature;
        }
        setGrid(mudRes, plane);
        await distanceField(true, !reduce);
        await carveMud();
        if (fixedMudRes !== undefined && currentMudKey() === mudKey) {
          await stage("saving mud", (pass) => pass.run(programs.saveMud, grid));
          savedMudKey = mudKey;
        }
      }
      if (reduce) {
        grid = dispatchGrid(res);
        setGrid(res, plane);
        await distanceField(false, true);
        await stage(cached ? "reducing cached mud" : "reducing mud", (pass) => {
          pass.run(programs.reduceMud, grid);
          pass.run(programs.cutAir, grid);
          // Redukcja może utworzyć nowe szachownice na ścianach kostek.
          for (let k = 0; k < REPAIR_PASSES; k++) {
            pass.run(programs.repairMud, grid);
            pass.run(programs.dropAir, grid);
            pass.run(programs.cutAir, grid);
          }
        });
      }
      await stage("surface", (pass) => {
        pass.run(programs.clearMesh, { items: 1 });
        pass.run(programs.seedAdapt, grid);
        if (adaptive && analyzed) {
          for (let level = 1; level <= ADAPT_LEVELS; level++) {
            const blocks = Math.ceil(Math.ceil((res - 1) / 2 ** level) / CELL_GROUP);
            pass.run(programs.collapseBlocks, { workgroups: [blocks, blocks, blocks] }, { dynamicOffsets: { adaptPass: (level - 1) * UNIFORM_STRIDE } });
          }
          // Wyrównanie 2:1: sąsiednie liście różnią się najwyżej o poziom, inaczej trójkąty na styku się zawijały.
          for (let round = 0; round < BALANCE_ROUNDS; round++) {
            for (let level = ADAPT_LEVELS; level >= 2; level--) {
              const blocks = Math.ceil(Math.ceil((res - 1) / 2 ** level) / CELL_GROUP);
              pass.run(programs.balanceLeaves, { workgroups: [blocks, blocks, blocks] }, { dynamicOffsets: { adaptPass: (level - 1) * UNIFORM_STRIDE } });
            }
          }
        }
        pass.run(programs.buildVertices, grid);
        pass.run(programs.buildTriangles, grid);
        pass.run(programs.countNonManifold, grid);
        // Liczb wierzchołków i krawędzi CPU nie zna: dispatch na limit bufora, wątki ponad licznik wychodzą od razu.
        pass.run(programs.prepareDispatch, { items: 1 });
        adjacency(pass);
        // Kolaps krótkich krawędzi z Surface Nets (pary niemal pokrywających się wierzchołków przy ścianach
        // błotka): rundy z kompaktowaniem siatki i nowym CSR.
        for (let round = 0; collapse && round < COLLAPSE_ROUNDS; round++) {
          pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
          pass.run(programs.proposeCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.claimCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.ringCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.tieCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.applyCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.scanCompact, { workgroups: [1, 1, 1] });
          pass.run(programs.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) });
          pass.run(programs.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.finishCompact, { items: 1 });
          pass.run(programs.prepareDispatch, { items: 1 });
          adjacency(pass);
        }
      });
      // Dociąganie na offset owijaniem (przed upraszczaniem) albo krokiem do najbliższego punktu.
      const nearest = pull && !wrap;
      if (pull && wrap) await wrapping();
      // Flipy wzdłuż grani: przekątne przecinające grań na skos stają się krawędziami grani (krawędź → trójkąty,
      // sąsiedzi trójkątów, kandydaci, flipy, nowe CSR).
      if (pull && wrap && crease) {
        await rounds("creases", CREASE_ROUNDS, (pass) => {
          pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
          pass.run(programs.linkTriangles, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.proposeCrease, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.claimFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.applyFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          adjacency(pass);
        });
      }
      if (!nearest && simplify) await simplification();
      if (pull && wrap && simplify) await stage("settling", settle);
      if (nearest) {
        await stage("pulling", (pass) => {
          // Krok do najbliższego punktu celu na offsecie, uśredniony z sąsiadami (bez fałd na nierównościach
          // drobniejszych niż krok siatki), potem zapas dla więzu cięciw.
          pass.run(programs.pullFoil, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.smoothPull, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.finishPull, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          if (relax) relaxation(pass);
          // Flipy spłaszczonych trójkątów (krawędź → trójkąty, kandydaci, flipy, nowe CSR) i druga
          // relaksacja już na nowej topologii.
          if (relax && flip) {
            for (let round = 0; round < FLIP_ROUNDS; round++) {
              pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
              pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
              pass.run(programs.proposeFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
              pass.run(programs.claimFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
              pass.run(programs.applyFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
              adjacency(pass);
            }
            relaxation(pass);
          }
        });
        // Upraszczanie po ułożeniu folii, przed więzem cięciw (ten pilnuje odstępu nowych, dłuższych cięciw).
        if (simplify) await simplification();
        await stage("pulling", (pass) => {
          for (let round = 0; round < PULL_ROUNDS; round++) {
            pass.run(programs.pushChords, { indirectBuffer: resources.triDispatch });
            pass.run(programs.pushVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          }
          pass.run(programs.restEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        });
      }
      // Dociągnięcie do płaszczyzny odcięcia: wierzchołki widoczne z niej bliżej niż CUT_REACH idą na nią (mapa głębi zaślepki),
      // poza tymi na powierzchni odwróconej od niej (normalne z krawędzi → trójkąty). Przed naprawą, która poprawia zagięcia
      // przy przekroju.
      if (plane) {
        await stage("cut", (pass) => {
          pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
          pass.run(programs.foilNormals, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
          pass.run(programs.clearCutDepth, { workgroups: wideWorkgroups(res * res) });
          pass.run(programs.splatCutDepth, { indirectBuffer: resources.triDispatch });
          pass.run(programs.pullToCut, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        });
        // Lustro: zaślepka domknięta tam, gdzie styka się sama ze sobą krawędzią albo wierzchołkiem, i bez dołków wylatuje, a reszta
        // dostaje odbitą kopię zszytą na szwie, potem kompaktowanie i CSR; naprawa, pomiary i rzut arkusza idą już na pełnej siatce.
        // Krawędź → trójkąty i czysty szew (`clearFlips`) są sprzed dociągnięcia, które topologii nie zmienia.
        if (mirror) {
          await stage("mirror", (pass) => {
            for (let round = 0; round < SEAM_ROUNDS; round++) {
              pass.run(programs.closeSeam, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
              pass.run(programs.commitRelax, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            }
            pass.run(programs.markSeam, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) });
            pass.run(programs.mirrorVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.mirrorEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
            pass.run(programs.mirrorKeep, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.mirrorTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) });
            pass.run(programs.startMirror, { items: 1 });
            pass.run(programs.scanCompact, { workgroups: [1, 1, 1] });
            pass.run(programs.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.moveVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
            pass.run(programs.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) });
            pass.run(programs.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
            pass.run(programs.commitVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
            pass.run(programs.finishMirror, { items: 1 });
            pass.run(programs.prepareDispatch, { items: 1 });
            adjacency(pass);
          });
        }
      }
      // Naprawa: kontrola folii, potem kolaps krawędzi trójkątów przecinających się, igieł i odwróconych (lokalna
      // decymacja), z kompaktowaniem i nowym CSR.
      const checkBins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
      await rounds("repairing", repairRounds, (pass) => {
        pass.run(programs.clearCheck, { workgroups: [checkBins, checkBins, checkBins] });
        pass.run(programs.measureQuality, { indirectBuffer: resources.triDispatch });
        pass.run(programs.countBins, { indirectBuffer: resources.triDispatch });
        pass.run(programs.scanBins, { workgroups: [1, 1, 1] });
        pass.run(programs.binFoil, { indirectBuffer: resources.triDispatch });
        pass.run(programs.intersectFoil, { workgroups: [checkBins, checkBins, checkBins] });
        pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
        pass.run(programs.markRepair, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.proposeRepair, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.claimCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.ringCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.tieCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.applyCollapse, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.scanCompact, { workgroups: [1, 1, 1] });
        pass.run(programs.moveVerts, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        pass.run(programs.moveVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        pass.run(programs.moveEdges, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.moveTris, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) });
        pass.run(programs.commitMesh, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.commitVertData, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        pass.run(programs.finishRepair, { items: 1 });
        pass.run(programs.prepareDispatch, { items: 1 });
        adjacency(pass);
      });
      await stage("measuring", (pass) => {
        // Wierzchołki zepchnięte za ścianę odcięcia wracają na nią; z lustrem druga połowa leży za ścianą.
        if (!(plane && mirror)) pass.run(programs.clampCut, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
        pass.run(programs.measureMesh, { indirectBuffer: resources.triDispatch });
        pass.run(programs.finalizeMesh, { workgroups: [1, 1, 1] });
        // Kawałki folii: etykiety wierzchołków po krawędziach, stała liczba rund.
        const vertGroups = { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) };
        pass.run(programs.seedLabels, vertGroups);
        for (let round = 0; round < COMPONENT_ROUNDS; round++) {
          pass.run(programs.linkLabels, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
          pass.run(programs.jumpLabels, vertGroups);
          pass.run(programs.jumpLabels, vertGroups);
        }
        pass.run(programs.countComponents, vertGroups);
        // Od strony celu: pole odległości od folii w pasie i najgorsza próbka każdego trójkąta celu.
        pass.run(programs.clearGap, grid);
        pass.run(programs.splatFoil, { indirectBuffer: resources.triDispatch });
        pass.run(programs.splatFoilNearest, { indirectBuffer: resources.triDispatch });
        pass.run(programs.measureGap, { workgroups: wideWorkgroups(params.targetTriCount) });
        // Pokrycie: pole widocznego celu na trójkąt folii (najbliższy z tych samych kandydatów) do jego pola.
        pass.run(programs.clearCover, { workgroups: wideWorkgroups(LIMITS.MAX_TRIS) });
        pass.run(programs.clearFlips, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.linkEdges, { indirectBuffer: resources.triDispatch });
        pass.run(programs.linkTriangles, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.measureCover, { workgroups: wideWorkgroups(params.targetTriCount) });
        pass.run(programs.finalizeCover, { indirectBuffer: resources.triDispatch });
        // Samoprzecięcia i igły: niezmienniki siatki, które będą pilnować każdej operacji na niej.
        const bins = Math.ceil(Math.ceil(res / CHECK_BIN) / CELL_GROUP);
        pass.run(programs.clearCheck, { workgroups: [bins, bins, bins] });
        pass.run(programs.measureQuality, { indirectBuffer: resources.triDispatch });
        pass.run(programs.countBins, { indirectBuffer: resources.triDispatch });
        pass.run(programs.scanBins, { workgroups: [1, 1, 1] });
        pass.run(programs.binFoil, { indirectBuffer: resources.triDispatch });
        pass.run(programs.intersectFoil, { workgroups: [bins, bins, bins] });
        pass.run(programs.checkAdjacency, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        // Załamania (krawędź → trójkąty z pokrycia wyżej) i odległość wierzchołków folii od celu.
        pass.run(programs.measureFolds, { workgroups: wideWorkgroups(LIMITS.MAX_EDGES) });
        pass.run(programs.clearContact, { items: 1 });
        pass.run(programs.measureContact, { workgroups: wideWorkgroups(LIMITS.MAX_VERTS) });
      });
      const [counts, stats, mud, gapStats, gapBins, checkStats, coverBins, contactStats] = await Promise.all([
        resources.counts.readback({ dropIfBusy: false }),
        resources.meshStats.readback({ dropIfBusy: false }),
        resources.mudStats.readback({ dropIfBusy: false }),
        resources.gapStats.readback({ dropIfBusy: false }),
        resources.gapHistogram.readback({ dropIfBusy: false, count: GAP_HIST_BINS }),
        resources.checkStats.readback({ dropIfBusy: false }),
        resources.coverHistogram.readback({ dropIfBusy: false, count: COVER_HIST_BINS }),
        resources.contactStats.readback({ dropIfBusy: false }),
      ]);
      const check = checkStats as FoilStats["check"];
      const { maxDist, unreached } = gapStats as { maxDist: number; unreached: number };
      const bins = gapBins as number[];
      const binArea = bins.reduce((a, b) => a + b, 0);
      const mean = bins.reduce((sum, a, k) => sum + (a * (k + 0.5) * GAP_HIST_MAX) / GAP_HIST_BINS, 0) / Math.max(binArea, 1);
      return {
        ...(counts as object),
        ...(stats as object),
        repairs: (mud as { repairs: number }).repairs,
        skin: Math.max(SKIN, SKIN_FLOOR * h),
        h,
        gap: { max: new Float32Array(new Uint32Array([maxDist]).buffer)[0]! / h, mean, unreached },
        check: { ...check, minQuality: new Float32Array(new Uint32Array([check.minQuality]).buffer)[0]! },
        cover: (coverBins as number[]).map((a) => a / VIS_HIST_AREA_SCALE),
        contact: (() => {
          const c = contactStats as { minDist: number; maxDist: number; frozen: number; binOverflow: number };
          const f = (bits: number) => new Float32Array(new Uint32Array([bits]).buffer)[0]! / h;
          return { min: f(c.minDist), max: f(c.maxDist), frozen: c.frozen, binOverflow: c.binOverflow };
        })(),
      } as FoilStats;
    },

    /**
     * Siatka folii z ostatniego `buildFoil` (pozycje i trójkąty) do eksportu. Jedyny odczyt geometrii z GPU,
     * na żądanie użytkownika.
     */
    async readFoil(): Promise<FoilMesh> {
      const counts = (await resources.counts.readback({ dropIfBusy: false })) as { vertCount: number; triCount: number };
      const verts = (await resources.verts.readback({ dropIfBusy: false, count: counts.vertCount })) as { pos: [number, number, number] }[];
      const tris = (await resources.tris.readback({ dropIfBusy: false, count: counts.triCount })) as { a: number; b: number; c: number }[];
      return {
        positions: Float32Array.from(verts.flatMap((v) => v.pos)),
        indices: Uint32Array.from(tris.flatMap((t) => [t.a, t.b, t.c])),
      };
    },

    /** Płaszczyzna odcięcia (obszar za nią staje się powietrzem) od następnego `buildFoil`; null wyłącza. */
    setCut(value: Cut | null): void {
      cut = value;
    },

    /** Lustro folii względem płaszczyzny odcięcia od następnego `buildFoil` (przy aktywnym odcięciu). */
    setMirror(value: boolean): void {
      mirror = value;
    },

    /** Blokada floodu albo kopania od strony odciętej od następnego `buildFoil`. */
    setLid(value: boolean): void {
      lid = value;
    },

    /** Zamykanie tuneli od następnego `buildFoil`: promień K w komórkach, 0 wyłącza. */
    setTunnel(radius: number): void {
      tunnel = Math.min(Math.max(0, Math.round(radius)), TUNNEL_MAX_RADIUS);
    },

    /** Promień pomiaru pola w procentach rozmiaru celu na stałej kratce analizy. */
    setMinFeature(percent: number): void {
      minFeature = percent > 0 ? Math.max(2, Math.ceil(Math.min(percent, 5) * (ANALYSIS_RES - 8) / 100)) : 0;
    },

    /** Płaszczyzna, którą zbuduje `buildFoil(res)`, do podglądu. */
    cutPlane,

    /** Sposób budowy powietrza błotka od następnego `buildFoil`. */
    setMud(value: "flood" | "views"): void {
      mudMode = value;
    },

    /** Linie na wylot przez wąskie szczeliny (bez korytarza) od następnego `buildFoil`. */
    setNarrow(value: boolean): void {
      narrowLines = value;
    },

    /** Rundy wygładzania powietrza po rzeźbieniu liniami od następnego `buildFoil`; 0 wyłącza. */
    setSmooth(rounds: number): void {
      smoothRounds = rounds;
    },

    /** Głębokość płytkiego kopania przy rzeźbieniu liniami (h) od następnego `buildFoil`; 0 wyłącza. */
    setCarveDepth(value: number): void {
      params.carveDepth = value;
      writeParams();
    },

    /** Adaptacyjna rozdzielczość folii od następnego `buildFoil`. */
    setAdaptive(value: boolean): void {
      adaptive = value;
    },

    /** Dociąganie folii do celu na `offset` h od następnego `buildFoil`; null wyłącza. */
    setPull(offset: number | null): void {
      pull = offset !== null;
      if (offset !== null) {
        params.pullOffset = offset;
        writeParams();
      }
    },

    /** Owijanie odwzorowaniem offsetu zamiast dynamiki od następnego `buildFoil`. */
    setMap(value: boolean): void {
      map = value;
    },

    setStrain(value: boolean): void {
      strain = value;
    },

    setMembrane(value: boolean): void {
      membrane = value;
    },

    /** Flipy wzdłuż grani po owijaniu od następnego `buildFoil`. */
    setCrease(value: boolean): void {
      crease = value;
    },

    /** Offset owijania najmniej WRAP_EDGE_OFFSET średniej długości krawędzi wierzchołka od następnego `buildFoil`. */
    setPullEdge(value: boolean): void {
      params.pullEdge = value ? WRAP_EDGE_OFFSET : 0;
      writeParams();
    },

    /** Dociąganie owijaniem zamiast krokiem do najbliższego punktu od następnego `buildFoil` (gdy dociąganie włączone). */
    setWrap(value: boolean): void {
      wrap = value;
    },

    /** Kolaps krawędzi krótszych niż COLLAPSE_EDGE · h zaraz po Surface Nets od następnego `buildFoil`. */
    setCollapse(value: boolean): void {
      collapse = value;
    },

    /** Liczba rund naprawy (kolaps krawędzi trójkątów przecinających się, igieł i odwróconych) od następnego `buildFoil`; 0 wyłącza. */
    setRepair(rounds: number): void {
      repairRounds = rounds;
    },

    /** Upraszczanie QEM po ułożeniu folii od następnego `buildFoil`. */
    setSimplify(value: boolean): void {
      simplify = value;
    },

    /** Flipy krawędzi po relaksacji od następnego `buildFoil`. */
    setFlip(value: boolean): void {
      flip = value;
    },

    /** Relaksacja styczna po dociągnięciu od następnego `buildFoil`. */
    setRelax(value: boolean): void {
      relax = value;
    },

    /** Tolerancja płaskości scalania w h od następnego `buildFoil`. */
    setAdaptTolerance(value: number): void {
      params.adaptTolerance = value;
      writeParams();
    },

    /** Bias na głowę/twarz (0 wył., 1 wł.): brak scalania kostek, ciaśniejsze QEM i podbicie widoczności. */
    setFaceBias(value: number): void {
      params.faceBias = value;
      writeParams();
    },

    /** Wstrzymanie wierzchołków na ścianach błotka/naprawy (`invMass = 0`); wyłączenie puszcza wszystkie do owijania. */
    setHold(value: boolean): void {
      params.noHold = value ? 0 : 1;
      writeParams();
    },

    /** Próg widoczności: zakryte poniżej niego wypełnia błotko przy następnym `buildFoil`. */
    setVisibilityThreshold(threshold: number): void {
      params.visibilityThreshold = threshold;
      writeParams();
    },

    select(ids: [number, number, number]): void {
      params.selectedVertices = ids;
      writeParams();
    },
  };
}
