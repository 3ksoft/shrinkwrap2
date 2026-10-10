// meshStats na kształtach o znanej topologii i mierze.
import { meshStats } from "../src/meshStats";

type Mesh = { positions: number[]; indices: number[] };

function stats(...meshes: Mesh[]) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const m of meshes) {
    const base = positions.length / 3;
    positions.push(...m.positions);
    indices.push(...m.indices.map((i) => i + base));
  }
  return meshStats(new Float32Array(positions), new Uint32Array(indices));
}

/** Sześcian o boku a: każda ściana ma własne wierzchołki (jak szwy UV), normalne na zewnątrz. */
function cube(a: number, n: number, offset = 0): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const h = a / 2;
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [-1, 1]) {
      const base = positions.length / 3;
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          const p = [0, 0, 0];
          p[axis] = sign * h + offset;
          p[(axis + 1) % 3] = -h + (a * i) / n + offset;
          p[(axis + 2) % 3] = -h + (a * j) / n + offset;
          positions.push(...p);
        }
      }
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const q = base + j * (n + 1) + i;
          if (sign > 0) indices.push(q, q + 1, q + n + 2, q, q + n + 2, q + n + 1);
          else indices.push(q, q + n + 2, q + 1, q, q + n + 1, q + n + 2);
        }
      }
    }
  }
  return { positions, indices };
}

/** Torus R, r na siatce u × v, normalne na zewnątrz. */
function torus(R: number, r: number, nu: number, nv: number): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const u = (2 * Math.PI * i) / nu;
      const v = (2 * Math.PI * j) / nv;
      positions.push((R + r * Math.cos(v)) * Math.cos(u), r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u));
    }
  }
  const at = (i: number, j: number) => ((i + nu) % nu) * nv + ((j + nv) % nv);
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      indices.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1));
    }
  }
  return { positions, indices };
}

/** Płaski kwadrat n × n: otwarty, 4n krawędzi brzegowych. */
function plane(n: number): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) positions.push(i / n, 0, j / n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const q = j * (n + 1) + i;
      indices.push(q, q + n + 1, q + 1, q + 1, q + n + 1, q + n + 2);
    }
  }
  return { positions, indices };
}

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};
const near = (x: number, y: number, tol = 1e-4) => Math.abs(x - y) <= tol * Math.max(1, Math.abs(y));

{
  const s = stats(cube(1, 4));
  const c = s.components[0]!;
  check(s.weldedVerts === 6 * 4 * 4 + 2 && s.components.length === 1,
    `sześcian po spawaniu: 1 składowa, ${s.rawVerts} → ${s.weldedVerts} wierzchołków = 6n² + 2`);
  check(c.closed && c.genus === 0 && c.misorientedEdges === 0, `sześcian: zamknięty, genus ${c.genus}`);
  check(near(c.area, 6) && near(c.volume, 1), `sześcian: pole ${c.area.toFixed(5)} = 6, objętość ${c.volume.toFixed(5)} = 1`);
}
{
  const s = stats(torus(1, 0.3, 48, 24));
  const c = s.components[0]!;
  check(s.components.length === 1 && c.closed && c.genus === 1, `torus: zamknięty, genus ${c.genus}, χ = ${c.euler}`);
}
{
  const s = stats(plane(5));
  const c = s.components[0]!;
  check(!c.closed && c.boundaryEdges === 20 && c.genus === null, `kwadrat 5×5: otwarty, ${c.boundaryEdges} krawędzi brzegowych = 20`);
}
{
  const s = stats(cube(1, 3), cube(0.5, 2, 3), plane(2));
  const closed = s.components.filter((c) => c.closed).length;
  check(s.components.length === 3 && closed === 2, `dwa sześciany i kwadrat: ${s.components.length} składowe, ${closed} zamknięte`);
  check(near(s.components[1]!.volume, 0.125), `mniejszy sześcian: objętość ${s.components[1]!.volume.toFixed(5)} = 0.125`);
}
{
  const m = cube(1, 2);
  const flipped = { positions: m.positions, indices: [m.indices[1]!, m.indices[0]!, ...m.indices.slice(2)] };
  const s = stats(flipped);
  const c = s.components[0]!;
  check(c.closed && c.misorientedEdges === 3 && c.genus === null, `sześcian z odwróconym trójkątem: ${c.misorientedEdges} krawędzie niespójne = 3`);
}
{
  const m = cube(1, 2);
  const extra = { positions: m.positions, indices: [...m.indices, m.indices[0]!, m.indices[1]!, m.indices[2]!, 0, 0, 1] };
  const s = stats(extra);
  check(s.duplicateTris === 1 && s.degenerateTris === 1 && s.components[0]!.closed, `duplikat i zdegenerowany: ${s.duplicateTris}, ${s.degenerateTris}`);
}

if (failures.length > 0) process.exit(1);
