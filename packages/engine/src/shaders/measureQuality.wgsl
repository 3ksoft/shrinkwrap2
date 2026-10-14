  // Jakość trójkątów folii: igły (q < NEEDLE_QUALITY, flaga 2 w `foilCheck`) i najgorsza jakość. Trójkąt
  // odwrócony (flaga 4): normalna przeciwna do kierunku z błotka do powietrza, sumowanego w wierzchołkach (leżą na
  // offsecie; środek trójkąta przy ostrej krawędzi celu wpada w cel, gdzie gradient odległości bez znaku jest odwrotny).
  // Kierunek dają dwa źródła, każde zawodzi gdzie indziej: gradient pola d − s (nie wskazuje strony na ścianach
  // wyrzeźbionych z rzutów, daleko od celu) i obsadzenie błotka (`mudOutward`; przy krawędziach dociągniętej folii
  // widzi powietrze z boku, w głębi błotka go nie ma). Odwrócony musi być względem obu tam, gdzie są określone.
  // Krótka krawędź (< SHORT_EDGE · h) liczy trójkąty do kolapsu. Wierzchołek odbitej połowy folii (lustro, za ścianą odcięcia)
  // czyta oba kierunki w swoim odbiciu (`keepSide`).
  if (gid.x >= atomicLoad(&counts.triCount)) { return; }
  let t = tris[gid.x];
  let a = verts[t.a].pos;
  let b = verts[t.b].pos;
  let c = verts[t.c].pos;
  let q = triangleQuality(a, b, c);
  let needle = q < NEEDLE_QUALITY;
  let field = keepSideDir(fieldDirection(keepSide(a)), a) + keepSideDir(fieldDirection(keepSide(b)), b) + keepSideDir(fieldDirection(keepSide(c)), c);
  let mud = keepSideDir(mudOutward(keepSide(a)), a) + keepSideDir(mudOutward(keepSide(b)), b) + keepSideDir(mudOutward(keepSide(c)), c);
  let n = cross(b - a, c - a);
  let hasField = dot(field, field) > 1e-12;
  let hasMud = dot(mud, mud) > 1e-12;
  let flipped = (hasField || hasMud) && (!hasField || dot(n, field) < 0.0) && (!hasMud || dot(n, mud) < 0.0);
  atomicStore(&foilCheck[gid.x], select(0u, 2u, needle) | select(0u, 4u, flipped));
  if (needle) { atomicAdd(&checkStats.needles, 1u); }
  if (flipped) { atomicAdd(&checkStats.flipped, 1u); }
  atomicMin(&checkStats.minQuality, bitcast<u32>(q));
  if (min(min(distance(a, b), distance(b, c)), distance(c, a)) < SHORT_EDGE * params.h) { atomicAdd(&checkStats.shortEdges, 1u); }
