import { locations } from "@sandblaster/core";
import { scope, wgsl } from "@schema-pop/schema";

export const $ = scope({
  ...wgsl.import(),
  ...locations(["f32", "vec2f", "vec3f", "vec4f"], [0, 1, 2, 3, 4, 5, 6, 7]),

  Vertex: {
    pos: ["vec3f", "=", () => [0, 0, 0]],
    invMass: "f32 = 1",
    prevPos: ["vec3f", "=", () => [0, 0, 0]],
    flags: "u32 = 0",
    iterPos: ["vec3f", "=", () => [0, 0, 0]],
  },

  Adjacency: {
    start: "u32 = 0",
    count: "u32 = 0",
  },

  Edge: {
    a: "u32 = 0",
    b: "u32 = 0",
    rest: "f32 = 0",
    lambda: "f32 = 0",
    corr: ["vec3f", "=", () => [0, 0, 0]],
  },

  Iteration: {
    omega: "f32 = 1",
    gamma: "f32 = 1",
  },

  Frame: {
    gravity: ["vec3f", "=", () => [0, 0, 0]],
    dt: "f32 = 0.016",
    vertCount: "u32 = 0",
    edgeCount: "u32 = 0",
    damping: "f32 = 0.99",
    stretchCompliance: "f32 = 0",
  },

  Stats: {
    maxResidual: "au32 = 0",
    sumResidual: "au32 = 0",
  },

  TargetVertex: {
    pos: ["vec3f", "=", () => [0, 0, 0]],
  },

  TargetTri: {
    a: "u32 = 0",
    b: "u32 = 0",
    c: "u32 = 0",
  },

  Grid: {
    origin: ["vec3f", "=", () => [0, 0, 0]],
    h: "f32 = 1",
    res: "u32 = 0",
    triCount: "u32 = 0",
    skin: "f32 = 0",
    ramp: "f32 = 0",
  },

  Sweep: {
    axis: "u32 = 0",
    pad: "u32 = 0",
  },

  MudStats: {
    floodChanges: "au32 = 0",
    area: "f32 = 0",
    volume: "f32 = 0",
  },
});

export type ShrinkwrapScope = typeof $.t;
