  // Zasięg odrostu: odległość od rdzenia w krokach kratki przez dawne powietrze (głębokość > 0), najwyżej K + 1. Rdzeń
  // 0, dawne powietrze poza rdzeniem K + 1, błotko NO_IDX (odrost tam nie wchodzi); potem K rund `spreadReach`. Powietrze
  // poza kratką też jest rdzeniem, więc dawne powietrze na jej brzegu ma zasięg 1: kratka ma przy modelu tylko kilka
  // komórek zapasu, a bez tego odrost nie obszedłby modelu przy K większym niż zapas. Obszar za płaszczyzną z pokrywką
  // zostaje powietrzem, ale zasięgu nie daje (NO_IDX), więc odrost nie wchodzi od strony odciętej.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(gid);
  let last = params.res - 1u;
  let onBorder = any(gid == vec3<u32>(0u)) || any(gid == vec3<u32>(last));
  let wasAir = airDepth[i] != 0u;
  let far = select(params.tunnelRadius + 1u, 1u, onBorder);
  let reach = select(select(NO_IDX, far, wasAir), 0u, air[i] != 0u);
  airDepth[i] = select(reach, NO_IDX, lidCell(gid));
