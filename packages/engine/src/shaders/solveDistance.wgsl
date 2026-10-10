  let k = gid.x;
  if (k >= atomicLoad(&counts.edgeCount)) { return; }
  var e = edges[k];
  let pa = verts[e.a];
  let pb = verts[e.b];
  e.corr = vec3f(0.0);
  let wSum = pa.invMass + pb.invMass;
  let d = pa.pos - pb.pos;
  let dist = length(d);
  if (wSum > 0.0 && dist > 1e-9) {
    let alpha = params.stretchCompliance / (params.dt * params.dt);
    let dLambda = (-(dist - e.rest) - alpha * e.lambda) / (wSum + alpha);
    e.lambda += dLambda;
    e.corr = d * (dLambda / dist);
  }
  edges[k] = e;
