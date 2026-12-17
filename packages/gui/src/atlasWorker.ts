// Atlas UV (`unwrapFoil`) poza wątkiem strony. xatlas-wasm tnie folię 160 tys. trójkątów na wyspy ok. 70 s
// (sfera tej wielkości 95 s, 40 tys. trójkątów 13 s), a w wątku głównym przeglądarka zgłasza zawieszenie strony.
import { unwrapFoil } from "./atlas";
import type { FoilMesh } from "./obj";

const post = (message: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);

self.addEventListener("message", async ({ data }: MessageEvent<{ mesh: FoilMesh; resolution: number }>) => {
  try {
    const atlas = await unwrapFoil(data.mesh, data.resolution, (stage) => post({ stage }));
    post({ atlas }, [atlas.positions.buffer, atlas.normals.buffer, atlas.uvs.buffer, atlas.indices.buffer]);
  } catch (error) {
    post({ error: error instanceof Error ? error.message : String(error) });
  }
});
