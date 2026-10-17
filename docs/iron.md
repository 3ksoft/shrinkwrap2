# Prasowanie folii (`iron`)

Plan etapu, który prostuje płaskie ściany folii. Do zrobienia w osobnej sesji; zasady z README i CLAUDE.md obowiązują
(shader = plik + `SHADER_NAMES` + wpis w `definition.ts`, `bun run build:artifact`, test na kształcie z wynikiem
analitycznym, pomiar N ≥ 3 i mediana).

## Problem

Typewriter (asset mode, res 64, mud `views`, siatka adaptacyjna, wrap, simplify, tol 64 h): płaskie ściany pudła
wychodzą pomięte, folds 193 / sharp 26 przy `smooth` 16, 266 / 58 bez wygładzania. Chodzi o prosty model z płaskimi
ścianami i ostrymi krawędziami.

Dlaczego obecne etapy tego nie dają:

- `smooth` (`smoothAir`, `commitAir`) działa na powietrzu voxeli przed Surface Nets. Zdejmuje sterczące komórki
  i ślepe dołki, ale płaszczyzny nie dopasuje. Owijanie i tak przestawia potem wierzchołki z masą.
- Owijanie (`wrapContact`, `includes/wrap.wgsl`) ogranicza odległość każdego wierzchołka od jego najbliższego punktu
  celu do [offset, bound]. Wierzchołki obok siebie siadają na drobnych nierównościach celu (klawisze, rowki), stąd
  zmięcie. Sam naciąg płaszczyzny nie wyprostuje, bo płaska membrana nie ma siły normalnej (README, owijanie).
- Upraszczanie QEM liczy kwadryki (`initQuadrics`) z folii po owijaniu, więc zachowuje zmięcie zamiast je zwijać.
- Przy ścieżce wrap nie idą `relaxFoil`, flipy ani `smoothPull` (tylko gałąź `nearest`).
- Wcześniejsze próby wygładzania w README: sama średnia sąsiadów wzmacniała szachownicę; więcej rund `smoothPull` nie
  zmniejszało załamań > 90° i przy 0.1 h wracały przebicia; relaksacja po powierzchni błotka robiła przecięcia.
  Żadna nie zachowywała krawędzi.

## Metoda

Filtrowanie normalnych trójkątów z zachowaniem krawędzi, potem przesunięcie wierzchołków do przefiltrowanych normalnych
(Sun i in. 2007, *Fast and Effective Feature-Preserving Mesh Denoising*). Płaska ściana z szumem dostaje jedną normalną,
a krawędź pudła zostaje ostra, bo sąsiad za nią ma normalną odległą o ok. 90° i prawie nic nie wnosi.

Etap idzie po owijaniu, przed upraszczaniem (`engine.ts`, `buildFoil`: `wrapping()` → `ironing()` → `simplification()`),
tylko przy `iron > 0`:

1. `linkEdges`, `linkTriangles`: sąsiedzi trójkątów przez krawędzie (`triNeighbors`), jak przy upraszczaniu.
2. `IRON_NORMAL_ROUNDS` rund `filterNormals` (Jacobi, bufor normalnych trójkątów i scratch). Nowa normalna to suma
   normalnych sąsiadów ważona polem i wagą exp(−(1 − n·nⱼ)² / σ²), znormalizowana. σ odpowiada mniej więcej 30°:
   sąsiad za ostrzejszą krawędzią się nie liczy.
3. `IRON_VERTEX_ROUNDS` rund `ironVerts` + `commitRelax` (Jacobi przez `iterPos`):
   - x ← x + (1/|F|) Σ n_f (n_f · (c_f − x)) po trójkątach wachlarza (CSR `adjacency`, `vertEdges`); c_f to środek
     trójkąta, n_f jego przefiltrowana normalna.
   - Potem odległość od celu ograniczona do [offset, bound + iron · h] dokładnym najbliższym punktem
     (`nearestOnTarget`, jak w `wrapContact`). Folia nie wchodzi bliżej celu niż offset i odchodzi najwyżej iron · h,
     np. nad klawiszami albo nad wgłębieniem wałka.
4. Upraszczanie liczy kwadryki już z wyprasowanej folii: płaskie ściany mają płaskie kwadryki, więc QEM zwija je
   mocniej i model wychodzi prostszy.

Wierzchołki bez masy (ściany naprawy błotka) też można prasować; ograniczenie odległości trzyma je poza celem.
Do sprawdzenia, czy nie robią płetw (wtedy pominąć je jak w owijaniu).

Sąsiedztwo 3 trójkątów na rundę rośnie wolno. Gdy płaszczyzny na dużych ścianach wyjdą pofalowane, więcej rund
filtrowania albo filtr na 1-pierścieniu wierzchołków (trójkąty dzielące wierzchołek, przez CSR).

## Stałe, GUI, pliki

- `layout.ts`: `IRON_NORMAL_ROUNDS`, `IRON_VERTEX_ROUNDS` z opisem; σ w shaderze.
- Shadery: `filterNormals`, `ironVerts` (+ ewentualnie `commitNormals`), wpisy w `SHADER_NAMES` i `definition.ts`.
  Bufor normalnych trójkątów i scratch (`LIMITS.MAX_TRIS`).
- `Params`: `iron` (w h); `setIron` w `packages/gui/src/engine.ts`.
- GUI (`App.vue`): select `iron` (off / 1 / 2 / 4 / 8 h) przy `simplify`, wartość w kluczu przebudowy folii.
- README: akapit przy owijaniu / upraszczaniu.

## Test i pomiar

`packages/engine/test/iron.ts`:

- Sześcian przy 64: odchylenie wierzchołków ścian od płaszczyzny ściany spada (przy pełnym prasowaniu analitycznie 0),
  kąt dwuścienny na krawędziach zostaje ok. 90°, każdy wierzchołek co najmniej offset od celu.
- Sfera: promień folii bez zmian w granicach iron · h. Kąty między sąsiadami są małe, więc z kuli nie robi się
  wielościan.
- Płaszczyzna z wypukłościami niższymi niż iron · h: folia nad nimi płaska.

Pomiar: typewriter 64 (views, adaptive, wrap, simplify, tol 64), `iron` 0 / 2 / 4 / 8 h:

- folds / sharp, liczba wierzchołków po upraszczaniu;
- przecięcia / odwrócone / igły i rundy naprawy;
- czas budowy.

Dla porównania antena, czajnik i agent_f, żeby prasowanie nie psuło kształtów organicznych.
