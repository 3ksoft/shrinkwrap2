  // Maska komórek na przebieg rzeźbienia: 2 = wolna razem z sąsiadami (`wide`, korytarz linii), 1 = tylko wolna (d > s,
  // linie na wylot przez wąskie szczeliny), 0 = błotko przy celu. Linie czytają jedną komórkę na krok zamiast siedmiu
  // odległości i skinów.
  if (any(gid >= vec3<u32>(params.res))) { return; }
  let c = vec3<i32>(gid);
  wideMask[cellIndex(gid)] = select(select(0u, 1u, free(c)), 2u, wide(c));
