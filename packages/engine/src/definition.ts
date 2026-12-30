import { Sandblaster, type BufferResource, type BufferResourceUse } from "@sandblaster/core";
import { $ } from "@shrinkwrap/schema";
import {
  BUFFER_LABELS,
  CELL_GROUP,
  INCLUDE_NAMES,
  FOIL_DRAWS,
  ITERATION_BYTES,
  JUMP_BYTES,
  ADAPT_BYTES,
  CARVE_BYTES,
  COVER_HIST_BINS,
  GAP_HIST_BINS,
  CHECK_BINS,
  CHECK_BIN_ENTRIES,
  SCAN_GROUP,
  CARVE_LINES,
  ADAPT_LEVELS,
  JUMP_STEPS,
  LIMITS,
  LINE_GROUP,
  MAX_PARTIALS,
  REDUCE_GROUP,
  SYM_LEVELS,
  SYM_OFFSETS,
  SYM_PASS_BYTES,
  SYM_THETAS,
  VIS_HIST_BINS,
  SHADER_NAMES,
  TARGET_BIN_ENTRIES,
  TARGET_BINS,
  SWEEP_BYTES,
  UNIFORM_STRIDE,
  type IncludeName,
  type ShaderName,
} from "./layout";

export interface ShaderBundle {
  readonly sources: Record<ShaderName, string>;
  readonly includes: Record<IncludeName, string>;
}

const emptyRecord = <const K extends readonly string[]>(keys: K) =>
  Object.fromEntries(keys.map((key) => [key, ""])) as Record<K[number], string>;

export const emptyShaderBundle = (): ShaderBundle => ({
  sources: emptyRecord(SHADER_NAMES),
  includes: emptyRecord(INCLUDE_NAMES),
});

export function defineShrinkwrap(bundle: ShaderBundle = emptyShaderBundle()) {
  const engine = Sandblaster.create($, { codec: "jit" });
  const { sources, includes } = bundle;
  const cells = LIMITS.MAX_GRID_RES ** 3;

  const verts = engine.buffer(engine.type("Vertex"), {
    label: BUFFER_LABELS.verts,
    count: LIMITS.MAX_VERTS,
    readback: true,
  });
  const adjacency = engine.buffer(engine.type("Adjacency"), {
    label: BUFFER_LABELS.adjacency,
    count: LIMITS.MAX_VERTS,
  });
  const vertEdges = engine.buffer(engine.type("u32"), {
    label: BUFFER_LABELS.vertEdges,
    count: 2 * LIMITS.MAX_EDGES,
  });
  const edges = engine.buffer(engine.type("Edge"), {
    label: BUFFER_LABELS.edges,
    count: LIMITS.MAX_EDGES,
  });
  const params = engine.buffer(engine.type("Params"), { label: BUFFER_LABELS.params });
  const counts = engine.buffer(engine.type("Counts"), { label: BUFFER_LABELS.counts, readback: true });
  const iteration = engine.buffer(engine.type("Iteration"), {
    label: BUFFER_LABELS.iteration,
    size: LIMITS.MAX_ITERATIONS * UNIFORM_STRIDE,
  });
  const stats = engine.buffer(engine.type("Stats"), { label: BUFFER_LABELS.stats, readback: true });

  const targetVerts = engine.buffer(engine.type("TargetVertex"), {
    label: BUFFER_LABELS.targetVerts,
    count: LIMITS.MAX_TARGET_VERTS,
    representation: "packed",
  });
  const targetTris = engine.buffer(engine.type("TargetTri"), {
    label: BUFFER_LABELS.targetTris,
    count: LIMITS.MAX_TARGET_TRIS,
    representation: "packed",
  });
  const sweep = engine.buffer(engine.type("Sweep"), {
    label: BUFFER_LABELS.sweep,
    size: 3 * UNIFORM_STRIDE,
  });
  const dist = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.dist, count: cells });
  const air = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.air, count: cells });
  // Maska trójkątów do budowy obu pól i kubełków, przechowywana razem z błotkiem.
  const wideMask = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.wideMask, count: Math.max(cells, LIMITS.MAX_TARGET_TRIS) });
  const airNext = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.airNext, count: cells });
  const partials = engine.buffer(engine.type("f32"), {
    label: BUFFER_LABELS.partials,
    count: 2 * MAX_PARTIALS,
  });
  const mudStats = engine.buffer(engine.type("MudStats"), {
    label: BUFFER_LABELS.mudStats,
    readback: true,
  });

  const cellVert = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.cellVert, count: cells });
  const tris = engine.buffer(engine.type("Tri"), { label: BUFFER_LABELS.tris, count: LIMITS.MAX_TRIS, readback: true });
  const meshStats = engine.buffer(engine.type("MeshStats"), {
    label: BUFFER_LABELS.meshStats,
    readback: true,
  });
  const triDispatch = engine.buffer(engine.type("DispatchArgs"), { label: BUFFER_LABELS.triDispatch });
  const chordStats = engine.buffer(engine.type("ChordStats"), {
    label: BUFFER_LABELS.chordStats,
    readback: true,
  });
  const triDraw = engine.buffer(engine.type("DrawArgs"), { label: BUFFER_LABELS.triDraw, count: FOIL_DRAWS });

  const skin = engine.buffer(engine.type("f32"), { label: BUFFER_LABELS.skin, count: cells });
  const nearTri = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.nearTri, count: cells });
  const nearA = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.nearA, count: cells });
  const nearB = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.nearB, count: cells });
  const jump = engine.buffer(engine.type("Jump"), {
    label: BUFFER_LABELS.jump,
    size: JUMP_STEPS.length * UNIFORM_STRIDE,
  });
  const adaptPass = engine.buffer(engine.type("AdaptPass"), {
    label: BUFFER_LABELS.adaptPass,
    size: ADAPT_LEVELS * UNIFORM_STRIDE,
  });
  const carvePass = engine.buffer(engine.type("CarvePass"), {
    label: BUFFER_LABELS.carvePass,
    size: 2 * CARVE_LINES * UNIFORM_STRIDE,
  });
  const foilDist = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.foilDist, count: cells });
  const foilTri = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.foilTri, count: cells });
  const targetGap = engine.buffer(engine.type("f32"), { label: BUFFER_LABELS.targetGap, count: LIMITS.MAX_TARGET_TRIS });
  const gapStats = engine.buffer(engine.type("GapStats"), { label: BUFFER_LABELS.gapStats, readback: true });
  const gapHistogram = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.gapHistogram, count: GAP_HIST_BINS, readback: true });
  const foilCover = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.foilCover, count: LIMITS.MAX_TRIS, readback: true });
  const coverHistogram = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.coverHistogram, count: COVER_HIST_BINS, readback: true });
  const triNeighbors = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.triNeighbors, count: 3 * LIMITS.MAX_TRIS });
  const binCount = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.binCount, count: CHECK_BINS });
  const binTris = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.binTris, count: CHECK_BIN_ENTRIES });
  const binStart = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.binStart, count: CHECK_BINS });
  const foilCheck = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.foilCheck, count: LIMITS.MAX_TRIS, readback: true });
  const checkStats = engine.buffer(engine.type("CheckStats"), { label: BUFFER_LABELS.checkStats, readback: true });
  const vertDegree = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.vertDegree, count: LIMITS.MAX_VERTS });
  const edgeTriCount = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.edgeTriCount, count: LIMITS.MAX_EDGES });
  const edgeTris = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.edgeTris, count: 2 * LIMITS.MAX_EDGES });
  const edgeFlip = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.edgeFlip, count: LIMITS.MAX_EDGES });
  const triClaim = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.triClaim, count: LIMITS.MAX_TRIS });
  const triLock = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.triLock, count: LIMITS.MAX_TRIS });
  const vertClaim = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.vertClaim, count: LIMITS.MAX_VERTS });
  const ringClaim = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.ringClaim, count: LIMITS.MAX_TRIS });
  const vertIndex = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.vertIndex, count: LIMITS.MAX_VERTS });
  const edgeIndex = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.edgeIndex, count: LIMITS.MAX_EDGES });
  const triIndex = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.triIndex, count: LIMITS.MAX_TRIS });
  const vertsScratch = engine.buffer(engine.type("Vertex"), { label: BUFFER_LABELS.vertsScratch, count: LIMITS.MAX_VERTS });
  const edgesScratch = engine.buffer(engine.type("Edge"), { label: BUFFER_LABELS.edgesScratch, count: LIMITS.MAX_EDGES });
  const trisScratch = engine.buffer(engine.type("Tri"), { label: BUFFER_LABELS.trisScratch, count: LIMITS.MAX_TRIS });
  const compactCounts = engine.buffer(engine.type("CompactCounts"), { label: BUFFER_LABELS.compactCounts });
  const quadrics = engine.buffer(engine.type("Quadric"), { label: BUFFER_LABELS.quadrics, count: LIMITS.MAX_VERTS });
  const quadricsScratch = engine.buffer(engine.type("Quadric"), { label: BUFFER_LABELS.quadricsScratch, count: LIMITS.MAX_VERTS });
  const pullDirScratch = engine.buffer(engine.type("vec4f"), { label: BUFFER_LABELS.pullDirScratch, count: LIMITS.MAX_VERTS });
  const edgeTarget = engine.buffer(engine.type("vec4f"), { label: BUFFER_LABELS.edgeTarget, count: LIMITS.MAX_EDGES });
  const pullDir = engine.buffer(engine.type("vec4f"), { label: BUFFER_LABELS.pullDir, count: LIMITS.MAX_VERTS });
  const pullPush = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.pullPush, count: LIMITS.MAX_VERTS });
  const cellLevel = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.cellLevel, count: cells });
  const blockVis = engine.buffer(engine.type("f32"), { label: BUFFER_LABELS.blockVis, count: cells });
  const visibility = engine.buffer(engine.type("f32"), { label: BUFFER_LABELS.visibility, count: cells });
  const targetVisibility = engine.buffer(engine.type("f32"), {
    label: BUFFER_LABELS.targetVisibility,
    count: LIMITS.MAX_TARGET_TRIS,
  });
  const visHistogram = engine.buffer(engine.type("au32"), {
    label: BUFFER_LABELS.visHistogram,
    count: VIS_HIST_BINS,
    readback: true,
  });
  const symPass = engine.buffer(engine.type("SymPass"), {
    label: BUFFER_LABELS.symPass,
    size: SYM_LEVELS.length * UNIFORM_STRIDE,
  });
  const symScores = engine.buffer(engine.type("f32"), { label: BUFFER_LABELS.symScores, count: SYM_THETAS * SYM_OFFSETS });
  const symResult = engine.buffer(engine.type("SymResult"), { label: BUFFER_LABELS.symResult, readback: true });
  const visStats = engine.buffer(engine.type("VisStats"), { label: BUFFER_LABELS.visStats, readback: true });
  const wrapStats = engine.buffer(engine.type("WrapStats"), {
    label: BUFFER_LABELS.wrapStats,
    readback: true,
  });
  const wrapVerts = engine.buffer(engine.type("WrapVertex"), { label: BUFFER_LABELS.wrapVerts, count: LIMITS.MAX_VERTS });
  const wrapPush = engine.buffer(engine.type("WrapPush"), { label: BUFFER_LABELS.wrapPush, count: LIMITS.MAX_VERTS });
  const targetBinCount = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.targetBinCount, count: TARGET_BINS });
  const targetBinStart = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.targetBinStart, count: TARGET_BINS + 1 });
  const targetBinTris = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.targetBinTris, count: TARGET_BIN_ENTRIES });
  const cutDepth = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.cutDepth, count: LIMITS.MAX_GRID_RES ** 2 });
  const contactStats = engine.buffer(engine.type("ContactStats"), { label: BUFFER_LABELS.contactStats, readback: true });

  const read = (resource: BufferResource<any>): BufferResourceUse => ({
    resource,
    buffer: { type: "read-only-storage" },
  });
  const uniform = (resource: BufferResource<any>): BufferResourceUse => ({
    resource,
    buffer: { type: "uniform" },
  });
  const dynamic = (resource: BufferResource<any>, bytes: number) =>
    ({
      resource,
      buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: bytes },
      offset: 0,
      size: bytes,
    }) satisfies BufferResourceUse;

  const gid = engine.type({ gid: "global_invocation_id" });
  const reduceParams = engine.type({
    gid: "global_invocation_id",
    lix: "local_invocation_index",
    wid: "workgroup_id",
    nwg: "num_workgroups",
  });
  const finalizeParams = engine.type({ lix: "local_invocation_index" });
  const wideParams = engine.type({ gid: "global_invocation_id", nwg: "num_workgroups" });

  type Size = number | readonly [number, number, number];
  const program = (
    name: ShaderName,
    resources: Record<string, unknown>,
    options: { size?: Size; params?: unknown; includes?: readonly IncludeName[] } = {},
  ) =>
    engine.compute({
      label: name,
      resources: resources as never,
      includes: (options.includes ?? []).map((include) => includes[include]),
      compute: {
        entryPoint: name,
        params: (options.params ?? gid) as never,
        workgroupSize: (options.size ?? 64) as never,
        code: sources[name],
      },
    });

  const cell = [CELL_GROUP, CELL_GROUP, CELL_GROUP] as const;
  const line = [LINE_GROUP, LINE_GROUP, 1] as const;

  const programs = {
    integrate: program("integrate", { params: uniform(params), counts, verts }),
    resetLambda: program("resetLambda", { counts, edges }),
    solveDistance: program("solveDistance", { params: uniform(params), counts, verts: read(verts), edges }),
    chebyshev: program("chebyshev", {
      counts,
      iteration: dynamic(iteration, ITERATION_BYTES),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edges: read(edges),
      verts,
    }),
    clearStats: program("clearStats", { stats }),
    measureResidual: program("measureResidual", {
      counts,
      verts: read(verts),
      edges: read(edges),
      stats,
    }),
    clearGrid: program("clearGrid", { params: uniform(params), dist, air, skin, nearTri, mudStats }, {
      size: cell,
      includes: ["grid"],
    }),
    // Pole powierzchni zajmuje dist do clearGrid.
    clearFeatureArea: program("clearFeatureArea", { params: uniform(params), featureArea: dist }, { size: cell, includes: ["grid"] }),
    splatFeatureArea: program("splatFeatureArea", {
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      featureArea: dist,
    }, { params: wideParams, includes: ["grid"] }),
    filterFeatures: program("filterFeatures", {
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      featureArea: dist,
      keepTri: wideMask,
    }, { params: wideParams, includes: ["grid"] }),
    splatDistance: program("splatDistance", {
      keepTri: read(wideMask),
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      dist,
    }, { params: wideParams, includes: ["geometry", "grid"] }),
    seedAir: program("seedAir", { params: uniform(params), dist, skin: read(skin), air }, {
      size: cell,
      includes: ["grid"],
    }),
    floodAxis: program("floodAxis", {
      params: uniform(params),
      sweep: dynamic(sweep, SWEEP_BYTES),
      dist,
      skin: read(skin),
      air,
      mudStats,
    }, { size: line, includes: ["grid"] }),
    smoothAir: program("smoothAir", { params: uniform(params), dist, skin: read(skin), air: read(air), airNext }, { size: cell, includes: ["grid", "carve"] }),
    commitAir: program("commitAir", { params: uniform(params), airNext: read(airNext), air }, { size: cell, includes: ["grid"] }),
    dropAir: program("dropAir", { params: uniform(params), dist, skin: read(skin), air }, { size: cell, includes: ["grid"] }),
    // Po markHidden obie tablice jump flood są wolne. nearB przechowuje błotko między budowami LOD.
    saveMud: program("saveMud", { params: uniform(params), air: read(air), fineAir: nearB }, { size: cell, includes: ["grid"] }),
    reduceMud: program("reduceMud", { params: uniform(params), fineAir: read(nearB), dist, skin: read(skin), air }, { size: cell, includes: ["grid"] }),
    cutAir: program("cutAir", { params: uniform(params), air }, { size: cell, includes: ["grid"] }),
    // Zamykanie tuneli: głębokość i zasięg powietrza w `airNext` (wygładzanie po liniach już go wtedy nie używa).
    depthAir: program("depthAir", { params: uniform(params), air: read(air), airDepth: airNext }, { size: cell, includes: ["grid"] }),
    erodeAir: program("erodeAir", { params: uniform(params), airDepth: airNext }, { size: cell, includes: ["grid"] }),
    seedCore: program("seedCore", { params: uniform(params), airDepth: read(airNext), air }, { size: cell, includes: ["grid"] }),
    floodCore: program("floodCore", {
      params: uniform(params),
      sweep: dynamic(sweep, SWEEP_BYTES),
      airDepth: read(airNext),
      air,
      mudStats,
    }, { size: line, includes: ["grid"] }),
    reachAir: program("reachAir", { params: uniform(params), air: read(air), airDepth: airNext }, { size: cell, includes: ["grid"] }),
    spreadReach: program("spreadReach", { params: uniform(params), airDepth: airNext }, { size: cell, includes: ["grid"] }),
    growAir: program("growAir", {
      params: uniform(params),
      carvePass: dynamic(carvePass, CARVE_BYTES),
      airDepth: read(airNext),
      air,
    }, { size: cell, includes: ["grid", "mesh", "tunnel"] }),
    clampCut: program("clampCut", { params: uniform(params), counts, verts }, { params: wideParams, includes: ["grid"] }),
    clearCutDepth: program("clearCutDepth", { params: uniform(params), cutDepth }, { params: wideParams, includes: ["grid"] }),
    splatCutDepth: program("splatCutDepth", { params: uniform(params), counts, verts: read(verts), tris: read(tris), cutDepth }, { includes: ["grid", "cutDepth"] }),
    pullToCut: program("pullToCut", { params: uniform(params), counts, verts, cutDepth, wrapVerts: read(wrapVerts) }, {
      params: wideParams,
      includes: ["grid", "cutDepth"],
    }),
    closeSeam: program("closeSeam", {
      params: uniform(params),
      counts,
      verts,
      edges: read(edges),
      tris: read(tris),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTriCount,
      edgeTris: read(edgeTris),
    }, { params: wideParams, includes: ["grid", "cap", "collapse", "cutDepth", "seam"] }),
    markSeam: program("markSeam", { params: uniform(params), counts, verts: read(verts), edges: read(edges), tris: read(tris), seam: vertClaim }, {
      params: wideParams,
      includes: ["grid", "dead", "cap", "mirror"],
    }),
    mirrorVerts: program("mirrorVerts", { params: uniform(params), counts, verts, edges: read(edges), tris: read(tris), seam: vertClaim }, {
      params: wideParams,
      includes: ["grid", "dead", "cap", "mirror"],
    }),
    mirrorEdges: program("mirrorEdges", {
      params: uniform(params),
      counts,
      verts: read(verts),
      edges,
      tris: read(tris),
      edgeTriCount,
      edgeTris: read(edgeTris),
      seam: vertClaim,
    }, { params: wideParams, includes: ["grid", "dead", "cap", "mirror"] }),
    mirrorTris: program("mirrorTris", { params: uniform(params), counts, verts: read(verts), edges: read(edges), tris, seam: vertClaim }, {
      params: wideParams,
      includes: ["grid", "dead", "cap", "mirror"],
    }),
    mirrorKeep: program("mirrorKeep", {
      params: uniform(params),
      counts,
      verts,
      edges: read(edges),
      tris: read(tris),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      seam: vertClaim,
    }, { params: wideParams, includes: ["grid", "dead", "cap", "mirror"] }),
    startMirror: program("startMirror", { params: uniform(params), counts, verts: read(verts), edges: read(edges), tris: read(tris), meshStats, seam: vertClaim }, {
      includes: ["grid", "dead", "cap", "mirror"],
    }),
    finishMirror: program("finishMirror", { counts, compactCounts: read(compactCounts) }),
    // nearA jako maska korytarzy, żeby zachować keepTri do splatu na kratce folii.
    markWide: program("markWide", { params: uniform(params), dist, skin: read(skin), wideMask: nearA }, { size: cell, includes: ["grid", "carve"] }),
    carveView: program("carveView", {
      params: uniform(params),
      carvePass: dynamic(carvePass, CARVE_BYTES),
      wideMask: read(nearA),
      air,
    }, { size: cell, includes: ["grid", "carveLines"] }),
    carveShallow: program("carveShallow", {
      params: uniform(params),
      carvePass: dynamic(carvePass, CARVE_BYTES),
      wideMask: read(nearA),
      air,
    }, { size: cell, includes: ["grid", "carveLines"] }),
    widenAir: program("widenAir", {
      params: uniform(params),
      carvePass: dynamic(carvePass, CARVE_BYTES),
      dist,
      skin: read(skin),
      air,
    }, { size: cell, includes: ["grid", "carve", "carveLines"] }),
    repairMud: program("repairMud", { params: uniform(params), dist, skin, air: read(air), mudStats }, {
      size: cell,
      includes: ["grid", "mesh"],
    }),
    seedNearAir: program("seedNearAir", { params: uniform(params), air: read(air), nearAir: nearA, wrapStats }, {
      size: cell,
      includes: ["grid"],
    }),
    jumpFlood: program("jumpFlood", {
      params: uniform(params),
      jump: dynamic(jump, JUMP_BYTES),
      dist,
      nearSrc: read(nearA),
      nearDst: nearB,
    }, { size: cell, includes: ["grid", "jump"] }),
    splatNearest: program("splatNearest", {
      keepTri: read(wideMask),
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      dist,
      nearTri,
    }, { params: wideParams, includes: ["geometry", "grid"] }),
    seedNearTarget: program("seedNearTarget", { params: uniform(params), nearTri, nearCell: nearA }, {
      size: cell,
      includes: ["grid"],
    }),
    jumpFloodAll: program("jumpFloodAll", {
      params: uniform(params),
      jump: dynamic(jump, JUMP_BYTES),
      nearSrc: read(nearA),
      nearDst: nearB,
    }, { size: cell, includes: ["grid", "jump"] }),
    markHidden: program("markHidden", {
      params: uniform(params),
      dist,
      skin,
      nearCell: read(nearA),
      nearTri,
      targetVisibility: read(targetVisibility),
    }, { size: cell, includes: ["grid", "visibility"] }),
    measureBurial: program("measureBurial", {
      params: uniform(params),
      dist,
      skin: read(skin),
      air: read(air),
      nearAir: read(nearA),
      wrapStats,
    }, { size: cell, includes: ["grid", "mesh"] }),
    clearVisibility: program("clearVisibility", { visStats }),
    measureVisibility: program("measureVisibility", { params: uniform(params), dist, visibility, visStats }, {
      size: cell,
      includes: ["grid", "visibility"],
    }),
    bakeVisibility: program("bakeVisibility", {
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      visibility: read(visibility),
      visStats,
      targetVisibility,
    }, { params: wideParams, includes: ["grid", "tolerance"] }),
    clearVisHistogram: program("clearVisHistogram", { visHistogram }),
    histogramVisibility: program("histogramVisibility", {
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetVisibility: read(targetVisibility),
      visHistogram,
    }, { params: wideParams }),
    clearSymmetry: program("clearSymmetry", { symResult }),
    symmetryScore: program("symmetryScore", {
      params: uniform(params),
      symPass: dynamic(symPass, SYM_PASS_BYTES),
      symResult: read(symResult),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      dist,
      symScores,
    }, { params: reduceParams, includes: ["grid", "visibility", "reduce"] }),
    symmetryBest: program("symmetryBest", {
      symPass: dynamic(symPass, SYM_PASS_BYTES),
      symScores: read(symScores),
      symResult,
    }, { size: REDUCE_GROUP, params: finalizeParams, includes: ["argmin"] }),
    measureMud: program("measureMud", { params: uniform(params), dist, skin: read(skin), air: read(air), partials }, {
      size: cell,
      params: reduceParams,
      includes: ["grid", "density", "reduce"],
    }),
    finalizeMud: program("finalizeMud", { params: uniform(params), partials: read(partials), mudStats }, {
      size: REDUCE_GROUP,
      params: finalizeParams,
      includes: ["grid", "reduce"],
    }),
    clearMesh: program("clearMesh", { counts, meshStats }),
    seedAdapt: program("seedAdapt", {
      params: uniform(params),
      air: read(air),
      nearTri,
      targetVisibility: read(targetVisibility),
      cellLevel,
      blockVis,
    }, { size: cell, includes: ["grid", "mesh"] }),
    collapseBlocks: program("collapseBlocks", {
      params: uniform(params),
      adaptPass: dynamic(adaptPass, ADAPT_BYTES),
      dist,
      skin: read(skin),
      air: read(air),
      cellLevel,
      blockVis,
    }, { size: cell, includes: ["grid", "mesh", "tolerance", "octree", "nets"] }),
    balanceLeaves: program("balanceLeaves", {
      params: uniform(params),
      adaptPass: dynamic(adaptPass, ADAPT_BYTES),
      air: read(air),
      cellLevel,
    }, { size: cell, includes: ["grid", "mesh", "tolerance", "octree"] }),
    buildVertices: program("buildVertices", {
      params: uniform(params),
      dist,
      skin: read(skin),
      air: read(air),
      cellLevel: read(cellLevel),
      cellVert,
      verts,
      counts,
      meshStats,
    }, { size: cell, includes: ["grid", "mesh", "tolerance", "octree", "nets", "field"] }),
    buildTriangles: program("buildTriangles", {
      params: uniform(params),
      air: read(air),
      cellLevel: read(cellLevel),
      cellVert: read(cellVert),
      verts: read(verts),
      tris,
      edges,
      counts,
      meshStats,
    }, { size: cell, includes: ["grid", "mesh", "tolerance", "octree", "edge"] }),
    countNonManifold: program("countNonManifold", {
      params: uniform(params),
      air: read(air),
      meshStats,
    }, { size: cell, includes: ["grid", "mesh"] }),
    clearAdjacency: program("clearAdjacency", { adjacency, vertDegree }, { params: wideParams }),
    countAdjacency: program("countAdjacency", { counts, edges: read(edges), vertDegree }, { params: wideParams }),
    scanAdjacency: program("scanAdjacency", { counts, vertDegree, adjacency }, {
      size: SCAN_GROUP,
      params: finalizeParams,
      includes: ["scan"],
    }),
    fillAdjacency: program("fillAdjacency", { counts, edges: read(edges), adjacency: read(adjacency), vertDegree, vertEdges }, {
      params: wideParams,
    }),
    sortAdjacency: program("sortAdjacency", { counts, adjacency: read(adjacency), vertEdges }, { params: wideParams }),
    checkAdjacency: program("checkAdjacency", {
      counts,
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      checkStats,
    }, { params: wideParams, includes: ["simplify"] }),
    relaxFoil: program("relaxFoil", {
      params: uniform(params),
      verts,
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edges: read(edges),
      nearTri,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      pullDir: read(pullDir),
    }, { params: wideParams, includes: ["geometry", "grid", "pull", "relax"] }),
    commitRelax: program("commitRelax", { counts, verts }, { params: wideParams }),
    pullFoil: program("pullFoil", {
      params: uniform(params),
      counts,
      verts,
      nearTri,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      skin: read(skin),
      air: read(air),
      pullDir,
    }, { params: wideParams, includes: ["geometry", "grid", "pull", "pullStart"] }),
    smoothPull: program("smoothPull", {
      counts,
      verts,
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edges: read(edges),
      pullDir: read(pullDir),
    }, { params: wideParams }),
    finishPull: program("finishPull", { params: uniform(params), counts, pullDir }, { params: wideParams, includes: ["grid"] }),
    clearFlips: program("clearFlips", { edgeTriCount, edgeFlip, triClaim, triLock, vertClaim, ringClaim }, { params: wideParams }),
    linkEdges: program("linkEdges", {
      counts,
      tris: read(tris),
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTriCount,
      edgeTris,
    }),
    proposeCollapse: program("proposeCollapse", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTriCount,
      edgeTris: read(edgeTris),
      edgeFlip,
    }, { params: wideParams, includes: ["collapse", "collapseKey", "collapseFan"] }),
    claimCollapse: program("claimCollapse", { edges: read(edges), edgeFlip: read(edgeFlip), vertClaim }, { params: wideParams }),
    ringCollapse: program("ringCollapse", {
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      edgeFlip: read(edgeFlip),
      vertClaim,
      ringClaim,
    }, { params: wideParams }),
    tieCollapse: program("tieCollapse", {
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      edgeFlip: read(edgeFlip),
      ringClaim,
      tieClaim: triClaim,
    }, { params: wideParams }),
    applyCollapse: program("applyCollapse", {
      verts,
      tris,
      edges,
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      edgeFlip: read(edgeFlip),
      tieClaim: triClaim,
    }, { params: wideParams, includes: ["dead", "collapse", "collapseKey", "collapseWin", "collapseApply"] }),
    scanCompact: program("scanCompact", {
      counts,
      verts: read(verts),
      edges: read(edges),
      tris: read(tris),
      vertIndex,
      edgeIndex,
      triIndex,
      compactCounts,
    }, { size: SCAN_GROUP, params: finalizeParams, includes: ["scan", "dead", "compact"] }),
    moveVerts: program("moveVerts", { counts, verts: read(verts), vertIndex: read(vertIndex), vertsScratch }, { params: wideParams, includes: ["dead"] }),
    moveEdges: program("moveEdges", { counts, edges: read(edges), vertIndex: read(vertIndex), edgeIndex: read(edgeIndex), edgesScratch }, {
      params: wideParams,
      includes: ["dead"],
    }),
    moveTris: program("moveTris", { counts, tris: read(tris), vertIndex: read(vertIndex), triIndex: read(triIndex), trisScratch }, {
      params: wideParams,
      includes: ["dead"],
    }),
    commitMesh: program("commitMesh", {
      verts,
      edges,
      tris,
      vertsScratch: read(vertsScratch),
      edgesScratch: read(edgesScratch),
      trisScratch: read(trisScratch),
      compactCounts: read(compactCounts),
    }, { params: wideParams }),
    finishCompact: program("finishCompact", { counts, compactCounts: read(compactCounts), meshStats }),
    initQuadrics: program("initQuadrics", {
      counts,
      verts: read(verts),
      tris: read(tris),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      quadrics,
    }, { params: wideParams }),
    edgeCost: program("edgeCost", {
      params: uniform(params),
      counts,
      verts: read(verts),
      edges: read(edges),
      edgeTriCount,
      quadrics,
      nearTri,
      targetVisibility: read(targetVisibility),
      edgeTarget,
    }, { params: wideParams, includes: ["grid", "tolerance", "quadric"] }),
    proposeSimplify: program("proposeSimplify", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      edges: read(edges),
      triNeighbors: read(triNeighbors),
      edgeTris: read(edgeTris),
      edgeTarget: read(edgeTarget),
      edgeFlip,
      dist,
    }, { params: wideParams, includes: ["grid", "flip", "collapseKey", "fan", "clearance", "simplify"] }),
    mergeQuadrics: program("mergeQuadrics", {
      verts: read(verts),
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      edgeTarget: read(edgeTarget),
      tieClaim: triClaim,
      quadrics,
    }, { params: wideParams, includes: ["collapseWin", "quadric"] }),
    applySimplify: program("applySimplify", {
      verts,
      tris,
      edges,
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      edgeTarget: read(edgeTarget),
      tieClaim: triClaim,
    }, { params: wideParams, includes: ["dead", "collapse", "collapseWin", "collapseApply"] }),
    moveVertData: program("moveVertData", {
      counts,
      vertIndex: read(vertIndex),
      quadrics: read(quadrics),
      quadricsScratch,
      pullDir: read(pullDir),
      pullDirScratch,
    }, { params: wideParams, includes: ["dead"] }),
    commitVertData: program("commitVertData", {
      compactCounts: read(compactCounts),
      quadrics,
      quadricsScratch: read(quadricsScratch),
      pullDir,
      pullDirScratch: read(pullDirScratch),
    }, { params: wideParams }),
    finishSimplify: program("finishSimplify", { counts, compactCounts: read(compactCounts), meshStats }),
    markRepair: program("markRepair", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      edges: read(edges),
      dist,
      edgeTriCount,
      edgeTris: read(edgeTris),
      foilCheck,
      edgeFlip,
    }, { params: wideParams, includes: ["grid", "clearance"] }),
    proposeRepair: program("proposeRepair", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTriCount,
      edgeTris: read(edgeTris),
      edgeFlip,
    }, { params: wideParams, includes: ["collapse", "collapseKey", "repairFan"] }),
    finishRepair: program("finishRepair", { counts, compactCounts: read(compactCounts), meshStats }),
    proposeFlips: program("proposeFlips", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      edges: read(edges),
      adjacency: read(adjacency),
      edgeTriCount,
      edgeTris: read(edgeTris),
      edgeFlip,
    }, { params: wideParams, includes: ["flip"] }),
    proposeCrease: program("proposeCrease", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      edges: read(edges),
      edgeTriCount,
      edgeTris: read(edgeTris),
      triNeighbors: read(triNeighbors),
      edgeFlip,
      dist,
    }, { params: wideParams, includes: ["grid", "flip", "fan", "clearance", "simplify", "crease"] }),
    claimFlips: program("claimFlips", {
      tris: read(tris),
      edges: read(edges),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      edgeFlip,
      triClaim,
    }, { params: wideParams, includes: ["flip"] }),
    applyFlips: program("applyFlips", {
      verts: read(verts),
      tris,
      edges,
      edgeTris: read(edgeTris),
      edgeFlip: read(edgeFlip),
      triClaim,
      triLock,
      meshStats,
    }, { params: wideParams, includes: ["flip"] }),
    pushChords: program("pushChords", {
      params: uniform(params),
      counts,
      verts: read(verts),
      tris: read(tris),
      nearTri,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      pullPush,
    }, { includes: ["geometry", "grid", "pull", "pullScale"] }),
    pushVerts: program("pushVerts", { params: uniform(params), counts, verts, pullPush, pullDir }, {
      params: wideParams,
      includes: ["pullScale"],
    }),
    restEdges: program("restEdges", { counts, verts: read(verts), edges }, { params: wideParams }),
    prepareDispatch: program("prepareDispatch", { counts, triDispatch, triDraw }),
    measureMesh: program("measureMesh", { counts, verts: read(verts), tris: read(tris), partials }, {
      params: reduceParams,
      includes: ["reduce"],
    }),
    finalizeMesh: program("finalizeMesh", { counts, partials: read(partials), meshStats }, {
      size: REDUCE_GROUP,
      params: finalizeParams,
      includes: ["reduce"],
    }),
    // Kawałki folii: etykiety wierzchołków w `vertClaim` (rezerwacje kolapsu i szew lustra są wtedy już niepotrzebne).
    seedLabels: program("seedLabels", { counts, meshStats, label: vertClaim }, { params: wideParams }),
    linkLabels: program("linkLabels", { counts, edges: read(edges), label: vertClaim }, { params: wideParams }),
    jumpLabels: program("jumpLabels", { counts, label: vertClaim }, { params: wideParams }),
    countComponents: program("countComponents", { counts, meshStats, label: vertClaim }, { params: wideParams }),
    clearGap: program("clearGap", { params: uniform(params), foilDist, foilTri, gapStats, gapHistogram }, {
      size: cell,
      includes: ["grid", "gap"],
    }),
    splatFoil: program("splatFoil", { params: uniform(params), counts, verts: read(verts), tris: read(tris), foilDist }, {
      includes: ["geometry", "grid", "gap"],
    }),
    splatFoilNearest: program("splatFoilNearest", {
      params: uniform(params),
      counts,
      verts: read(verts),
      tris: read(tris),
      foilDist,
      foilTri,
    }, { includes: ["geometry", "grid", "gap"] }),
    measureGap: program("measureGap", {
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      verts: read(verts),
      tris: read(tris),
      foilTri,
      targetGap,
      gapStats,
      gapHistogram,
    }, { params: wideParams, includes: ["geometry", "grid", "gap", "gapField"] }),
    clearCover: program("clearCover", { foilCover, coverHistogram, triNeighbors }, { params: wideParams, includes: ["cover"] }),
    linkTriangles: program("linkTriangles", {
      tris: read(tris),
      edges: read(edges),
      edgeTriCount,
      edgeTris: read(edgeTris),
      triNeighbors,
    }, { params: wideParams, includes: ["cover"] }),
    measureCover: program("measureCover", {
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetVisibility: read(targetVisibility),
      verts: read(verts),
      tris: read(tris),
      foilTri,
      foilCover,
      triNeighbors: read(triNeighbors),
    }, { params: wideParams, includes: ["geometry", "grid", "gap", "gapField", "cover", "coverWalk"] }),
    finalizeCover: program("finalizeCover", { counts, verts: read(verts), tris: read(tris), foilCover, coverHistogram }, { includes: ["cover"] }),
    clearCheck: program("clearCheck", { params: uniform(params), binCount, checkStats }, { size: cell, includes: ["grid", "check"] }),
    measureQuality: program("measureQuality", {
      params: uniform(params),
      counts,
      verts: read(verts),
      tris: read(tris),
      dist,
      skin: read(skin),
      air: read(air),
      foilCheck,
      checkStats,
    }, { includes: ["grid", "mesh", "field", "check"] }),
    countBins: program("countBins", { params: uniform(params), counts, verts: read(verts), tris: read(tris), binCount }, {
      includes: ["grid", "check"],
    }),
    scanBins: program("scanBins", { params: uniform(params), binCount, binStart }, {
      size: SCAN_GROUP,
      params: finalizeParams,
      includes: ["grid", "check", "scan"],
    }),
    binFoil: program("binFoil", {
      params: uniform(params),
      counts,
      verts: read(verts),
      tris: read(tris),
      binCount,
      binStart: read(binStart),
      binTris,
      checkStats,
    }, { includes: ["grid", "check"] }),
    intersectFoil: program("intersectFoil", {
      params: uniform(params),
      verts: read(verts),
      tris: read(tris),
      binCount,
      binStart: read(binStart),
      binTris: read(binTris),
      foilCheck,
      checkStats,
    }, { size: cell, includes: ["grid", "check"] }),
    clearChord: program("clearChord", { chordStats }),
    measureChord: program("measureChord", {
      params: uniform(params),
      counts,
      dist,
      skin: read(skin),
      air: read(air),
      verts: read(verts),
      tris: read(tris),
      chordStats,
    }, { includes: ["grid", "mesh", "field"] }),
    wrapStart: program("wrapStart", {
      params: uniform(params),
      counts,
      verts,
      nearTri,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      skin: read(skin),
      air: read(air),
      wrapVerts,
    }, { params: wideParams, includes: ["geometry", "grid", "pull", "pullStart"] }),
    edgeScale: program("edgeScale", { counts, verts: read(verts), adjacency: read(adjacency), vertEdges: read(vertEdges), edges: read(edges), wrapVerts }, { params: wideParams }),
    spreadScale: program("spreadScale", { counts, adjacency: read(adjacency), vertEdges: read(vertEdges), edges: read(edges), wrapVerts }, { params: wideParams }),
    commitScale: program("commitScale", { counts, wrapVerts }, { params: wideParams }),
    wrapOffset: program("wrapOffset", { params: uniform(params), counts, wrapVerts, wrapPush }, { params: wideParams }),
    wrapRest: program("wrapRest", { counts, verts: read(verts), edges }, { params: wideParams }),
    foilNormals: program("foilNormals", {
      counts,
      verts: read(verts),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edgeTris: read(edgeTris),
      tris: read(tris),
      wrapVerts,
    }, { params: wideParams }),
    farGoal: program("farGoal", {
      params: uniform(params),
      counts,
      verts: read(verts),
      nearTri,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      dist,
      wrapVerts,
      pullDir,
    }, { params: wideParams, includes: ["geometry", "grid", "pull", "targetBins"] }),
    mapGoal: program("mapGoal", {
      params: uniform(params),
      counts,
      verts: read(verts),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinStart: read(targetBinStart),
      targetBinTris: read(targetBinTris),
      wrapVerts,
      pullDir,
    }, { params: wideParams, includes: ["geometry", "grid", "targetBins", "targetNear"] }),
    mapStrain: program("mapStrain", {
      params: uniform(params),
      counts,
      verts: read(verts),
      edges: read(edges),
      vertEdges: read(vertEdges),
      adjacency: read(adjacency),
      wrapVerts: read(wrapVerts),
      pullDir,
    }, { params: wideParams, includes: ["grid"] }),
    membraneGoal: program("membraneGoal", {
      params: uniform(params),
      counts,
      verts: read(verts),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edges: read(edges),
      wrapVerts: read(wrapVerts),
      pullDir,
    }, { params: wideParams }),
    membraneLimit: program("membraneLimit", {
      params: uniform(params),
      counts,
      verts: read(verts),
      dist,
      skin: read(skin),
      wrapVerts: read(wrapVerts),
      pullDir,
    }, { params: wideParams, includes: ["grid"] }),
    mapStep: program("mapStep", {
      counts,
      verts,
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edges: read(edges),
      edgeTris: read(edgeTris),
      tris: read(tris),
      pullDir: read(pullDir),
    }, { params: wideParams, includes: ["flip"] }),
    suckFoil: program("suckFoil", {
      params: uniform(params),
      counts,
      verts,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinStart: read(targetBinStart),
      targetBinTris: read(targetBinTris),
      wrapVerts,
    }, { params: wideParams, includes: ["geometry", "grid", "targetBins", "targetNear", "wrap"] }),
    contactFoil: program("contactFoil", {
      params: uniform(params),
      counts,
      verts,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinStart: read(targetBinStart),
      targetBinTris: read(targetBinTris),
      wrapVerts,
    }, { params: wideParams, includes: ["geometry", "grid", "targetBins", "targetNear", "wrap"] }),
    settleHeld: program("settleHeld", {
      params: uniform(params),
      counts,
      verts,
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edges: read(edges),
      nearTri,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
    }, { params: wideParams, includes: ["geometry", "grid", "pull"] }),
    clearContact: program("clearContact", { contactStats }),
    measureContact: program("measureContact", {
      params: uniform(params),
      counts,
      verts: read(verts),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinStart: read(targetBinStart),
      targetBinTris: read(targetBinTris),
      contactStats,
    }, { params: wideParams, includes: ["geometry", "grid", "targetBins", "targetNear"] }),
    measureFolds: program("measureFolds", {
      counts,
      verts: read(verts),
      tris: read(tris),
      edgeTriCount,
      edgeTris: read(edgeTris),
      checkStats,
    }, { params: wideParams }),
    chordFoil: program("chordFoil", {
      params: uniform(params),
      counts,
      verts: read(verts),
      tris: read(tris),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinStart: read(targetBinStart),
      targetBinTris: read(targetBinTris),
      wrapPush,
    }, { includes: ["geometry", "grid", "targetBins", "targetNear", "wrapPushScale"] }),
    pushFoil: program("pushFoil", {
      params: uniform(params),
      counts,
      verts,
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinStart: read(targetBinStart),
      targetBinTris: read(targetBinTris),
      wrapVerts,
      wrapPush,
    }, { params: wideParams, includes: ["geometry", "grid", "targetBins", "targetNear", "wrapPushScale", "wrap"] }),
    clearTargetBins: program("clearTargetBins", { params: uniform(params), targetBinCount, contactStats }, {
      size: cell,
      includes: ["targetBins"],
    }),
    countTargetBins: program("countTargetBins", {
      keepTri: read(wideMask),
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinCount,
    }, { params: wideParams, includes: ["targetBins", "targetRange"] }),
    scanTargetBins: program("scanTargetBins", { params: uniform(params), targetBinCount, targetBinStart }, {
      size: SCAN_GROUP,
      params: finalizeParams,
      includes: ["targetBins", "scan"],
    }),
    fillTargetBins: program("fillTargetBins", {
      keepTri: read(wideMask),
      params: uniform(params),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      targetBinStart: read(targetBinStart),
      targetBinCount,
      targetBinTris,
      contactStats,
    }, { params: wideParams, includes: ["targetBins", "targetRange"] }),
  } satisfies Record<ShaderName, unknown>;

  return {
    engine,
    resources: {
      verts,
      adjacency,
      vertEdges,
      edges,
      params,
      counts,
      iteration,
      stats,
      targetVerts,
      targetTris,
      sweep,
      dist,
      air,
      partials,
      mudStats,
      cellVert,
      tris,
      meshStats,
      triDispatch,
      triDraw,
      chordStats,
      skin,
      nearTri,
      nearA,
      nearB,
      jump,
      adaptPass,
      carvePass,
      foilDist,
      foilTri,
      targetGap,
      gapStats,
      gapHistogram,
      foilCover,
      coverHistogram,
      triNeighbors,
      binCount,
      binTris,
      binStart,
      foilCheck,
      checkStats,
      pullPush,
      pullDir,
      vertDegree,
      edgeTriCount,
      edgeTris,
      edgeFlip,
      triClaim,
      triLock,
      vertClaim,
      ringClaim,
      vertIndex,
      edgeIndex,
      triIndex,
      vertsScratch,
      edgesScratch,
      trisScratch,
      compactCounts,
      quadrics,
      quadricsScratch,
      pullDirScratch,
      edgeTarget,
      cellLevel,
      blockVis,
      wrapStats,
      visibility,
      visStats,
      targetVisibility,
      visHistogram,
      symPass,
      symScores,
      symResult,
      wrapVerts,
      targetBinCount,
      targetBinStart,
      targetBinTris,
      contactStats,
      cutDepth,
    },
    programs,
  } as const;
}
