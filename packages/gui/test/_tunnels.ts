// Zamykanie tuneli na pełnej ścieżce GUI (błotko flood albo views, siatka adaptacyjna, owijanie 0.1 h, upraszczanie, naprawa): χ, kawałki,
// genus, przecięcia, odwrócone i czas budowy (mediana z 3) bez zamykania i przy kilku szerokościach.
//
//   bun test/_tunnels.ts ../assets/out/chapel/chapel.glb 64 flood -y -0.885   # cięcie z pokrywką (pokrywka tylko przy flood)
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { createEngine } from "../src/engine";
import { parseModel } from "../src/mesh";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const [model = "../assets/out/chapel/chapel.glb", resArg = "64", mud = "flood", side, at] = process.argv.slice(2);
const res = Number(resArg);
const sw = await createEngine();
sw.setMud(mud as "flood" | "views");
sw.setAdaptive(true);
sw.setPull(0.1);
sw.setWrap(true);
sw.setSimplify(true);
sw.setRepair(32);
sw.setAdaptTolerance(64);
if (side) {
  const axis = { x: 0, y: 1, z: 2 }[side.slice(1)] as 0 | 1 | 2;
  sw.setCut({ axis, sign: side[0] === "-" ? -1 : 1, at: Number(at ?? 0) });
  sw.setLid(true);
}

const file = resolve(process.cwd(), model);
sw.loadTarget(parseModel(file, readFileSync(file).buffer as ArrayBuffer));
await sw.analyzeTarget();
for (const width of [0, 4, 6, 8, 12]) {
  sw.setTunnel(width / 2);
  const times: number[] = [];
  let stats: Awaited<ReturnType<typeof sw.buildFoil>> | undefined;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    stats = await sw.buildFoil(res);
    times.push(performance.now() - t0);
  }
  const s = stats!;
  const chi = s.vertCount - s.edgeCount + s.triCount;
  const time = [...times].sort((a, b) => a - b)[1]!;
  console.log(
    `tunnels ${width ? `${width} h` : "off"}: V ${s.vertCount}, χ ${chi}, kawałki ${s.components}, genus ${s.components - chi / 2}, ` +
      `przecięcia ${s.check.intersections}, odwrócone ${s.check.flipped}, objętość ${s.volume.toFixed(4)}, ${(time / 1000).toFixed(2)} s`,
  );
}
process.exit(0);
