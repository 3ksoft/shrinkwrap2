  // Koszt QEM kolapsu krawędzi (a, b): kwadryki obu końców wyśrodkowane w środku krawędzi i zsumowane, punkt
  // najmniejszego kosztu z A y = −b. Przy osobliwym A (płasko, wzdłuż krawędzi ostrej) albo gdy punkt ucieka
  // dalej niż długość krawędzi: najtańszy ze środka i końców (środek przy remisie). Kandydat, gdy koszt (suma
  // kwadratów odległości od pierwotnych płaszczyzn) nie przekracza kwadratu tolerancji z widoczności celu w
  // nowym punkcie; `edgeTarget` = (punkt, koszt / tolerancja²), −1 bez kandydata.
  let k = gid.y * nwg.x * 64u + gid.x;
  if (k >= arrayLength(&edgeTarget)) { return; }
  edgeTarget[k] = vec4f(0.0, 0.0, 0.0, -1.0);
  if (k >= atomicLoad(&counts.edgeCount) || atomicLoad(&edgeTriCount[k]) != 2u) { return; }
  let e = edges[k];
  let pa = verts[e.a].pos;
  let pb = verts[e.b].pos;
  let mid = 0.5 * (pa + pb);
  let q = shiftQuadric(loadQuadric(e.a), mid - pa) + shiftQuadric(loadQuadric(e.b), mid - pb);
  let a = mat3x3f(q[0].xyz, q[1].xyz, q[2].xyz);
  let det = determinant(a);
  let scale = (a[0].x + a[1].y + a[2].z) / 3.0;
  var y = vec3f(0.0);
  var cost = quadricCost(q, y);
  var solved = false;
  if (abs(det) > 1e-3 * scale * scale * scale) {
    let inv = transpose(mat3x3f(cross(a[1], a[2]), cross(a[2], a[0]), cross(a[0], a[1]))) * (1.0 / det);
    let best = -(inv * q[3].xyz);
    if (length(best) <= distance(pa, pb)) {
      y = best;
      cost = quadricCost(q, y);
      solved = true;
    }
  }
  if (!solved) {
    let ends = array<vec3f, 2>(pa - mid, pb - mid);
    for (var s = 0u; s < 2u; s++) {
      let c = quadricCost(q, ends[s]);
      if (c < cost) {
        cost = c;
        y = ends[s];
      }
    }
  }
  let m = mid + y;
  let cell = vec3<i32>(round((m - params.origin) / params.h - 0.5));
  var v = -1.0;
  if (inGrid(cell)) {
    let t = atomicLoad(&nearTri[cellIndex(vec3<u32>(cell))]);
    if (t != NO_IDX) { v = targetVisibility[t]; }
  }
  let tolerance = faceTolerance(v, m.y) * params.h;
  let limit = tolerance * tolerance;
  if (max(cost, 0.0) > limit) { return; }
  edgeTarget[k] = vec4f(m, max(cost, 0.0) / limit);
