// Renderer bez przeglądarki: Dawn, offscreen tekstura, pick środka kadru w trybach 1/2/3,
// kolor zaznaczonej ściany i centrowanie na trafionym punkcie. Sprawdza, że shader się
// kompiluje, a pick daje id, które wracają przez `params.selectedVertices` jako podświetlenie.
// Dalej: GLB z teksturą (UV + obraz; webp dekoduje dopiero przeglądarka, więc tu idzie
// syntetyczna szachownica), największy PLY z katalogu (limity buforów, kolory wierzchołków)
// i ustawianie widoku wzdłuż osi dla gizma.
import { COVER_HIST_BINS, COVER_HIST_LOG2 } from "@shrinkwrap/engine";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { create, globals } from "webgpu";
import { OrbitCamera } from "../src/camera";
import { createEngine } from "../src/engine";
import { parseModel, type TargetMesh } from "../src/mesh";
import { foilToObj } from "../src/obj";
import { Renderer, type SelectMode } from "../src/renderer";

Object.assign(globalThis, globals);
// Instancja Dawna musi zostać osiągalna, inaczej proces pada na `std::system_error`.
Object.defineProperty(globalThis, "navigator", { value: { gpu: create([]) }, configurable: true });

const SIZE = 256;
const sw = await createEngine();
const renderer = await Renderer.create(sw, null, "rgba8unorm");
const color = sw.device.createTexture({
  size: [SIZE, SIZE],
  format: "rgba8unorm",
  usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
});
const camera = new OrbitCamera();
let drawn = 0;

function load(name: string): TargetMesh {
  const file = resolve(import.meta.dir, "../public/models", name);
  const started = performance.now();
  const mesh = parseModel(file, readFileSync(file).buffer as ArrayBuffer);
  drawn = mesh.indices.length / 3;
  sw.loadTarget(mesh);
  renderer.setAppearance(mesh.colors ? { colors: mesh.colors } : {});
  camera.reset();
  console.log(`model ${name}: ${mesh.positions.length / 3} wierzchołków, ${drawn} trójkątów, wczytanie ${(performance.now() - started).toFixed(0)} ms`);
  return mesh;
}

function pickAt(mode: SelectMode, x = SIZE / 2, y = SIZE / 2) {
  const result = renderer.pick(x, y)!;
  renderer.view.mode = mode;
  renderer.render(color, camera, drawn);
  return result;
}

async function readPixels(): Promise<Uint8Array> {
  const buffer = sw.device.createBuffer({ size: SIZE * SIZE * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = sw.device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: color }, { buffer, bytesPerRow: SIZE * 4 }, [SIZE, SIZE]);
  sw.device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const px = new Uint8Array(buffer.getMappedRange().slice(0));
  buffer.unmap();
  buffer.destroy();
  return px;
}

async function centerColor(mode: SelectMode) {
  renderer.view.mode = mode;
  renderer.render(color, camera, drawn);
  const px = await readPixels();
  const i = 4 * ((SIZE / 2) * SIZE + SIZE / 2);
  return [px[i]!, px[i + 1]!, px[i + 2]!];
}

/** Cały kadr: udział pikseli modelu, ich średni kolor i piksel modelu najbliższy środka. */
async function frame(mode: SelectMode) {
  renderer.view.mode = mode;
  renderer.render(color, camera, drawn);
  const px = await readPixels();
  const background = [px[0]!, px[1]!, px[2]!];
  let covered = 0;
  const sum = [0, 0, 0];
  let nearest: [number, number] = [SIZE / 2, SIZE / 2];
  let best = Infinity;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (px[4 * i] === background[0] && px[4 * i + 1] === background[1] && px[4 * i + 2] === background[2]) continue;
    covered++;
    for (let c = 0; c < 3; c++) sum[c]! += px[4 * i + c]!;
    const [x, y] = [i % SIZE, Math.floor(i / SIZE)];
    const d = Math.hypot(x - SIZE / 2, y - SIZE / 2);
    if (d < best) [best, nearest] = [d, [x, y]];
  }
  return { coverage: covered / (SIZE * SIZE), mean: sum.map((v) => Math.round(v / Math.max(covered, 1))), nearest };
}

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

{
  const mesh = load("proc/hat.glb");
  const valid = (id: number) => id >= 1 && id <= mesh.positions.length / 3;
  const before = await centerColor(3);
  for (const mode of [1, 2, 3] as const) {
    const { ids } = await pickAt(mode);
    const picked = ids.filter((id) => id > 0);
    check(picked.length === mode && picked.every(valid), `tryb ${mode}: pick [${ids.join(", ")}]`);
    if (mode === 3) {
      sw.select(ids);
      const after = await centerColor(3);
      check(after[0]! > after[2]! + 60 && before[0]! < before[2]! + 30, `ściana podświetlona: rgb ${before} → ${after}`);
    }
  }
  const { hit } = await pickAt(1);
  check(hit !== null && hit.every((c) => Math.abs(c) <= 1.001), `trafienie w [-1, 1]³: ${hit?.map((c) => c.toFixed(3))}`);
  if (hit) {
    camera.yaw += 0.7;
    camera.center(hit);
    const again = (await pickAt(1)).hit;
    const moved = again ? Math.hypot(again[0] - hit[0], again[1] - hit[1], again[2] - hit[2]) : Infinity;
    // Środek kadru to piksel (128, 128), pół piksela od promienia przez cel; na skośnej
    // powierzchni trafienie przesuwa się o kilka pikseli. Tolerancja w pikselach świata.
    const pixel = (2 * camera.distance * Math.tan(camera.fovY / 2)) / SIZE;
    check(moved < 3 * pixel, `po centrowaniu środek kadru trafia ten sam punkt: Δ = ${moved.toFixed(4)} (piksel ${pixel.toFixed(4)})`);
  }
  camera.reset();
  camera.distance = 12;
  camera.yaw += Math.PI / 2;
  const background = await pickAt(1, 2, 2);
  check(background.ids.every((id) => id === 0) && background.hit === null, "tło: pick [0, 0, 0], brak trafienia");
}

/** Szachownica n × n w dwóch kolorach jako surowe RGBA. */
function checker(n: number, a: number[], b: number[]) {
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) data.set([...((((i % n) + Math.floor(i / n)) % 2 ? a : b)), 255], 4 * i);
  return { width: n, height: n, data };
}

{
  const mesh = load("slan/7_agent_f.glb");
  check(mesh.uvs?.length === (2 * mesh.positions.length) / 3, `GLB: UV na każdy wierzchołek (${(mesh.uvs?.length ?? 0) / 2})`);
  check(mesh.texture?.mimeType === "image/webp" && mesh.texture.bytes.length > 1000, `GLB: obraz base color ${mesh.texture?.mimeType}, ${mesh.texture?.bytes.length} B`);
  const gray = await frame(1);
  renderer.setAppearance({ uvs: mesh.uvs!, image: checker(8, [220, 40, 40], [40, 200, 60]) });
  const small = await frame(1);
  renderer.setAppearance({ uvs: mesh.uvs!, image: checker(64, [40, 60, 220], [230, 230, 230]) });
  const large = await frame(1);
  check(small.mean[0]! + small.mean[1]! > 2 * small.mean[2]!, `tekstura 8×8 czerwono-zielona: średnia rgb ${gray.mean} → ${small.mean}`);
  check(large.mean[2]! > large.mean[0]! && large.mean.join() !== small.mean.join(), `tekstura po zmianie rozmiaru na 64×64 (niebiesko-biała): ${large.mean}`);
}

{
  const mesh = load("slanprops/7_crates.ply");
  check(mesh.colors !== undefined, "PLY ma kolory wierzchołków");
  renderer.setAppearance({});
  const gray = await frame(1);
  renderer.setAppearance({ colors: mesh.colors! });
  const started = performance.now();
  const tinted = await frame(1);
  console.log(`     render + odczyt kadru: ${(performance.now() - started).toFixed(0)} ms`);
  check(gray.coverage > 0.05, `model w kadrze: ${(100 * gray.coverage).toFixed(1)}% pikseli`);
  check(gray.mean.join() !== tinted.mean.join(), `kolory wierzchołków: średnia rgb ${gray.mean} → ${tinted.mean}`);
  const { ids } = await pickAt(3, ...tinted.nearest);
  check(ids.every((id) => id >= 1 && id <= mesh.positions.length / 3), `pick ściany przy (${tinted.nearest}): [${ids.join(", ")}]`);
}

{
  const view = new OrbitCamera();
  const near = (v: number[], w: number[]) => v.every((x, i) => Math.abs(x - w[i]!) < 0.03);
  const along = ([0, 1, 2] as const).flatMap((axis) => ([1, -1] as const).map((sign) => {
    view.lookAlong(axis, sign);
    const expected = [0, 0, 0];
    expected[axis] = -sign;
    return near(view.basis().forward, expected);
  }));
  check(along.every(Boolean), `widok wzdłuż ±X ±Y ±Z patrzy w stronę -znak·oś: ${along.map((ok) => (ok ? "✓" : "✗")).join(" ")}`);
}

{
  // Folia: siatka z błotka wokół celu, rysowana przez drawIndirect. Pick idzie przez nią do celu.
  const mesh = load("proc/hat.glb");
  renderer.setAppearance({});
  renderer.view.foil = "hidden";
  const bare = await frame(3);
  const started = performance.now();
  const target = await sw.analyzeTarget();
  console.log(`     analyzeTarget (256³) + odczyt: ${(performance.now() - started).toFixed(0)} ms, symetria θ ${((target.symmetry.theta * 180) / Math.PI).toFixed(1)}°, misfit ${(target.symmetry.misfit / target.h).toFixed(2)} h`);
  const stats = await sw.buildFoil(96);
  console.log(`     buildFoil res 96 + odczyt: ${(performance.now() - started).toFixed(0)} ms`);
  const chi = stats.vertCount - stats.edgeCount + stats.triCount;
  check(
    stats.triCount > 0 && stats.nonManifoldEdges === 0 && stats.openQuads === 0 && stats.overflow === 0,
    `folia: V ${stats.vertCount}, E ${stats.edgeCount}, F ${stats.triCount}, χ ${chi}, pole ${stats.area.toFixed(4)}, objętość ${stats.volume.toFixed(4)}`,
  );
  check(stats.area > 0 && stats.volume > 0, "folia: dodatnie pole i objętość (normalne na zewnątrz)");
  {
    // Model z palcami blisko siebie: bez naprawy konfiguracji krytycznych miał krawędzie nierozmaitościowe.
    load("slan/7_agent_f.glb");
    await sw.analyzeTarget();
    const fingers = await sw.buildFoil(128);
    check(
      fingers.nonManifoldEdges === 0 && fingers.openQuads === 0 && fingers.overflow === 0,
      `agent_f res 128: ${fingers.nonManifoldEdges} krawędzi nierozmaitościowych, χ ${fingers.vertCount - fingers.edgeCount + fingers.triCount}, napraw błotka ${fingers.repairs}`,
    );
    load("proc/hat.glb");
  }
  // Po ponownym wczytaniu bez analizy folia jest jednolita: zaznaczanie porównuje id z tą budową.
  const current = await sw.buildFoil(96);
  {
    // OBJ: czworościan foremny o środku w zerze ma normalne wierzchołków równe znormalizowanym pozycjom,
    // a ściany indeksy od 1; folia kapelusza wraca z pliku z tymi samymi V, F i χ, normalnymi na zewnątrz.
    const tetra = { positions: new Float32Array([1, 1, 1, 1, -1, -1, -1, 1, -1, -1, -1, 1]), indices: new Uint32Array([0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2]) };
    const tetraObj = foilToObj(tetra, "tetra").split("\n");
    const vn = tetraObj.filter((l) => l.startsWith("vn ")).map((l) => l.split(" ").slice(1).map(Number));
    const tetraOk = vn.length === 4 && vn.every((n, v) => n.every((x, k) => Math.abs(x - tetra.positions[v * 3 + k]! / Math.sqrt(3)) < 1e-5)) && tetraObj.includes("f 1//1 2//2 3//3");
    check(tetraOk, `OBJ czworościanu: normalne wierzchołków = pozycje / √3, ściany od 1`);
    const obj = foilToObj(await sw.readFoil(), "hat-foil").split("\n");
    const positions = obj.filter((l) => l.startsWith("v ")).map((l) => l.split(" ").slice(1).map(Number));
    const normals = obj.filter((l) => l.startsWith("vn ")).map((l) => l.split(" ").slice(1).map(Number));
    const faces = obj.filter((l) => l.startsWith("f ")).map((l) => l.split(" ").slice(1).map((x) => Number(x.split("//")[0])));
    const edges = new Set(faces.flatMap((f) => [0, 1, 2].map((k) => [f[k]!, f[(k + 1) % 3]!].sort((x, y) => x - y).join())));
    const inRange = faces.every((f) => f.every((i) => i >= 1 && i <= positions.length));
    const center = [0, 1, 2].map((k) => positions.reduce((sum, p) => sum + p[k]!, 0) / positions.length);
    const outward = normals.filter((n, v) => n.reduce((sum, x, k) => sum + x * (positions[v]![k]! - center[k]!), 0) > 0).length / normals.length;
    const chi = positions.length - edges.size + faces.length;
    check(
      positions.length === current.vertCount && faces.length === current.triCount && chi === current.vertCount - current.edgeCount + current.triCount && inRange && outward > 0.9,
      `OBJ folii: V ${positions.length}, F ${faces.length}, χ ${chi}, normalne na zewnątrz ${(100 * outward).toFixed(0)} %`,
    );
  }
  renderer.view.foil = "glass";
  const wrapped = await frame(3);
  check(wrapped.coverage > bare.coverage, `folia poszerza sylwetkę: ${(100 * bare.coverage).toFixed(1)}% → ${(100 * wrapped.coverage).toFixed(1)}%`);
  check(wrapped.mean[2]! > bare.mean[2]!, `folia barwi kadr na niebiesko: rgb ${bare.mean} → ${wrapped.mean}`);
  const { ids } = await pickAt(3);
  check(ids.every((id) => id >= 1 && id <= mesh.positions.length / 3), `pick przez folię trafia ścianę celu: [${ids.join(", ")}]`);
  {
    // Pokrycie bez analizy (widoczność nieznana, liczy się cały cel): histogram zbiera całe pole folii, a folia
    // dociągnięta do kapelusza leży nad celem jak on sam, więc połowa pola ma pokrycie między ½ a 2.
    const total = current.cover.reduce((a, b) => a + b, 0);
    let sum = 0;
    const k = current.cover.findIndex((a) => (sum += a) >= total / 2);
    const median = 2 ** (((k + 0.5) / COVER_HIST_BINS) * 2 * COVER_HIST_LOG2 - COVER_HIST_LOG2);
    check(Math.abs(total - current.area) < 1e-3 * current.area && median > 0.5 && median < 2, `pokrycie: Σ ${total.toFixed(4)} = pole folii ${current.area.toFixed(4)}, mediana ${median.toFixed(2)}`);
    renderer.view.foil = "cover";
    const covered = await frame(3);
    check(covered.mean.join() !== wrapped.mean.join(), `folia w kolorach pokrycia: rgb ${wrapped.mean} → ${covered.mean}`);
    // Tekstura celu na folii bez arkusza: kryjąca, więc kadr różni się od półprzezroczystej folii.
    renderer.view.foil = "model";
    const textured = await frame(3);
    check(textured.mean.join() !== wrapped.mean.join() && textured.mean.join() !== covered.mean.join(), `folia w teksturze celu: rgb ${wrapped.mean} → ${textured.mean}`);
    renderer.view.foil = "glass";
  }
  {
    // Aktywna folia: pick trafia jej wierzchołki, a zaznaczona ściana świeci na folii.
    renderer.view.active = "foil";
    sw.select([0, 0, 0]);
    const plain = await centerColor(3);
    const foilIds = (await pickAt(3)).ids;
    check(foilIds.every((id) => id >= 1 && id <= current.vertCount), `aktywna folia: pick ściany folii [${foilIds.join(", ")}] (V ${current.vertCount})`);
    sw.select(foilIds);
    const lit = await centerColor(3);
    check(lit[0]! > plain[0]! + 60, `ściana folii podświetlona: rgb ${plain} → ${lit}`);
    renderer.view.foil = "hidden";
    const hidden = await pickAt(3);
    check(hidden.ids.every((id) => id === 0), "ukrytej folii nie da się zaznaczyć");
    sw.select([0, 0, 0]);
    renderer.view.active = "target";
  }
  renderer.view.foil = "hidden";
  // Kapelusz wczytany ponownie bez analizy ma widoczność nieznaną (−1).
  await sw.analyzeTarget();
  renderer.view.target = "visibility";
  const seen = await frame(3);
  renderer.view.target = "appearance";
  // Kolor z palety `heat` (nasycony), a nie szary „brak pomiaru” ani wygląd modelu. Kapelusz to głównie
  // powierzchnie skierowane w górę, które z poziomych rzutów generatora widać tylko ślizgowo.
  const spread = Math.max(...seen.mean) - Math.min(...seen.mean);
  check(spread > 10 && seen.mean.join() !== bare.mean.join(), `kolor z widoczności celu: rgb ${bare.mean} → ${seen.mean}`);
}

{
  // Płaszczyzna odcięcia y < 0: folii pod płaszczyzną nie ma (powietrze po zbudowaniu błotka, wierzchołki zza ściany rzucone na
  // nią). Widok z boku wzdłuż Z: płaszczyzna y = 0 to środkowy wiersz kadru (z dokładnością do przyciągnięcia do ściany voxela,
  // ułamek h), więc kilka wierszy pod nim nie ma już pikseli folii. Podgląd płaszczyzny z ukosa dokłada pomarańczu.
  load("proc/hat.glb");
  renderer.setAppearance({});
  await sw.analyzeTarget();
  renderer.view.target = "hidden";
  renderer.view.foil = "solid";
  camera.lookAlong(2, 1);
  const MARGIN = 4;
  const below = async () => {
    renderer.render(color, camera, drawn);
    const px = await readPixels();
    let under = 0;
    let all = 0;
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (px[4 * i] === px[0] && px[4 * i + 1] === px[1] && px[4 * i + 2] === px[2]) continue;
      all++;
      if (Math.floor(i / SIZE) > SIZE / 2 + MARGIN) under++;
    }
    return { under, all };
  };
  await sw.buildFoil(96);
  const whole = await below();
  sw.setCut({ axis: 1, sign: -1, at: 0 });
  await sw.buildFoil(96);
  const cut = await below();
  check(whole.under > 0 && cut.under === 0 && cut.all > 0, `odcięcie y < 0: pikseli folii pod płaszczyzną ${whole.under} → ${cut.under} (cała folia ${whole.all} → ${cut.all})`);
  camera.reset();
  const plain = await frame(3);
  renderer.setCutPreview(sw.cutPlane(96));
  const preview = await frame(3);
  renderer.setCutPreview(null);
  sw.setCut(null);
  check(
    preview.coverage > plain.coverage && preview.mean[0]! - preview.mean[2]! > plain.mean[0]! - plain.mean[2]! + 10,
    `podgląd płaszczyzny: ${(100 * plain.coverage).toFixed(1)}% → ${(100 * preview.coverage).toFixed(1)}% kadru, rgb ${plain.mean} → ${preview.mean}`,
  );
  renderer.view.target = "appearance";
  renderer.view.foil = "hidden";
}

sw.device.destroy();
if (failures.length > 0) process.exit(1);
