  // Odrost powietrza z rdzenia, warstwa po warstwie zasięgu (carvePass.view = 8 · warstwa + podkratka): komórka dawnego
  // powietrza z zasięgiem do warstwy, przylegająca ścianą do powietrza, wraca do niego, gdy w otoczeniu 18 dotyka jednego
  // kawałka powietrza (`airPieces`), czyli nie zamyka pętli powietrza i nie dokłada uchwytu folii, i gdy żadna kostka
  // 2×2×2 wokół niej nie staje się krytyczna. Rozdzielenie błotka albo przecięcie jego uchwytu jest dozwolone. Wątek
  // obsługuje komórki jednej z ośmiu podkratek parzystości 2×2×2: ich otoczenia 3×3×3 się nie zawierają, więc wynik
  // jest taki jak przy dodawaniu po kolei. Co zostaje poza zasięgiem albo zablokowane, jest błotkiem: tunel węższy niż
  // ok. 2K komórek zatyka się, a szczelina tak wąska wypełnia dalej niż K od szerokiego powietrza.
  let sub = carvePass.view % 8u;
  let layer = carvePass.view / 8u;
  let c = 2u * gid + vec3<u32>(sub & 1u, (sub >> 1u) & 1u, (sub >> 2u) & 1u);
  if (any(c >= vec3<u32>(params.res))) { return; }
  let i = cellIndex(c);
  if (air[i] != 0u || airDepth[i] > layer) { return; }
  let open = nbOpen(c);
  if ((open & NB_FACES) == 0u || airPieces(open) != 1u) { return; }
  if (nbCritical(open | NB_CENTER)) { return; }
  air[i] = 1u;
