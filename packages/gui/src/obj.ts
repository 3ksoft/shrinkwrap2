// Eksport folii do Wavefront OBJ: pozycje, normalne wierzchołków (suma normalnych trójkątów, czyli ważona
// polem) i trójkąty z indeksami od 1. Jedyny odczyt geometrii z GPU, na żądanie.

export interface FoilMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

/** Normalne wierzchołków: suma nieznormalizowanych normalnych trójkątów (waga = pole), potem długość 1. */
export function vertexNormals({ positions, indices }: FoilMesh): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    const u = [0, 1, 2].map((k) => positions[b * 3 + k]! - positions[a * 3 + k]!);
    const w = [0, 1, 2].map((k) => positions[c * 3 + k]! - positions[a * 3 + k]!);
    const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) normals[v * 3 + k]! += n[k]!;
  }
  for (let v = 0; v < normals.length; v += 3) {
    const length = Math.hypot(normals[v]!, normals[v + 1]!, normals[v + 2]!) || 1;
    for (let k = 0; k < 3; k++) normals[v + k]! /= length;
  }
  return normals;
}

export function foilToObj(mesh: FoilMesh, name: string): string {
  const normals = vertexNormals(mesh);
  const lines = [`# shrinkwrap foil: ${mesh.positions.length / 3} vertices, ${mesh.indices.length / 3} triangles`, `o ${name}`];
  const f = (x: number) => (Number.isFinite(x) ? x.toPrecision(7) : "0");
  for (let v = 0; v < mesh.positions.length; v += 3) lines.push(`v ${f(mesh.positions[v]!)} ${f(mesh.positions[v + 1]!)} ${f(mesh.positions[v + 2]!)}`);
  for (let v = 0; v < normals.length; v += 3) lines.push(`vn ${f(normals[v]!)} ${f(normals[v + 1]!)} ${f(normals[v + 2]!)}`);
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [mesh.indices[t]! + 1, mesh.indices[t + 1]! + 1, mesh.indices[t + 2]! + 1];
    lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  return lines.join("\n") + "\n";
}
