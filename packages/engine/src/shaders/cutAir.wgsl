  // Płaszczyzna odcięcia po zbudowaniu powietrza (flood, linie na wylot, kopanie, wygładzanie): komórki za nią stają się
  // powietrzem. Flood i linie liczą się na całym modelu, więc strona zachowana jest taka jak folia całego modelu, a folia
  // zamyka się na przekroju błotka na ścianie voxela. Z pokrywką (`cutLid`) flood omija komórki za płaszczyzną (`lidCell`),
  // więc wnęki otwarte tylko w stronę cięcia zostają błotkiem. Idzie po każdej odbudowie powietrza, bo naprawa błotka je
  // czyta.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  if (cutCell(gid)) { air[cellIndex(gid)] = 1u; }
