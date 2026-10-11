// Kształty testowe z wynikiem analitycznym, bez GPU: używają ich testy i generator modeli dla GUI.

export type Vec3 = [number, number, number];
export interface Mesh {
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

export function icosphere(radius: number, levels: number): Mesh {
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

export function cube(side: number, n: number): Mesh {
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

export function polyhedronOffset(mesh: Mesh, s: number) {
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

/** Rura wzdłuż osi Z: ścianka zewnętrzna, otwór na wylot i dwa pierścienie denek. */
export function tube(outer: number, inner: number, length: number, segments = 96, rings = 48): Mesh {
  const verts: Vec3[] = [];
  const tris: [number, number, number][] = [];
  const wall = (radius: number) => {
    const base = verts.length;
    for (let j = 0; j <= rings; j++) {
      const z = -length / 2 + (length * j) / rings;
      for (let i = 0; i < segments; i++) {
        const t = (2 * Math.PI * i) / segments;
        verts.push([radius * Math.cos(t), radius * Math.sin(t), z]);
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < segments; i++) {
        const a = base + j * segments + i;
        const b = base + j * segments + ((i + 1) % segments);
        tris.push([a, b, b + segments], [a, b + segments, a + segments]);
      }
    }
    return base;
  };
  const o = wall(outer);
  const n = wall(inner);
  for (const j of [0, rings]) {
    for (let i = 0; i < segments; i++) {
      const k = (i + 1) % segments;
      const [oa, ob, na, nb] = [o + j * segments + i, o + j * segments + k, n + j * segments + i, n + j * segments + k];
      tris.push([oa, ob, nb], [oa, nb, na]);
    }
  }
  return { verts, tris };
}

/** Dwie sfery z przerwą `gap` między powierzchniami, środki na prostej `dir`. */
export function twoSpheres(radius: number, gap: number, dir: Vec3): Mesh {
  const one = icosphere(radius, 5);
  const d = norm(dir);
  const c = radius + gap / 2;
  const n = one.verts.length;
  return {
    verts: [-c, c].flatMap((t) => one.verts.map((v): Vec3 => [v[0] + t * d[0], v[1] + t * d[1], v[2] + t * d[2]])),
    tris: [...one.tris, ...one.tris.map(([a, b, c]): [number, number, number] => [a + n, b + n, c + n])],
  };
}

/** Suma kul o promieniu radius + s: dwie osobne albo minus soczewka i dwie czaszy. */
export function twoSpheresOffset(radius: number, gap: number, s: number) {
  const rho = radius + s;
  const d = 2 * radius + gap;
  const area = 8 * Math.PI * rho * rho;
  const volume = (8 / 3) * Math.PI * rho ** 3;
  if (d >= 2 * rho) return { area, volume };
  const cap = rho - d / 2;
  return {
    area: area - 4 * Math.PI * rho * cap,
    volume: volume - (Math.PI * (4 * rho + d) * (2 * rho - d) ** 2) / 12,
  };
}

/**
 * Sześcian o boku `side` z górną ścianą (z = side / 2) pofalowaną: z += amplitude · sin(2π·waves·x/side) ·
 * sin(2π·waves·y/side). Na brzegu ściany fala ma zero, więc ściana styka się z bokami bez szczeliny. Górna
 * ściana ma siatkę `nTop`, reszta `n`.
 */
export function bumpyBox(side: number, n: number, nTop: number, waves: number, amplitude: number): Mesh {
  const box = cube(side, n);
  const faceVerts = (n + 1) ** 2;
  const verts = box.verts.slice(0, 5 * faceVerts);
  const tris = box.tris.slice(0, 10 * n * n);
  const base = verts.length;
  const h = side / 2;
  for (let j = 0; j <= nTop; j++) {
    for (let i = 0; i <= nTop; i++) {
      const x = -h + (side * i) / nTop;
      const y = -h + (side * j) / nTop;
      const z = h + amplitude * Math.sin((2 * Math.PI * waves * x) / side) * Math.sin((2 * Math.PI * waves * y) / side);
      verts.push([x, y, z]);
    }
  }
  for (let j = 0; j < nTop; j++) {
    for (let i = 0; i < nTop; i++) {
      const a = base + j * (nTop + 1) + i;
      tris.push([a, a + 1, a + nTop + 2], [a, a + nTop + 2, a + nTop + 1]);
    }
  }
  return { verts, tris };
}
