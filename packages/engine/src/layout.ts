export const LIMITS = {
  MAX_VERTS: 163842,
  MAX_EDGES: 491520,
  MAX_ITERATIONS: 256,
  MAX_TARGET_VERTS: 1 << 20,
  MAX_TARGET_TRIS: 1 << 20,
  MAX_GRID_RES: 256,
} as const;

export const UNIFORM_STRIDE = 256;
export const ITERATION_BYTES = 8;
export const SWEEP_BYTES = 8;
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
  "seedAir",
  "floodAxis",
  "measureMud",
  "finalizeMud",
] as const;
export type ShaderName = (typeof SHADER_NAMES)[number];

export const INCLUDE_NAMES = ["geometry", "grid", "density", "reduce"] as const;
export type IncludeName = (typeof INCLUDE_NAMES)[number];

export const BUFFER_LABELS = {
  verts: "verts",
  adjacency: "adjacency",
  vertEdges: "vertEdges",
  edges: "edges",
  frame: "frame",
  iteration: "iteration",
  stats: "stats",
  targetVerts: "targetVerts",
  targetTris: "targetTris",
  grid: "grid",
  sweep: "sweep",
  dist: "dist",
  air: "air",
  partials: "partials",
  mudStats: "mudStats",
} as const;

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
