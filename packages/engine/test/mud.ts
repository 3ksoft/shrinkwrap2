import { create, globals } from "webgpu";
import { defineShrinkwrapFromArtifact } from "../src/artifact";
import { CELL_GROUP, LINE_GROUP, UNIFORM_STRIDE } from "../src/layout";

Object.assign(globalThis, globals);

type Vec3 = [number, number, number];
interface Mesh {
  verts: Vec3[];
  tris: [number, number, number][];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.sqrt(dot(a, a));
const norm = (a: Vec3): Vec3 => {
  const l = len(a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

function icosphere(radius: number, levels: number): Mesh {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: Vec3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => norm(v as Vec3));
  let tris: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let l = 0; l < levels; l++) {
    const mid = new Map<string, number>();
    const at = (a: number, b: number) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let i = mid.get(key);
      if (i === undefined) {
        const va = verts[a]!;
        const vb = verts[b]!;
        i = verts.length;
        verts.push(norm([(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2]));
        mid.set(key, i);
      }
      return i;
    };
    tris = tris.flatMap(([a, b, c]) => {
      const ab = at(a, b);
      const bc = at(b, c);
      const ca = at(c, a);
      return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] as [number, number, number][];
    });
  }
  verts = verts.map((v) => [v[0] * radius, v[1] * radius, v[2] * radius]);
  return { verts, tris };
}

function cube(side: number, n: number): Mesh {
  const verts: Vec3[] = [];
  const tris: [number, number, number][] = [];
  const h = side / 2;
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [-1, 1]) {
      const base = verts.length;
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          const u = -h + (side * i) / n;
          const v = -h + (side * j) / n;
          const p: Vec3 = [0, 0, 0];
          p[axis] = sign * h;
          p[(axis + 1) % 3] = u;
          p[(axis + 2) % 3] = v;
          verts.push(p);
        }
      }
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const a = base + j * (n + 1) + i;
          // (u, v) × axis is right-handed, so flip the -axis face to keep normals outward.
          if (sign > 0) tris.push([a, a + 1, a + n + 2], [a, a + n + 2, a + n + 1]);
          else tris.push([a, a + n + 2, a + 1], [a, a + n + 1, a + n + 2]);
        }
      }
    }
  }
  return { verts, tris };
}

function polyhedronOffset(mesh: Mesh, s: number) {
  let area = 0;
  let volume = 0;
  const normals: Vec3[] = [];
  const edgeFaces = new Map<string, { len: number; faces: number[] }>();
  mesh.tris.forEach(([a, b, c], f) => {
    const pa = mesh.verts[a]!;
    const pb = mesh.verts[b]!;
    const pc = mesh.verts[c]!;
    const n = cross(sub(pb, pa), sub(pc, pa));
    area += len(n) / 2;
    volume += dot(pa, cross(pb, pc)) / 6;
    normals.push(norm(n));
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      // Keyed by position: cube faces don't share seam vertices.
      const ku = mesh.verts[u]!.map((x) => x.toFixed(6)).join();
      const kv = mesh.verts[v]!.map((x) => x.toFixed(6)).join();
      const key = ku < kv ? `${ku}|${kv}` : `${kv}|${ku}`;
      const entry = edgeFaces.get(key) ?? { len: len(sub(mesh.verts[u]!, mesh.verts[v]!)), faces: [] };
      entry.faces.push(f);
      edgeFaces.set(key, entry);
    }
  });
  let mean = 0;
  for (const { len: l, faces } of edgeFaces.values()) {
    const c = Math.max(-1, Math.min(1, dot(normals[faces[0]!]!, normals[faces[1]!]!)));
    mean += l * Math.acos(c);
  }
  return {
    area: area + s * mean + 4 * Math.PI * s * s,
    volume: Math.abs(volume) + s * area + (s * s * mean) / 2 + (4 / 3) * Math.PI * s ** 3,
  };
}

// Keep the Dawn instance reachable: if it is collected while the device lives,
// the native side aborts with `std::system_error: Invalid argument`.
const gpu = create([]);
Object.defineProperty(globalThis, "navigator", { value: { gpu }, configurable: true });
const adapter = await gpu.requestAdapter();
if (!adapter) throw new Error("no WebGPU adapter");
const device = await adapter.requestDevice({
  requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize },
});
const sw = defineShrinkwrapFromArtifact();
const report = await sw.engine.compile({ device });
if (report.status !== "ok") {
  for (const p of report.programs) if (p.status === "failed") console.error(p.label, p.errors);
  throw new Error(`compile ${report.status}`);
}
const r = sw.resources;
const p = sw.programs;

const sweeps = new Uint32Array((3 * UNIFORM_STRIDE) / 4);
for (let axis = 0; axis < 3; axis++) sweeps[(axis * UNIFORM_STRIDE) / 4] = axis;
device.queue.writeBuffer(r.sweep.gpu, 0, sweeps);

async function measure(mesh: Mesh, res: number, skin: number) {
  const vstride = r.targetVerts.compiledInfo.physicalStride / 4;
  const tstride = r.targetTris.compiledInfo.physicalStride / 4;
  const vdata = new Float32Array(mesh.verts.length * vstride);
  mesh.verts.forEach((v, i) => vdata.set(v, i * vstride));
  const tdata = new Uint32Array(mesh.tris.length * tstride);
  mesh.tris.forEach((t, i) => tdata.set(t, i * tstride));
  device.queue.writeBuffer(r.targetVerts.gpu, 0, vdata);
  device.queue.writeBuffer(r.targetTris.gpu, 0, tdata);

  let lo = Infinity;
  let hi = -Infinity;
  for (const v of mesh.verts) for (const c of v) { lo = Math.min(lo, c); hi = Math.max(hi, c); }
  const extent = hi - lo + 2 * skin;
  const h = extent / (res - 8);
  const origin = lo - skin - 4 * h;
  r.grid.write({
    origin: [origin, origin, origin],
    h,
    res,
    triCount: mesh.tris.length,
    skin,
    ramp: 2 * h,
  });

  const cells = Math.ceil(res / CELL_GROUP);
  const lines = Math.ceil(res / LINE_GROUP);
  sw.engine.computePass((pass) => {
    pass.run(p.clearGrid, { workgroups: [cells, cells, cells] });
    pass.run(p.splatDistance, { items: mesh.tris.length });
    pass.run(p.seedAir, { workgroups: [cells, cells, cells] });
  });
  let rounds = 0;
  let last = 0;
  let total = 0;
  for (; rounds < 32; rounds++) {
    sw.engine.computePass((pass) => {
      for (let axis = 0; axis < 3; axis++) {
        pass.run(p.floodAxis, { workgroups: [lines, lines, 1] }, { dynamicOffsets: { sweep: axis * UNIFORM_STRIDE } });
      }
    });
    const s = (await r.mudStats.readback({ dropIfBusy: false })) as { floodChanges: number };
    last = s.floodChanges - total;
    total = s.floodChanges;
    if (last === 0) break;
  }
  sw.engine.computePass((pass) => {
    pass.run(p.measureMud, { workgroups: [cells, cells, cells] });
    pass.run(p.finalizeMud, { workgroups: [1, 1, 1] });
  });
  const s = (await r.mudStats.readback({ dropIfBusy: false })) as { area: number; volume: number };
  return { ...s, rounds: rounds + 1, h };
}

const cases: [string, Mesh][] = [
  ["sphere r0.5", icosphere(0.5, 5)],
  ["cube a1", cube(1, 48)],
];
console.log("model         res  skin/h   area    expect   err%    volume  expect   err%  rounds");
for (const [name, mesh] of cases) {
  for (const res of [64, 128, 192]) {
    for (const skin of [0.02, 0.05]) {
      const m = await measure(mesh, res, skin);
      const e = polyhedronOffset(mesh, skin);
      const ea = (100 * (m.area - e.area)) / e.area;
      const ev = (100 * (m.volume - e.volume)) / e.volume;
      console.log(
        `${name.padEnd(12)} ${String(res).padStart(4)} ${(skin / m.h).toFixed(2).padStart(6)} ` +
          `${m.area.toFixed(4).padStart(8)} ${e.area.toFixed(4).padStart(8)} ${ea.toFixed(2).padStart(6)} ` +
          `${m.volume.toFixed(4).padStart(8)} ${e.volume.toFixed(4).padStart(8)} ${ev.toFixed(2).padStart(6)} ${String(m.rounds).padStart(5)}`,
      );
    }
  }
}
device.destroy();
