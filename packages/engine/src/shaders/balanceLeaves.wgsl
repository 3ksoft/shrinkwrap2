  // Wyrównanie 2:1: liść poziomu l = adaptPass.level, który sąsiaduje (przez ścianę, krawędź albo
  // narożnik) z liściem drobniejszym niż l − 1, rozpada się na dzieci (bit l w komórce o najmniejszym rogu
  // znika). Trójkąty powstają wokół krawędzi czterech komórek, więc liczą się też sąsiedzi po skosie: liść
  // stykający się z dużo drobniejszymi tylko krawędzią dawał wachlarze igieł. Rozbicie może naruszyć
  // warunek u sąsiadów, więc przebiegi powtarzają się od najgrubszego poziomu (`BALANCE_ROUNDS`); tylko
  // zdejmują bity.
  let level = adaptPass.level;
  let size = 1u << level;
  let base = gid * size;
  if (any(base >= vec3<u32>(params.res - 1u))) { return; }
  let rep = cellIndex(base);
  if ((cellLevel[rep] & (1u << level)) == 0u || leafLevel(base) != level) { return; }
  let lo = vec3<i32>(base);
  let hi = lo + vec3<i32>(i32(size));
  let cells = i32(params.res) - 1;
  for (var n = 0u; n < 27u; n++) {
    let dir = vec3<i32>(i32(n % 3u), i32((n / 3u) % 3u), i32(n / 9u)) - vec3<i32>(1);
    if (all(dir == vec3<i32>(0))) { continue; }
    // Komórki sąsiada w tym kierunku: warstwa przed kostką (−1), za nią (+1) albo cała jej szerokość (0),
    // przycięte do kratki (kostka przy górnym brzegu wystaje za nią).
    let after = dir > vec3<i32>(0);
    let before = dir < vec3<i32>(0);
    let start = max(select(select(lo, hi, after), lo - vec3<i32>(1), before), vec3<i32>(0));
    let stop = min(select(select(hi, hi + vec3<i32>(1), after), lo, before), vec3<i32>(cells));
    for (var z = start.z; z < stop.z; z++) {
      for (var y = start.y; y < stop.y; y++) {
        for (var x = start.x; x < stop.x; x++) {
          if (leafLevel(vec3<u32>(vec3<i32>(x, y, z))) + 1u < level) {
            cellLevel[rep] &= ~(1u << level);
            return;
          }
        }
      }
    }
  }
