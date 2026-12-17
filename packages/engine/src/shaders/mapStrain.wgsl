  // Miękki więz długości względem krawędzi sprzed owijania.
  let i = gid.y * nwg.x * 64u + gid.x;
  if (i >= atomicLoad(&counts.vertCount) || verts[i].invMass <= 0.0) { return; }
  let g = pullDir[i];
  if (g.w >= 0.0) { return; }
  let x = verts[i].pos;
  if (cutGap(x) <= wrapVerts[i].dist) { return; }
  let adj = adjacency[i];
  var force = vec3f(0.0);
  for (var j = adj.start; j < adj.start + adj.count; j++) {
    let e = edges[vertEdges[j]];
    let delta = verts[select(e.a, e.b, e.a == i)].pos - x;
    let d = length(delta);
    if (d < 1e-10 || e.rest <= 0.0) { continue; }
    let error = d - clamp(d, 0.75 * e.rest, 1.10 * e.rest);
    force += delta * (error / d);
  }
  // Składowa styczna rozsuwa ściśnięte rzędy i wyrównuje odstępy. Normalna
  // może tylko wyhamować dociąganie. Długość kroku mieści się w zapasie
  // do offsetu także po dodaniu ruchu stycznego.
  let correction = 1.5 * force / f32(max(1u, adj.count));
  let normal = dot(correction, g.xyz);
  let tangent = correction - normal * g.xyz;
  let step = g.xyz * min(0.0, max(g.w, -0.07 * params.h) + max(normal, 0.0)) + tangent;
  let size = length(step);
  pullDir[i] = vec4f(step / max(size, 1e-20), min(size, -g.w));
