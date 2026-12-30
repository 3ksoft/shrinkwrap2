import { scope, wgsl } from "@schema-pop/schema";
import { SHADER_IO } from "./shaderIo";

export const $ = scope({
  ...wgsl.import(),
  ...SHADER_IO,

  Vertex: {
    pos: "vec3f",
    invMass: "f32",
    prevPos: "vec3f",
    id: "u32",
    iterPos: "vec3f",
  },

  Adjacency: {
    start: "u32",
    count: "u32",
  },

  Edge: {
    a: "u32",
    b: "u32",
    rest: "f32",
    lambda: "f32",
    corr: "vec3f",
  },

  Tri: {
    a: "u32",
    b: "u32",
    c: "u32",
  },

  Iteration: {
    omega: "f32",
    gamma: "f32",
  },

  Params: {
    gravity: "vec3f",
    dt: "f32",
    origin: "vec3f",
    h: "f32",
    selectedVertices: "vec3u",
    res: "u32",
    damping: "f32",
    stretchCompliance: "f32",
    skin: "f32",
    ramp: "f32",
    targetTriCount: "u32",
    visibilityThreshold: "f32",
    viewCone: "f32",
    adaptTolerance: "f32",
    pullOffset: "f32",
    pullEdge: "f32",
    carveDepth: "f32",
    minFeature: "u32",
    cutNormal: "vec3f",
    cutOffset: "f32",
    cutLid: "u32",
    tunnelRadius: "u32",
    faceBias: "f32",
    digLid: "u32",
    noHold: "u32",
    mudRes: "u32",
  },

  Counts: {
    vertCount: "au32",
    edgeCount: "au32",
    triCount: "au32",
  },

  TargetVertex: {
    x: "f32",
    y: "f32",
    z: "f32",
  },

  TargetTri: {
    a: "u32",
    b: "u32",
    c: "u32",
  },

  Stats: {
    maxResidual: "au32",
    sumResidual: "au32",
  },

  MudStats: {
    floodChanges: "au32",
    repairs: "au32",
    area: "f32",
    volume: "f32",
  },

  MeshStats: {
    area: "f32",
    volume: "f32",
    nonManifoldEdges: "au32",
    openQuads: "au32",
    overflow: "au32",
    flips: "au32",
    collapses: "au32",
    simplified: "au32",
    repaired: "au32",
    repairRounds: "au32",
    components: "au32",
  },

  Quadric: {
    aa: "vec3f",
    c: "f32",
    ab: "vec3f",
    b: "vec3f",
  },

  ChordStats: {
    vertexDeficit: "au32",
    vertexExcess: "au32",
    edgeDeficit: "au32",
    edgeExcess: "au32",
    faceDeficit: "au32",
    faceExcess: "au32",
  },

  DispatchArgs: {
    x: "u32",
    y: "u32",
    z: "u32",
  },

  DrawArgs: {
    vertexCount: "u32",
    instanceCount: "u32",
    firstVertex: "u32",
    firstInstance: "u32",
  },

  Sweep: {
    axis: "u32",
  },

  Jump: {
    step: "u32",
  },

  AdaptPass: {
    level: "u32",
  },

  CarvePass: {
    view: "u32",
  },

  SymPass: {
    thetaSpan: "f32",
    offsetSpan: "f32",
  },

  SymResult: {
    theta: "f32",
    offset: "f32",
    score: "f32",
  },

  VisStats: {
    cells: "au32",
    visibleCells: "au32",
    minVisible: "au32",
    maxVisible: "au32",
    sumVisible: "au32",
  },

  CompactCounts: {
    verts: "u32",
    edges: "u32",
    tris: "u32",
  },

  CheckStats: {
    intersections: "au32",
    binOverflow: "au32",
    needles: "au32",
    minQuality: "au32",
    flipped: "au32",
    adjacencyErrors: "au32",
    shortEdges: "au32",
    folds: "au32",
    sharpFolds: "au32",
    maxDegree: "au32",
    highDegree: "au32",
  },

  WrapVertex: {
    normal: "vec3f",
    bound: "f32",
    dist: "f32",
    offset: "f32",
    scale: "f32",
    freeReach: "f32",
  },

  WrapPush: {
    x: "ai32",
    y: "ai32",
    z: "ai32",
    count: "au32",
    offset: "f32",
  },

  ContactStats: {
    minDist: "au32",
    maxDist: "au32",
    frozen: "au32",
    binOverflow: "au32",
  },

  GapStats: {
    maxDist: "au32",
    unreached: "au32",
  },

  WrapStats: {
    maxBurial: "au32",
    cells: "au32",
    unreached: "au32",
  },

  SheetView: {
    right: "vec3f",
    scale: "f32",
    forward: "vec3f",
    enabled: "u32",
    pixel: "vec2f",
    plane: "vec2f",
    up: "vec3f",
    depth: "f32",
    distance: "f32",
    fadeY: "vec2f",
  },

  SheetFit: {
    scale: "vec3f",
    offset: "vec3f",
    depthSpread: "vec4f",
    depthSlope: "vec4f",
  },

  RenderCamera: {
    viewProj: "mat4x4f",
    eye: "vec3f",
    mode: "u32",
    colorSource: "u32",
    foilSource: "u32",
    appearance: "u32",
    activeObject: "u32",
    previewNormal: "vec3f",
    previewOffset: "f32",
    wire: "u32",
    frontPriority: "f32",
    unlitSheet: "u32",
  },
});

export type ShrinkwrapScope = typeof $.t;
