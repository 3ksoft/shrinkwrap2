import { Sandblaster } from "@sandblaster/core";
import { shrinkwrapArtifact } from "./shrinkwrap.artifact.generated";
import { ADAPT_LEVELS, BUFFER_LABELS, CARVE_LINES, JUMP_STEPS, LIMITS, SHADER_NAMES, SYM_LEVELS, UNIFORM_STRIDE, type ShaderName } from "./layout";

export function defineShrinkwrapFromArtifact() {
  const engine = Sandblaster.fromArtifact(shrinkwrapArtifact, {
    codec: "jit",
    buffers: {
      [BUFFER_LABELS.verts]: { readback: true },
      [BUFFER_LABELS.tris]: { readback: true },
      [BUFFER_LABELS.foilCheck]: { readback: true },
      [BUFFER_LABELS.counts]: { readback: true },
      [BUFFER_LABELS.stats]: { readback: true },
      [BUFFER_LABELS.mudStats]: { readback: true },
      [BUFFER_LABELS.meshStats]: { readback: true },
      [BUFFER_LABELS.chordStats]: { readback: true },
      [BUFFER_LABELS.wrapStats]: { readback: true },
      [BUFFER_LABELS.visStats]: { readback: true },
      [BUFFER_LABELS.visHistogram]: { readback: true },
      [BUFFER_LABELS.gapStats]: { readback: true },
      [BUFFER_LABELS.gapHistogram]: { readback: true },
      [BUFFER_LABELS.coverHistogram]: { readback: true },
      [BUFFER_LABELS.foilCover]: { readback: true },
      [BUFFER_LABELS.checkStats]: { readback: true },
      [BUFFER_LABELS.symResult]: { readback: true },
      [BUFFER_LABELS.contactStats]: { readback: true },
      [BUFFER_LABELS.symPass]: { size: SYM_LEVELS.length * UNIFORM_STRIDE },
      [BUFFER_LABELS.jump]: { size: JUMP_STEPS.length * UNIFORM_STRIDE },
      [BUFFER_LABELS.adaptPass]: { size: ADAPT_LEVELS * UNIFORM_STRIDE },
      [BUFFER_LABELS.carvePass]: { size: 2 * CARVE_LINES * UNIFORM_STRIDE },
      [BUFFER_LABELS.triDispatch]: { usage: GPUBufferUsage.INDIRECT },
      [BUFFER_LABELS.triDraw]: { usage: GPUBufferUsage.INDIRECT },
      [BUFFER_LABELS.iteration]: { size: LIMITS.MAX_ITERATIONS * UNIFORM_STRIDE },
      [BUFFER_LABELS.sweep]: { size: 3 * UNIFORM_STRIDE },
    },
  });
  const resources = Object.fromEntries(
    Object.entries(BUFFER_LABELS).map(([key, label]) => [key, engine.resource(label)]),
  ) as Record<keyof typeof BUFFER_LABELS, ReturnType<typeof engine.resource>>;
  const programs = Object.fromEntries(
    SHADER_NAMES.map((name) => [name, engine.computeProgram(name)]),
  ) as Record<ShaderName, ReturnType<typeof engine.computeProgram>>;
  return { engine, resources, programs } as const;
}

export type ShrinkwrapDefinition = ReturnType<typeof defineShrinkwrapFromArtifact>;
