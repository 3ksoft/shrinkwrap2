  // Po naprawie błotka przy rzeźbieniu liniami: komórka powietrza, której naprawa podniosła skin (s = d, ściana), wraca do
  // błotka. Linie nie liczą się od nowa (naprawa dotyka pojedynczych komórek), więc linia przez nową ścianę zostaje
  // powietrzem po obu jej stronach.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  if (air[i] != 0u && bitcast<f32>(atomicLoad(&dist[i])) <= skin[i]) { air[i] = 0u; }
