import { Sandblaster, type BufferResource, type BufferResourceUse } from "@sandblaster/core";
import { $ } from "@shrinkwrap/schema";
import {
  BUFFER_LABELS,
  CELL_GROUP,
  INCLUDE_NAMES,
  ITERATION_BYTES,
  LIMITS,
  LINE_GROUP,
  MAX_PARTIALS,
  REDUCE_GROUP,
  SHADER_NAMES,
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
  const frame = engine.buffer(engine.type("Frame"), { label: BUFFER_LABELS.frame });
  const iteration = engine.buffer(engine.type("Iteration"), {
    label: BUFFER_LABELS.iteration,
    size: LIMITS.MAX_ITERATIONS * UNIFORM_STRIDE,
  });
  const stats = engine.buffer(engine.type("Stats"), { label: BUFFER_LABELS.stats, readback: true });

  const targetVerts = engine.buffer(engine.type("TargetVertex"), {
    label: BUFFER_LABELS.targetVerts,
    count: LIMITS.MAX_TARGET_VERTS,
  });
  const targetTris = engine.buffer(engine.type("TargetTri"), {
    label: BUFFER_LABELS.targetTris,
    count: LIMITS.MAX_TARGET_TRIS,
  });
  const grid = engine.buffer(engine.type("Grid"), { label: BUFFER_LABELS.grid });
  const sweep = engine.buffer(engine.type("Sweep"), {
    label: BUFFER_LABELS.sweep,
    size: 3 * UNIFORM_STRIDE,
  });
  const dist = engine.buffer(engine.type("au32"), { label: BUFFER_LABELS.dist, count: cells });
  const air = engine.buffer(engine.type("u32"), { label: BUFFER_LABELS.air, count: cells });
  const partials = engine.buffer(engine.type("f32"), {
    label: BUFFER_LABELS.partials,
    count: 2 * MAX_PARTIALS,
  });
  const mudStats = engine.buffer(engine.type("MudStats"), {
    label: BUFFER_LABELS.mudStats,
    readback: true,
  });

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
    integrate: program("integrate", { frame: uniform(frame), verts }),
    resetLambda: program("resetLambda", { frame: uniform(frame), edges }),
    solveDistance: program("solveDistance", { frame: uniform(frame), verts: read(verts), edges }),
    chebyshev: program("chebyshev", {
      frame: uniform(frame),
      iteration: dynamic(iteration, ITERATION_BYTES),
      adjacency: read(adjacency),
      vertEdges: read(vertEdges),
      edges: read(edges),
      verts,
    }),
    clearStats: program("clearStats", { stats }),
    measureResidual: program("measureResidual", {
      frame: uniform(frame),
      verts: read(verts),
      edges: read(edges),
      stats,
    }),
    clearGrid: program("clearGrid", { grid: uniform(grid), dist, air, mudStats }, {
      size: cell,
      includes: ["grid"],
    }),
    splatDistance: program("splatDistance", {
      grid: uniform(grid),
      targetVerts: read(targetVerts),
      targetTris: read(targetTris),
      dist,
    }, { includes: ["geometry", "grid"] }),
    seedAir: program("seedAir", { grid: uniform(grid), dist, air }, {
      size: cell,
      includes: ["grid"],
    }),
    floodAxis: program("floodAxis", {
      grid: uniform(grid),
      sweep: dynamic(sweep, SWEEP_BYTES),
      dist,
      air,
      mudStats,
    }, { size: line, includes: ["grid"] }),
    measureMud: program("measureMud", { grid: uniform(grid), dist, air: read(air), partials }, {
      size: cell,
      params: reduceParams,
      includes: ["grid", "density", "reduce"],
    }),
    finalizeMud: program("finalizeMud", { grid: uniform(grid), partials: read(partials), mudStats }, {
      size: REDUCE_GROUP,
      params: finalizeParams,
      includes: ["grid", "reduce"],
    }),
  } satisfies Record<ShaderName, unknown>;

  return {
    engine,
    resources: {
      verts,
      adjacency,
      vertEdges,
      edges,
      frame,
      iteration,
      stats,
      targetVerts,
      targetTris,
      grid,
      sweep,
      dist,
      air,
      partials,
      mudStats,
    },
    programs,
  } as const;
}
