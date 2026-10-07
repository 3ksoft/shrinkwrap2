import { Sandblaster } from "@sandblaster/core";
import { shrinkwrapArtifact } from "./shrinkwrap.artifact.generated";
import { BUFFER_LABELS, LIMITS, SHADER_NAMES, UNIFORM_STRIDE, type ShaderName } from "./layout";

export function defineShrinkwrapFromArtifact() {
  const engine = Sandblaster.fromArtifact(shrinkwrapArtifact, {
    codec: "jit",
    buffers: {
      [BUFFER_LABELS.verts]: { readback: true },
      [BUFFER_LABELS.stats]: { readback: true },
      [BUFFER_LABELS.mudStats]: { readback: true },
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
