  // Suma pola celu na trójkącie folii → pokrycie (stosunek do pola trójkąta, bity f32 w miejscu sumy) i
  // histogram log₂ pokrycia ważony polem folii. ≈ 1: folia leży nad celem jak on sam; ≫ 1: pod trójkątem
  // jest więcej celu niż on (wypustka, zmarszczki, za rzadka folia); ≈ 0: trójkąt rozpięty nad pustką albo
  // nad celem niewidocznym.
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let area = 0.5 * length(cross(b - a, c - a));
  let covered = f32(atomicLoad(&foilCover[gid.x])) / COVER_AREA_SCALE;
  let ratio = select(0.0, covered / area, area > 0.0);
  atomicStore(&foilCover[gid.x], bitcast<u32>(ratio));
  var bin = 0u;
  if (ratio > 0.0) {
    let x = (log2(ratio) + COVER_HIST_LOG2) / (2.0 * COVER_HIST_LOG2);
    bin = u32(clamp(x * f32(COVER_HIST_BINS), 0.0, f32(COVER_HIST_BINS - 1u)));
  }
  const AREA_SCALE: f32 = 16777216.0;
  atomicAdd(&coverHistogram[bin], u32(round(area * AREA_SCALE)));
