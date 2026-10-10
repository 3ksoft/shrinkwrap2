  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  let near = nearCell[i];
  if (near == NO_IDX) { return; }
  let t = atomicLoad(&nearTri[near]);
  if (t == NO_IDX) { return; }
  // Kandydat: najbliższy trójkąt celu jest zakryty (brak pomiaru, v < 0, liczy się jak widoczny).
  let tv = targetVisibility[t];
  if (tv < 0.0 || tv >= params.visibilityThreshold) { return; }
  // Decyduje otoczenie samego punktu: ułamek kierunków z całej sfery, w których promień wychodzi z kratki.
  // Pojedyncza płaska przeszkoda zasłania najwyżej połowę sfery (także nawis nad punktem, bo dolna
  // półsfera zostaje otwarta), więc punkt widzący mniej jest otoczony z więcej niż jednej strony, czyli
  // we wnęce. Wnętrze lufy widzi tylko wyloty, a punkt przed wylotem (najbliższa wciąż krawędź otworu)
  // widzi połowę i więcej, więc korek siada na wylocie, zamiast wylać się z otworu czopem.
  const ENCLOSED: f32 = 0.5;
  let start = cellCenter(gid);
  var visible = 0u;
  for (var k = 0u; k < VIS_RAYS; k++) {
    if (rayEscapesFrom(start, sphereDirection(k))) { visible++; }
  }
  if (f32(visible) / f32(VIS_RAYS) >= ENCLOSED) { return; }
  // Ściana floodu: s ≥ d, więc komórka jest błotkiem. Poza pasem splatu d = ∞, więc i s = ∞.
  let d = bitcast<f32>(atomicLoad(&dist[i]));
  skin[i] = max(skin[i], d);
