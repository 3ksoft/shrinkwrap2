# shrinkwrap2

Folia owijająca model 3D: XPBD na WebGPU, od zera. Poprzedni projekt (`~/Projects/shrinkrwap`) jest biblioteką shaderów, pomysłów i nauczek, a nie bazą kodu. Bierzemy z niego pojedyncze funkcje, gdy są potrzebne, i od razu je okrajamy.

## Zasady

1. **CPU nie zna siatki.** CPU alokuje bufory, wpisuje parametry (`Params`, harmonogramy `iteration` i `sweep`) i odpala dispatche. Topologia, pozycje, krawędzie i sąsiedztwo żyją wyłącznie na GPU. Readback służy tylko do pomiaru (`Stats`, `MudStats`).
2. **Najpierw siatka, potem fizyka.** Siatka startowa z Surface Nets dostaje adaptacyjny remesh, zanim wejdzie XPBD. Kryterium to odchyłka cięciw od poziomu skin, a nie odkształcenie folii.
3. **Niezmienniki zamiast reguł.** Siatka jest rozmaitością i nie ma samoprzecięć. Każda przyszła operacja na siatce jest sprawdzana lokalnie przed commitem. Stary remesher zarósł regułami i to była ta zła ściana.
4. **Pomiar przed architekturą.** Każda nowa wielkość dostaje test na kształcie z wynikiem analitycznym, zanim cokolwiek na niej zbudujemy.
5. **Schema bez komentarzy.** `packages/schema/src/schema.ts` to czysty layout danych.

## Schema, uniformy, odczyt

Stary `schema.ts` urósł do 2121 linii: parametry z 56 dostrojonymi defaultami, 79 liczników statystyk, diagnostyka w wierzchołku folii, stan remeshera w bitach `flags`, okno histogramu renderera w parametrach solvera. Każde z tych pól wyglądało osobno na tanie.

### Schema

1. **Typ = bufor.** Każdy typ w scope'ie jest strukturą jakiegoś `engine.buffer` albo jej polem. Bez widoków, typów pomocniczych i typów dla CPU.
2. **Pole istnieje, bo czyta je shader.** Nie ma pól na zapas. Pole, którego nikt nie czyta, wylatuje.
3. **Gorące structy to budżet stride'u.** `Vertex` i `Edge` przechodzą przez każdą iterację. Diagnostyka per element do nich nie trafia. Jeśli jest potrzebna, dostaje osobny bufor, który da się usunąć w całości.
4. **Bez upychania stanu w bity.** Nowy stan to nowe pole albo nowy bufor.
5. **Bez defaultów.** Wartości wpisuje CPU w jednym miejscu, przy zapisie bufora.
6. **Bez `@location`, dopóki nie ma programu renderu.** Potem tylko użyte i w osobnym pliku.
7. **Kolejność pól świadoma.** `vec3f` bierze skalar do pary w 16-bajtowym slocie. Dziur nie nazywamy. Rozmiary w bajtach bierze się z planu, nie z ręcznych stałych.
8. **Dane wejściowe z modelu idą jako `packed`.** `TargetVertex { x, y, z }` i `TargetTri { a, b, c }` mają po 12 B, tak jak tablice modelu, więc CPU wpisuje je bez przepakowania. Shader czyta je przez wygenerowane `unpack_target_*`. Pole `vec3f` zachowuje align 16 nawet w buforze packed, dlatego składowe są osobno.

### Bindingi

1. **Najwyżej 10 buforów na program.** Z tego najwyżej 8 storage (`maxStorageBuffersPerShaderStage` w domyślnych limitach WebGPU). Liczba buforów jest twarda, rozmiar może być duży. Device prosi adapter o `maxStorageBufferBindingSize` i `maxBufferSize`.
2. **Grupy rozdziela sandblaster, ale trzeba wiedzieć, co wyszło.** Po zmianie programu sprawdzamy w manifeście artefaktu bindingi i grupy (`programs[].manifest.bindings`).

### Uniformy

1. **Uniform to wejście CPU → GPU.** GPU go nie pisze i nikt go nie czyta z powrotem.
2. **Jeden główny bufor uniformów.** Wszystkie parametry siedzą w jednym structcie i każdy program wiąże ten sam bufor. Kosztuje to jeden binding na program. Gałka, której nie zmienia żaden test ani GUI, jest stałą w `layout.ts`.
3. **Harmonogramy przez dynamic offset.** Rekord na iterację albo oś, stride 256 (`iteration`, `sweep`), zapisany raz przed pętlą. To drugi i ostatni uniform programu.
4. **Liczności z GPU nie idą przez uniform.** Jeśli GPU buduje siatkę, to on zna `vertCount` i `edgeCount`. Wtedy siedzą w buforze storage, a dispatch idzie przez indirect. CPU nie zna siatki, więc nie zna też jej rozmiaru.

### Odczyt z GPU

1. **Odczyt jest małym rekordem pomiarowym.** `Stats`, `MudStats`. Geometrii nie czytamy, poza eksportem na żądanie użytkownika (`readFoil` → OBJ). Renderer czyta bufory silnika bezpośrednio.
2. **GUI czyta ping-pongiem.** Kopia do stagingu jest kodowana w tym samym encoderze co krok, więc migawka to dokładnie stan po kroku, z numerem klatki. Stagingi rotują w pierścieniu (≥ 2). GUI pokazuje ostatnią zmapowaną migawkę i nigdy nie czeka na `mapAsync`. Migawki nie przepadają po cichu, jak przy `dropIfBusy`.
3. **Czekanie na GPU jest tylko w testach.** Pętla zbieżności z odczytem w każdej rundzie (`floodChanges`) jest narzędziem pomiaru. W runtime zbieżność rozstrzyga GPU albo stała liczba rund.
4. **Licznik wchodzi razem z testem, który go czyta.** Statystyki to pomiar, nie telemetria.

## Struktura

Układ jak w `~/Projects/krystal/packages/webgpu`.

| ścieżka | co |
|---|---|
| `packages/schema` | scope ArkType/sandblastera: jedyne źródło layoutu buforów i structów WGSL |
| `packages/engine/src/shaders/*.wgsl` | **samo ciało** funkcji compute; entry point, bindingi i structy generuje sandblaster |
| `packages/engine/src/shaders/includes/` | funkcje pomocnicze i `var<workgroup>` (w ciele funkcji nie wolno) |
| `packages/engine/src/layout.ts` | limity, `SHADER_NAMES`, `INCLUDE_NAMES`, etykiety buforów, harmonogram Chebysheva |
| `packages/engine/src/definition.ts` | droga build-time: `engine.buffer` / `engine.compute` ze scope'em |
| `packages/engine/scripts/build-artifact.ts` | `link()` + `serialize()` → `src/shrinkwrap.artifact.generated.ts` (w `.gitignore`) |
| `packages/engine/src/artifact.ts` | droga runtime: `Sandblaster.fromArtifact`, bez arktype |
| `packages/engine/test/common.ts` | kształty testowe, Steiner, device, budowa błotka |
| `packages/engine/test/mud.ts` | walidacja pomiaru powierzchni na sferze i sześcianie |
| `packages/engine/test/mesh.ts` | topologia i pole siatki startowej na sferze, sześcianie i dwóch sferach |
| `packages/engine/test/chord.ts` | odchyłka cięciw folii od poziomu skin |
| `packages/engine/test/burial.ts` | zakopanie celu pod folią, mierzone od strony celu |
| `packages/engine/test/visibility.ts` | widoczność celu z zewnątrz: sfera, sześcian, rura |
| `packages/engine/test/symmetry.ts` | pionowa płaszczyzna symetrii celu |
| `packages/engine/test/cut.ts` | płaszczyzna odcięcia: obszar za nią powietrzem po zbudowaniu błotka |
| `packages/engine/test/hidden.ts` | wypełnianie zakrytego: rura z otworem |
| `packages/engine/test/pull.ts` | dociąganie folii do celu i relaksacja styczna: odległość, przebicia, zakładki, igły, lista sąsiadów |
| `packages/engine/test/check.ts` | samoprzecięcia, trójkąty odwrócone i igły folii |
| `packages/engine/test/gap.ts` | odległość od celu do folii, mierzona od strony celu |
| `packages/engine/test/carve.ts` | błotko rzeźbione z rzutów zamiast floodu |
| `packages/engine/test/adaptive.ts` | adaptacyjne Surface Nets: topologia i liczba wierzchołków przy narzuconej widoczności |
| `packages/engine/test/wrap.ts` | owijanie: kontakt na offsecie, załamania na fali drobniejszej niż kratka, porównanie z dociąganiem |
| `packages/gui` | nowe GUI (Vue), zakres w [docs/gui.md](docs/gui.md) |
| `packages/assets` | łańcuch assetu: ujęcie, upscale, wycinek, Trellis, albedo obrazu, opis rzutu, głębia, wyrównanie obrazu, barwa z tekstury ([packages/assets/README.md](packages/assets/README.md)) |

Nowy shader wymaga trzech zmian: plik `.wgsl`, nazwa w `SHADER_NAMES` i wpis w `programs` w `definition.ts`. Bufor z rozmiarem innym niż jeden rekord (harmonogramy dynamic offset) dostaje go też w `artifact.ts`, bo runtime nie czyta go z definicji.

```sh
bun install
bun run build:artifact   # po każdej zmianie .wgsl / schemy — runtime czyta artefakt, nie pliki
bun run typecheck
```

## Fizyka: Jacobi + Chebyshev

Wang 2015, *A Chebyshev Semi-Iterative Approach for Accelerating Projective and Position-based Dynamics* ([docs/Wang-2015-CSI.pdf](docs/Wang-2015-CSI.pdf)). Nie ma kolorowania grafu.

Substep:
1. `integrate`: Verlet (pos/prevPos), grawitacja, damping; `iterPos = pos`
2. `resetLambda`: λ := 0 raz na substep
3. pętla iteracji:
   - `solveDistance`: jeden wątek na krawędź; Δλ XPBD, korekta do `edge.corr`, pozycji nie rusza
   - `chebyshev`: jeden wątek na wierzchołek; zbiera `corr` incydentnych krawędzi przez CSR (`adjacency`, `vertEdges`), uśrednia przez walencję, potem `q = ω·(γ·(q̂−q) + q − q_prev) + q_prev`
4. `measureResidual`: max i suma |Δl|/rest (`atomicMax` na bitach f32)

ω i γ siedzą w uniformie `iteration` z dynamic offset (stride 256), jeden rekord na iterację. Podatność 0 daje α = 0 (bez dzielenia przez dt = 0). Tej pętli używa owijanie (sekcja niżej), na razie z ω = 1. Harmonogram liczy `chebyshevOmegas({ iterations, rho, delay })`: przez `delay` iteracji ω = 1, potem rekurencja Wanga.

Ryzyka do zmierzenia:
- ρ zależy od rozdzielczości i topologii; po zmianie topologii harmonogram trzeba zresetować,
- kontakty trzymamy poza pętlą Chebysheva,
- XPBD z miękkimi więzami nie ma gwarancji zbieżności przy tej ekstrapolacji.

## Powierzchnia celu: błotko

Model trzeba otaplać w błotku i zapchać mu dziurki. To, co powstanie, traktujemy jak siatkę gęstości.

Skin nie jest jedną liczbą: każda komórka ma własne s(c) w buforze `skin` i wszystkie progi (flood, naprawa, wierzchołki, gęstość, `skinOffset`) czytają s(c). `clearGrid` wpisuje s_max = max(`params.skin`, 0.6 h). GUI podaje skin 1e-9, więc folia startuje na podłodze, ciasno wszędzie; skinu nie ma w HUD. Podłoga 0.6 h pilnuje szczelności: z dwóch sąsiednich komórek po dwóch stronach powierzchni odległości sumują się do co najwyżej h, więc przy s ≥ h/2 jedna z nich jest błotkiem i powietrze nie przecieka przez cienką ściankę. Bez podłogi (skin 0.005 przy res 64, s/h ≈ 0.14) rewolwer rozpadał się na kawałki.

1. `clearGrid`: `dist = ∞`, `air = 0`
2. `splatDistance`: jeden wątek na trójkąt celu; dokładna odległość do środków komórek w AABB + (skin + rampa), `atomicMin` na bitach f32. Pole istnieje tylko w pasie przy powierzchni.
3. `seedAir` i `floodAxis`: powietrze startuje z brzegu siatki przez komórki z `d > skin`. Jeden wątek obsługuje linię tam i z powrotem, osie X/Y/Z na zmianę, a rundy idą do `floodChanges == 0`. To, czego powietrze nie dosięgnie, jest błotkiem: wnętrze, kieszenie i szczeliny węższe niż 2·skin.
4. `repairMud`: jeden wątek na kostkę 2×2×2 próbek. Konfiguracje krytyczne to szachownica na ścianie kostki albo para przeciwległych narożników różna od pozostałych sześciu. Ich próbki powietrza stają się ścianą floodu przez podniesienie lokalnego skinu do odległości (s = d), więc `dist` zostaje czystą odległością od celu. Naprawa czyta tylko `air` i pisze tylko `skin`, więc nie zależy od kolejności wątków. Potem seed i flood od nowa, bo nowa ściana mogła odciąć kieszeń powietrza. Powtarzamy, aż naprawa nic nie zmieni. Bez konfiguracji krytycznych każda komórka dualna ma jeden płat powierzchni, więc Surface Nets daje rozmaitość. Naprawa tylko dopycha błotko: zapycha kanały powietrza węższe niż ok. 2 komórki, ale nigdy nie wpuszcza powietrza bliżej celu niż skin.
5. `measureMud`: ρ = rampa z dystansu (szerokość `ramp` = 2h) tylko na granicy błotka i powietrza, poza nią 0 albo 1. Powierzchnia to Σ|∇ρ|·h², objętość to Σρ·h³. `finalizeMud` redukuje wynik do `MudStats`.

Wartość referencyjna to Steiner dla wielościanu: `A(s) = A + s·Σ l·θ + 4πs²`, dla sześcianu `6a² + 6πa·s + 4πs²`. `A(skin)` posłuży później jako niezmiennik modelu wzrostu: Σ A0 folii → A(skin).

Test szczelin: dwie sfery r = 0.3 po przekątnej kratki. Przy przerwie g = skin błotko jest sumą kul o promieniu r + skin (pole ±0.4 %, objętość ≤ 0.27 %), przy g = 2·skin + 0.08 to dwie osobne kule.

Ograniczenie: `splatDistance` przechodzi po całym AABB trójkąta, więc duże trójkąty kosztują dużo. Trójkąty z Trellisa są małe. W teście ściany sześcianu są podzielone.

## Błotko z linii na wylot

Drugi sposób budowy powietrza zamiast floodu (`mud: views`): komórka jest błotkiem, dopóki nie przejdzie przez nią linia od brzegu do brzegu kratki, która nigdzie nie dotyka modelu (przez komórki wolne z sąsiadami, `wide`). Taka linia cała staje się powietrzem, a linia trafiająca w model nie wycina nic. Wnęka widoczna tylko z jednej strony (dno misy, wnętrze kotła, ślepy otwór) zostaje zamknięta, otwór na wylot się otwiera. Flood wpuszcza powietrze z brzegu dowolną drogą przez każdą szczelinę szerszą niż 2·skin.

`carveView` (dynamic offset `carvePass`, jeden przebieg na kierunek): `CARVE_LINES` = 253 kierunki, najpierw 13 kierunków kratki (osie, przekątne ścian i sześcianu: przy płaskich ścianach równoległych do osi tylko linia dokładnie równoległa przechodzi tuż nad nimi), potem spirala Fibonacciego na półsferze (linia na wylot jest symetryczna). Linie startują ze środków komórek ścian kratki, przez które wchodzą, i idą DDA po ścianach komórek, więc powietrze jest spójne po ścianach. `markWide` liczy maskę `wide` raz na przebieg (bez niej każdy krok czytał 7 odległości i skinów; budowa przy 61 kierunkach trwała 7–17 s). Linie liczą się raz na budowę: kolejne przebiegi naprawy błotka tylko zabierają powietrze komórkom, którym naprawa podniosła skin (`dropAir`), a linia przez nową ścianę zostaje powietrzem po obu jej stronach. Rzutów `VIS_VIEWS` rzeźbienie nie używa; z nich liczy się tylko widoczność.

Dwa etapy po liniach (GUI: `dig`, `smooth` przy mud `views`):
- **Płytkie kopanie** (`carveShallow`, `Params.carveDepth` w h, domyślnie `CARVE_DEPTH` = 4): linia w obu zwrotach, która trafia w model, kopie od ostatniego powietrza na wylot do celu, gdy błotka po drodze jest najwyżej tyle kroków. Płytkie wklęsłości (oczodoły, fałdy) się otwierają, dno misy nie. Pisze `AIR_SHALLOW`, a czyta tylko powietrze na wylot, więc nie zależy od kolejności wątków.
- **Wygładzanie** (`smoothAir`, `commitAir`, `CARVE_SMOOTH` = 4 rundy): wolna komórka błotka z powietrzem po co najmniej 4 ścianach staje się powietrzem, komórka powietrza z błotkiem po co najmniej 4 ścianach błotkiem; skin przy celu zostaje. Każda linia kopie osobno, więc bez wygładzania kształt jest postrzępiony, a naprawa błotka stawia na konfiguracjach krytycznych ściany (wierzchołki bez masy, załamania).

Na końcu `widenAir` oddaje jedną rundę poszerzenia na wolne komórki przy celu, przez które linia nie szła, bo ich sąsiad nie jest wolny.

Modele przy 256 (tol 0.5, 8 rund naprawy; załamania / ostre, wierzchołki bez masy, trójkąty celu za pasem): 61 kierunków rzeźbionych w każdym przebiegu naprawy: suit_m 952 / 176, 1552, 2.7 s; 253 kierunki raz: 596 / 104, 817, 2.25 s; 509: 575 / 93, 742, 3.55 s. Skirt (misa z dwoma prętami): misa zamknięta (objętość 1.99 wobec 1.03 przy 8 rzutach i jednym zwrocie), χ 2. `dig` i `smooth` (0 / 0 → 4 / 0 → 4 / 4 rundy, próg 4 ściany): suit_m 613 / 107 → 340 / 32 → 335 / 39, za pasem 11 010 → 7 055 → 7 079; civilian_f 402 / 74 → 663 / 117 → 461 / 62, za pasem 18 960 → 16 023 → 16 839; skirt 351 / 90 → 909 / 113 → 732 / 139 (kopanie wokół prętów pod pokrywą). Naprawy błotka przy `dig` 4: 200–1092 bez wygładzania, 0–60 z nim. Próg 5 ścian zdejmował tylko pojedyncze komórki i załamań prawie nie zmieniał.

Wcześniejsze warianty, porzucone: rzeźbienie promieniem z rzutu aż do celu (8 rzutów; dno misy otwarte, sondy na całą sferę dawały na skirt χ 32), sondy celowane w zakopany widoczny cel (uchwyty znikały, ale dwa razy więcej załamań i krawędzie nierozmaitościowe), szablon zgrubny i kaskada kratek (wejście na 1.5 komórki szablonu, potrzebne do odsłonięcia celu pod zgrubną powierzchnią, sumowało się przez kroki i otwierało misę).

Testy: `test/through.ts` (res 128, 256): kostka ze szczeliną 0.08 × 0.5, ślepa (głębokość 0.4) zostaje zamknięta (objętość większa niż przy floodzie o co najmniej 90 % wolnej szczeliny, χ 2), na wylot otwarta (χ 0, objętość jak flood). `test/carve.ts` (res 64–128, bez `dig` i `smooth`, sama reguła linii): sfera i sześcian prawie jak flood (kula +0.04–0.08 % objętości), rury z otworem wzdłuż Z i (1, 1, 1) oraz długa rura pod 45° (wzdłuż przekątnej ściany) na wylot, χ 0; dwie sfery ze szczeliną osobno (χ 4); długa rura wzdłuż (1, 0, 2), przez którą nie przechodzi żadna linia, zapchana (+10–11 % objętości); wąski otwór (1.5 komórki) zapchany, średni na wylot.

## Zakopanie celu pod folią

Wierzchołki folii leżą na d = s z konstrukcji, więc od strony folii wszystko wygląda dobrze. Zakopanie mierzy się od strony celu: dno rowka, wnętrze lufy czy element pod zapchaną szczeliną leżą głęboko pod folią.

1. `seedNearAir`, `jumpFlood`: jump flooding po indeksie najbliższej komórki powietrza, kroki 64…1 i dodatkowy 1 (`JUMP_STEPS`), ping-pong `nearA` ↔ `nearB` z wynikiem w `nearA`. Remis rozstrzyga mniejszy indeks, więc wynik jest deterministyczny. Liczony tylko w pasie splatu; cel dalej niż pas od powietrza jest `unreached`.
2. `measureBurial`: dla komórek przecinających cel (d ≤ 0.87 h) rzut na powierzchnię p = c − d·∇d (pole bez znaku, gradient wskazuje od powierzchni po obu stronach), zakopanie = |p − najbliższe powietrze| − s. `WrapStats`: maksimum, liczba komórek celu, liczba nieosiągniętych.

Test (`test/burial.ts`): sfera, sześcian i rozdzielone sfery mają prawdziwe zakopanie 0, pomiar daje 0.5–1.24 h (kwantyzacja kratki). Dwie sklejone sfery: punkt celu na osi leży pod rowkiem, a najbliższa folia to okrąg przecięcia kul offsetu, więc zakopanie = √(r_c² + g²/4) − s. Bez naprawy błotka pomiar jest o 0.7–1.2 h nad analityką. Naprawa zapycha rowek i dokłada 0.25–2.3 h. Pomiar kosztuje ok. 2–4 ms przy res 128, prawie cały w 8 przejściach `jumpFlood`.

Pomiar przy celu ma sens tylko od strony celu. Pierwsza wersja liczyła od środka komórki i dawała sferze 2–2.4 h zakopania: komórki pod powierzchnią celu dokładały własną głębokość dwa razy.

## Płaszczyzna symetrii

Pionowa płaszczyzna (zawiera +Y), normalna (cos θ, 0, sin θ), n·x = offset. `symmetryScore`: jedna grupa robocza na kandydata (32 kąty × 32 przesunięcia), 8192 próbek z trójkątów celu odbitych względem płaszczyzny, średnia ważona polem trójliniowa odległość odbić od celu. `symmetryBest`: argmin (remis: mniejszy indeks) do `SymResult`. Trzy poziomy, każde okno to 4 kroki poprzedniego wokół najlepszego (`SYM_LEVELS`, dynamic offset `symPass`), więc kąt schodzi do ~0.1°. Bez CPU w pętli.

Test (`test/symmetry.ts`): bałwan z nosem obrócony o 0°, 37°, 101° i przesunięty: płaszczyzna do 0.22° i 0.012 h, dopasowanie 0.33 h (podłoga: zawyżenie trójliniowej odległości przy powierzchni). Trzy kule bez symetrii: 0.9–1.1 h. Postacie z Trellisa (agent_f GLB i PLY, trooper, stforek) wychodzą symetryczne względem x = 0 z offsetem 0.000 (0.25–0.8 h); rewolwer leży na boku, więc pionowej symetrii nie ma (1.88 h).

PLY z Trellisa są Z-up, a GLB Y-up (glTF): loader PLY obraca (x, y, z) → (x, z, −y), sprawdzone odległością chmur punktów par GLB/PLY tego samego modelu (0.027 wobec 0.08–0.23 dla odwrotnego znaku).

## Płaszczyzna odcięcia

Obszar za płaszczyzną (spód modelu, później oś symetrii) jest odcinany. `Params.cutNormal`, `Params.cutOffset`: komórka ze środkiem n · c > offset (`cutCell`, `cutNormal` = 0 wyłącza). Flood, linie na wylot, kopanie i wygładzanie liczą się na całym modelu bez wiedzy o płaszczyźnie, a po każdej odbudowie powietrza `cutAir` wpisuje powietrze w komórki za nią (naprawa błotka czyta `air`, więc idzie po każdym przebiegu). Strona zachowana jest taka jak folia całego modelu, a folia zamyka się na przekroju błotka: na krawędzi próbek między błotkiem przed płaszczyzną a powietrzem za nią d − s nie zmienia znaku (obie próbki przy celu albo obie wolne), więc `cellCrossings` stawia przecięcie w połowie krawędzi, czyli na ścianie voxela. Płaszczyzna działa w położeniu zaokrąglonym do ściany voxela. Dalej siatka buduje się zwykłą ścieżką, a płaszczyzna jest dla dociągania i owijania drugą powierzchnią obok celu (którego część za przekrojem zostaje): wierzchołek bliżej ściany niż celu (`cutGap` < odległość od celu) należy do zaślepki. `wrapContact` stawia go na ścianie (`toCutWall`) zamiast trzymać offset od celu, `wrapStart` daje mu masę, kontakt cięciw (`chordFoil`) i więz cięciw dociągania (`pushChords`) pomijają takie próbki, a `pullFoil` go nie dociąga. Przed naprawą `pullToCut` stawia na ścianie wierzchołki, które widać z płaszczyzny bliżej niż `CUT_REACH` = 2 h: mapa głębi zaślepki (`cutDepth`, teksel h na płaszczyźnie, `clearCutDepth`, `splatCutDepth`: trójkąty w zasięgu rasteryzują w niej minimum odległości od ściany) i wierzchołek widoczny, gdy nic w jego tekselu nie leży bliżej ściany o więcej niż `CUT_SEEN` = 0.5 h; zaślepka i to, co do niej przylega, są płaskie pod lustro, a zagięcia przy przekroju poprawia naprawa. Na końcu budowy `clampCut` rzuca na ścianę wierzchołki, które zostały za nią. Rzucanie tam wszystkich bliższych ścianie niż celu po naprawie zaginało boki przy przekroju (7_st_planes15: 138 przecięć, 124 odwrócone), więc przed ścianą robi to tylko owijanie.

Owijanie i dociąganie ruszają zaślepką: pełna ścieżka GUI przy 256 (views, adaptive, owijanie 0.1 h, upraszczanie, naprawa, odcięcie x < 0) bez `clampCut` zostawia na ścianie 64 wierzchołki kapelusza (61 za nią, 155 do 0.5 h przed nią) i 105 wierzchołków 7_st_planes15 (67 za, 251 przed). Z `clampCut` dla wierzchołków zza ściany: za ścianą 0, na ścianie / do 0.5 h przed nią: rura 145 / 90, kapelusz 125 / 154, 7_st_planes15 180 / 250. Z płaszczyzną w owijaniu (wyniki wahają się między przebiegami): rura 111–117 / 0–2, kapelusz 147–153 / 27–32, 7_st_planes15 246–254 / 64–72, za ścianą 0; przecięcia 0, 0, 2, odwrócone 0, 0, 5–8 (bez odcięcia 0 i 1). Z `pullToCut` (`gui/test/cut.ts`): rura 122 / 0, kapelusz 194 / 2, 7_st_planes15 348 / 0, agent_f (oś symetrii x = 0) 324 / 0; przecięcia 0, 0, 8, 0, odwrócone 0, 0, 7, 0.

**Lustro** (`includes/mirror.wgsl`, GUI: `mirror`): zaraz po `pullToCut`, przed naprawą, druga połowa folii powstaje z odbicia dociągniętej. `markSeam` oznacza szew: wierzchołki trójkątów zaślepki (trzy wierzchołki na ścianie, w `vertClaim`). `mirrorVerts` daje każdemu wierzchołkowi spoza szwu odbitą kopię pod V + i, wierzchołki szwu są wspólne (scalenie). `mirrorEdges` kopiuje krawędzie między odbitymi końcami, a krawędź szwu zostaje wspólna i przeżywa, gdy używa jej trójkąt spoza zaślepki; `mirrorKeep` usuwa wierzchołki szwu, których używała tylko zaślepka; `mirrorTris` usuwa zaślepkę, a resztę kopiuje z odwróconą kolejnością (odbicie zmienia orientację). `startMirror` podwaja liczniki (bez miejsca w buforach lustra nie ma i folia zgłasza przepełnienie), potem kompaktowanie, `finishMirror`, CSR. Wierzchołek na ścianie poza szwem (bok położony na płaszczyźnie wzdłuż krawędzi) dostaje własną kopię: wspólny dawał krawędź czterech trójkątów (sześcian przy 128: 2E − 3F = −8). Naprawa, pomiary, rzut arkusza i eksport idą już na pełnej siatce, a `clampCut` się nie wykonuje. Kontrola trójkątów odwróconych (`measureQuality`) i płetw (`markRepair`) czyta pole odległości i błotko w odbiciu punktu za ścianą (`keepSide`, `keepSideDir`): odbita połowa leży w drugiej, niesymetrycznej połowie celu (agent_f: 645 trójkątów „odwróconych”, które naprawa zwijała → 4).

Test lustra (`test/cut.ts`, `cutPasses`, `mirrorPasses`): połowa sześcianu dociągnięta do płaszczyzny i odbita to zaokrąglony prostopadłościan a × a × 2L (Steiner dla prostopadłościanu): pole −0.48 … −0.58 % przy 64 i −0.16 … −0.20 % przy 128, objętość −0.13 … −0.22 % i −0.03 … −0.05 %, χ 2, 2E = 3F. Pełna ścieżka GUI (`gui/test/cut.ts`): kapelusz χ 2, 0 przecięć i odwróconych; agent_f χ 2, 0 przecięć, 4 odwrócone; eksport GLB z lustrem przechodzi.

Wcześniejsze warianty: obszar za płaszczyzną jako błotko już dla linii (skin = ∞ w `clearGrid`) zatrzymywał każdą linię ze składową wzdłuż normalnej i zapychał wklęsłości otwarte od płaszczyzny (czasza dzwonka przy −z: grudy, płetwy, 160 tys. trójkątów celu za pasem); błotko wpisywane po liniach dawało prostopadłościan do brzegu kratki, którego ścianę QEM upraszczał do wielkich trójkątów, a owijanie odklejało obwódkę i trójkąty sterczały kolcami z sylwetki (kapelusz 23, 7_st_planes15 46), co naprawiał dopiero więz wierzchołków na ścianie.

Test (`test/cut.ts`, res 64 i 128, płaszczyzny y < 0.1, x > −0.2, z < 0.3 przez sześcian a = 1 ze skinem 0.02): folia to zaokrąglony sześcian przycięty płaszczyzną i zamknięty przekrojem, więc V = A_cs · L + (V − A_cs · a) / 2, pole P · L + (A − P · a) / 2 + A_cs (A_cs = a² + 4as + πs², P = 4a + 2πs). Objętość −0.19 … −0.33 % przy 64 i −0.04 … −0.08 % przy 128; pola brakuje 0.59–0.61 h przy 64 i 0.53–0.55 h przy 128 na jednostkę długości krawędzi przekroju (Surface Nets ją ścinają); χ 2, rzeźbienie liniami daje tę samą objętość co flood. Rura 0.5/0.25 z otworem wzdłuż Z przecięta przy z = −0.1: odcinek rury z otworem na wylot, χ 0, flood i rzeźbienie dają tę samą objętość. Siatka adaptacyjna bez pomiaru widoczności scala daleko od celu wszystko do 8³, więc sprawdza tylko topologię.

GUI (`cut`: strona odcięta ±x, ±y, ±z i położenie w układzie modelu) wpisuje płaszczyznę do `Params` dopiero w `buildFoil`, przyciągniętą do ściany voxela bieżącej kratki (`cutPlane`), a analiza celu idzie bez niej. Renderer rysuje folię razem z zaślepką, a płaszczyznę ustawioną, ale jeszcze nie zbudowaną, pokazuje jako półprzezroczysty kwadrat (`RenderCamera.previewNormal`, `previewOffset`). Test (`gui/test/render.ts`): kapelusz z boku, odcięcie y < 0: pikseli folii pod płaszczyzną 2688 → 0.

Jeszcze nie ma: przecięcia na samej płaszczyźnie dla płaszczyzny skośnej (teraz schodki co h, a mapa głębi zakłada normalną osiową); cienka blacha przecięta płaszczyzną (7_st_planes15) dostaje po dociągnięciu kilka przecięć.

## Widoczność celu

Widoczność mówi, które miejsca celu folia ma omijać: wnętrze lufy czy zakamarki silnika są widoczne z wąskiego stożka kierunków. Zależy tylko od celu, więc GUI liczy ją raz po wczytaniu modelu w najwyższej rozdzielczości kratki (`analyzeTarget`, 256³, ok. 1.2 s na kapeluszu, mediana z 3), razem z płaszczyzną symetrii; folia w dowolnym res czyta gotowy wynik. `dist` po naprawie zostaje czystą odległością od celu. `bakeVisibility` przepisuje ją na trójkąty celu: `targetVisibility` (f32 po id trójkąta, bo `TargetVertex` i `TargetTri` są pakowane) dostaje maksimum z komórek 3×3×3 wokół środka trójkąta, czyli stronę zewnętrzną. GUI koloruje nią cel paletą `heat` (zakryte niebiesko, widoczne czerwono), a poniżej progu `Params.visibilityThreshold` przygasza. `histogramVisibility` liczy histogram widoczności ważony polem trójkątów celu (`VIS_HIST_BINS` = 32 koszyki na [0, 1], pole w u32 jako pole · 2^24); GUI rysuje go jako suwak progu.

`measureVisibility`: dla komórek przy celu (0.5 h < d ≤ 1.5 h) normalna n z gradientu pola, punkt celu p = c − d·n. Kamery w nieskończoności z ośmiu rzutów (`VIS_VIEWS`, `includes/visibility.wgsl`): przód +Z, tył −Z, oba boki ±X i cztery ujęcia izometryczne z góry po przekątnych (elewacja 35.3°). Każdy rzut ma stożek tolerancji `Params.viewCone` (30°) z 48 promieniami Fibonacciego, które idą sphere tracingiem ze środka komórki. Promień liczy się z wagą cos kąta do normalnej, gdy jest po jej stronie i wyszedł z kratki; normalizacja to suma cosinusów do osi rzutu. v = najlepszy rzut, w buforze `visibility` (−1 poza komórkami przy celu): powierzchnia zwrócona prosto do któregoś rzutu i niczym niezasłonięta ma 1, widziana ślizgowo mniej, a spód, którego nie widzi żaden rzut, 0. Góra płaska widziana tylko z ujęć izometrycznych ma ok. 0.58. Pole jest bez znaku, więc komórka mierzy widoczność swojej strony powierzchni: wnętrze zamkniętego celu ma v = 0.

Reguły, każda z diagnozą na sześcianie albo sferze:
- Krok z dolnego ograniczenia d(c) − |x − c| (1 odczyt, promień nie przeskoczy powierzchni), ale o trafieniu decyduje odległość trójliniowa < 0.75 h. Samo ograniczenie jest luźne o ~0.9 h i zasłaniało ściany sześcianu z zewnątrz (v ≈ 0.2 zamiast 0.5).
- Przy powierzchni krok 0.25 h: przy 0.5 h promień przechodził przez skośną ściankę sfery od środka.
- Własna powierzchnia nie zasłania: |wysokość nad płaszczyzną styczną| ≤ 2 h i gradient trójliniowy w punkcie próbki zgodny z n (dot > 0.9). Po przejściu przez ściankę gradient się odwraca, więc wklęsłość, przeciwległa ścianka i sąsiednia ściana zasłaniają. Gradient z najbliższej komórki bywał już po drugiej stronie skośnej powierzchni, a zerowy gradient komórki leżącej na samej ścianie przepuszczał promienie przez krawędź sześcianu od środka.
- Start ze środka komórki, a nie z punktu celu, i komórki od 0.5 h: przy samej powierzchni trójliniowa odległość bez znaku nie ma minimum na powierzchni i znak gradientu jest niepewny.

Test (`test/visibility.ts`): CPU liczy oczekiwane v na trójkątach celu tym samym zestawem promieni (na powierzchniach wypukłych z samej normalnej, na ściance otworu rury z promieniami, które wychodzą przez wylot) i porównuje histogram ważony polem odległością dystrybuant W1. Sfera r = 0.5: W1 = 0.003 (res 64) i 0.001 (res 128). Sześcian: 0.0015 i 0, v ≥ 0.9 na 4 z 6 ścian. Otwór rury 0.5/0.25 o długości 0.8: 0.006 i 0.004. Koszt przy res 128 to 175–560 ms, głównie gradient trójliniowy w próbkach przy powierzchni; raz na model wystarczy.

Histogram w teście: suma koszyków to 99.99–100 % pola celu; w rurze pole poniżej v = 0.3 to 94.6 % (res 64) i 97.0 % (res 128) pola ścianki otworu, reszta to pas przy wylotach, gdzie `bakeVisibility` sięga po komórki denka.

Próg wypełniania zakrytego czyta tę samą skalę. Wnętrze i spód otwartej od dołu skrzyni `planes/7_st_planes10` mają v 0.03–0.2 (rzuty z boków zaglądają tam skosem), a próg 0.1 wypełnia je kawałkami z tunelami (χ = −40 przy res 128), więc GUI startuje z progiem 0, czyli bez wypełniania.

## Wypełnianie zakrytego

Folia nie musi owijać tego, czego nie widać: przestrzeń przy zakrytych miejscach celu staje się błotkiem.

1. `splatNearest`: drugi przebieg splatu zapisuje w `nearTri` id trójkąta, którego odległość równa się minimum w `dist` (ten sam kod, porównanie bitów f32; remis: mniejsze id).
2. `seedNearTarget`, `jumpFloodAll`: jump flooding na całej kratce roznosi najbliższą komórkę celu (ping-pong `nearA`/`nearB`, wspólny include `jump` z `jumpFlood`), także do środka lufy, daleko poza pasem.
3. `markHidden`: komórka jest kandydatem, gdy jej najbliższy trójkąt ma `targetVisibility` < `Params.visibilityThreshold` (brak pomiaru liczy się jak widoczne). O wypełnieniu decyduje otoczenie samego punktu: ułamek 128 kierunków z całej sfery, w których promień wychodzi z kratki, ma być < 0.5. Pojedyncza płaska przeszkoda zasłania najwyżej połowę sfery, więc mniej znaczy wnękę. Wypełniona komórka dostaje s = d (poza pasem s = ∞), czyli jest ścianą floodu; `buildVertices` przy nieskończonych odległościach stawia przecięcie w połowie krawędzi.

Dlaczego dwa kryteria: sam najbliższy zakryty trójkąt rozlewa się poza obiekt (nad wylotem najbliższa jest wciąż krawędź otworu, więc „komin” nad nim byłby błotkiem). Bramka otoczenia z górnej półsfery też była zła: punkt pod nawisem ma zasłonięte prawie całe niebo i pod rewolwerem powstawały osobne grudy (χ = 4). Na całej sferze punkt pod nawisem widzi dolną półsferę.

Test (`test/hidden.ts`): rura 0.5/0.25 o długości 0.8, res 64 i 96. Bez wypełniania χ = 0 (folia w otworze), z progiem 0.95 χ = 2, a objętość folii różni się od pełnego walca o −1.18 % i −0.51 %. Korek leży na środkach wypełnionych komórek, więc do ~h wewnątrz wylotu, a nie skin nad nim: dopuszczalne 2πr²(skin + h). `markHidden` kosztuje 7–33 ms.

W GUI: rura zamyka się przy progu 0.9 (przy 0.5 część trójkątów otworu przy wylotach jest powyżej progu i korek jest dziurawy, χ = −2). Rewolwer przy 0.9 ma zamkniętą lufę i otwarty kabłąk, ale χ spada z 0 do −6: częściowe wypełnienie szczelin przy bębnie robi mostki z tunelami pod spodem.

## Siatka startowa: Surface Nets

Siatka folii powstaje z błotka na GPU. CPU dispatchuje po kratce, której rozmiar zna, a liczby elementów siedzą w `counts`.

1. `clearMesh`: zeruje `counts` i `MeshStats`.
2. `seedAdapt`, `collapseBlocks`: drzewo liści (sekcja niżej). Bez scalania każda komórka dualna jest liściem.
3. `buildVertices`: jeden wątek na komórkę dualną (8 próbek), wierzchołek w komórce o najmniejszym rogu liścia. Topologię daje `air` po naprawie: błotko to `!air`, więc siatka jest zamknięta z konstrukcji i jest rozmaitością. Wierzchołek komórki to średnia punktów d = skin na krawędziach powietrze–błotko (powietrze ma tam d > skin, a błotko d ≤ skin, bo inaczej zalałby je flood), a wierzchołek liścia to średnia wierzchołków jego komórek. `cellVert` mapuje komórkę na wierzchołek.
4. `buildTriangles`: jeden wątek na próbkę, trzy krawędzie kratki. Przecięta krawędź bierze wierzchołki liści czterech komórek wokół niej. Cztery różne dają quad cięty krótszą przekątną (w remisie szachownicą), trzy dają trójkąt na styku z grubszym liściem, mniej nic. Normalna wskazuje na zewnątrz błotka. Krawędź siatki idzie do `edges` z trójkąta, w którym ma początek mniejszy niż koniec: na zamkniętej rozmaitości każda leży w dwóch trójkątach w przeciwnych kierunkach, więc idzie raz, bez sortowania.
5. `countNonManifold`: wspólna ściana dwóch komórek dualnych z 4 przeciętymi krawędziami to krawędź nierozmaitościowa drobnej siatki (`nonManifoldEdges`); naprawa błotka je usuwa.
6. `prepareDispatch`, `measureMesh`, `finalizeMesh`: pole i objętość (dywergencja) siatki przez dispatch indirect z `triCount`. `prepareDispatch` pisze też `triDraw` dla `drawIndirect` renderera.

Limity bierze `arrayLength`. Przepełnienie cofa licznik i ustawia `MeshStats.overflow`.

Przecięcie na krawędzi próbek powietrze–błotko leży tam, gdzie d − s zmienia znak. Gdy znak się nie zmienia (ściany z wypełniania zakrytego z d = s = ∞ i ściany wyrzeźbione z rzutów, gdzie błotko daleko od celu ma d > s), przecięcie idzie w połowę krawędzi; wcześniej interpolacja bez pierwiastka przyklejała je do próbki i ściana leżała na płaszczyźnie próbek. To samo przy zerze na końcu krawędzi: ściany z naprawy i z wypełniania zakrytego mają s = d, więc d − s = 0 na próbce. Z t = 0 wszystkie przecięcia przy takiej próbce lądowały na niej, kilka komórek dualnych dostawało wierzchołek dokładnie w tym samym punkcie i płaty folii przechodziły przez siebie (kocioł przy res 96, flood, próg 0.05, surowe Surface Nets: 7 przecięć, 11 odwróconych, 186 igieł; po zmianie 0 / 0 / 44, ta sama topologia).

Limity buforów: `MAX_VERTS` 2^19, `MAX_TRIS` 2^20, `MAX_EDGES` 3 · 2^19, bo jednolite Surface Nets przy res 256 na celu wypełniającym kratkę (sześcian) mają ok. 375 tys. wierzchołków.

## Adaptacyjne Surface Nets

Kratka ma pełną rozdzielczość (GUI: 256), bo błotko i wszystkie pomiary potrzebują drobnych komórek, a gęstość siatki ustala dopiero scalanie: tam, gdzie powierzchnia jest płaska albo cel mało widoczny, komórki dualne scalają się w kostki 2^l (l = 1…`ADAPT_LEVELS` = 4, czyli do 16³), jak w dual contouringu na drzewie ósemkowym. Drobnej siatki nie budujemy w całości: wierzchołek powstaje od razu jeden na liść.

1. `seedAdapt`: zeruje `cellLevel` i wpisuje widoczność komórki do `blockVis`: maksimum `targetVisibility` najbliższych trójkątów (`nearTri`, liczony w każdym `buildFoil`) jej narożników, −1 bez pomiaru.
2. `collapseBlocks` dla l = 1…4 (dynamic offset `adaptPass`): jeden wątek na kostkę. Kostka się scala (bit l w `cellLevel` jej komórki o najmniejszym rogu), gdy:
   - jej 8 dzieci (kostek poziomu l − 1) jest scalonych,
   - topologia się nie zmieni (Ju i in. 2002, *Dual Contouring of Hermite Data*): narożniki grubej komórki nie tworzą konfiguracji krytycznej (ta sama funkcja `criticalCorners` co w `repairMud`), a znak w środku każdej krawędzi, ściany i samej kostki jest równy znakowi któregoś z jej narożników. Indukcyjnie każda krawędź liścia ma najwyżej jedno przecięcie,
   - kostka może wystawać za górny brzeg kratki: próbki poza kratką to powietrze (`solid`), dzieci w całości poza nią się pomija. Kostki są wyrównane od zera, więc bez tego ściany przy górnym brzegu (4–5 komórek przed końcem) nie scalały się ponad kostki 4, a dolne tak (sześcian zakryty przy res 128: 1 050 wierzchołków na ścianach +X wobec 259 na −X, teraz 64 / 64),
   - i cel jest mało widoczny (v ≥ `ADAPT_FULL_VISIBILITY` = 0.5 nie pozwala, niżej poziom rośnie liniowo do 4 przy v = 0, brak pomiaru pozwala na wszystko) albo powierzchnia jest płaska: wierzchołki Surface Nets komórek kostki powiększonej o komórkę z każdej strony odchylają się od płaszczyzny przez ich środek najwyżej o `blockTolerance(v)` · h (`blockDeviation`). Tolerancja zależy od widoczności: przy v = 0 i bez pomiaru `Params.adaptTolerance` (suwak `tol`, domyślnie 0.5 h), przy v ≥ 0.5 najwyżej `ADAPT_TOLERANCE_VISIBLE` = 0.5 h, pomiędzy liniowo. Płaskość wygrywa z widocznością, więc gdy płaskość oceniała jedna tolerancja z suwaka, przy 16 h blok z widoczną krawędzią 90° liczył się jako płaski i folia ścinała krawędź (sześcian: 152 trójkąty odwrócone, 498 trójkątów celu głębiej niż pas; antena: 368 odwróconych). Normalna płaszczyzny to suma kierunków od błotka do powietrza w komórkach, a znoszące się normalne (dwa płaty) blokują scalanie.
3. Liść komórki to najgrubsza scalona kostka, która ją zawiera (`leafLevel`, ≤ 4 odczyty). Wierzchołek liścia to średnia wierzchołków jego komórek, przesunięta czterema krokami Newtona po `skinOffset` na d = s, nie dalej niż do brzegu liścia (sama średnia na wypukłości leżała pod skinem). Ściany biorą się z przeciętych drobnych krawędzi jak wyżej, więc na styku poziomów nie ma pęknięć.

GUI: `mesh: uniform / adaptive` (domyślnie adaptive) i `tol` w panelu „foil build”; kryterium widoczności wymaga analizy celu.

Test (`test/adaptive.ts`, res 64–128, skin 0.02, 3 próby, topologia identyczna w każdej):
- Sama widoczność (tolerancja 0), narzucona z CPU. Widoczne wszędzie: siatka identyczna z jednolitą. Sfera z zakrytą dolną połową: V = 0.52–0.54 jednolitej (analitycznie (1 + 4⁻⁴)/2 = 0.502 plus pas przy równiku). Zakryte wszędzie: χ jak w siatce jednolitej (sfera 2, sześcian 2, sklejone sfery 2, rozdzielone 4, rura z otworem 0), 2E = 3F, zero krawędzi nierozmaitościowych i otwartych quadów; V = 1–3.6 % jednolitej.
- Sama płaskość (widoczność 1, tolerancja 0.5 h): V = 2–2.4 % jednolitej na sferze, 4–5 % na sześcianie, 3–6 % na sklejonych sferach, 3–7 % na rurze, χ bez zmian, pole −0.2…−1.3 %. Odległość od celu do folii (`measureGap`) rośnie najwyżej o tolerancję: zmierzone ≤ 0.23 h więcej, na sferze przy res 128 nawet mniej (2.30 h wobec 2.35 h).
- Tolerancja zależna od widoczności: widoczna sfera i sześcian przy 16 h dają dokładnie tę samą siatkę co przy 0.5 h, przy v = 0.25 siatka jest rzadsza (sfera 1 067 → 272, sześcian 1 220 → 296 przy res 128).
- Brzeg kratki: zakryty sześcian ma tyle samo wierzchołków na ścianach ± (res 96 i 128 równo, res 64 16 / 13 przez położenie ścian względem kostek).

Policjant przy res 256: 65 336 → 23 603 wierzchołków (płaskość z marginesem komórki, zob. Kontrola siatki folii; bez marginesu było 8 662, ale z zakładkami), budowa folii 1.6 s.

Tol 16 h z rzutami i dociąganiem 0.5 h przy res 256: sześcian 14 417 wierzchołków (przy 0.5 h i bez kostek za brzegiem było 55 169), 0 odwróconych, cel nigdzie głębiej niż pas; antena 10 660, 0 odwróconych; policjant 22 855 (przy 0.5 h 23 243), luzuje się tylko zakryte.

## Dociąganie folii do celu

Skin z podłogą 0.6 h pilnuje szczelności błotka, ale folia nie musi na nim zostać. Po zbudowaniu siatki:

1. `pullFoil`: wierzchołek idzie na `Params.pullOffset` · h (domyślnie 0.25 h) od najbliższego punktu celu, dokładnie: trójkąty celu najbliższe środkom ośmiu komórek wokół wierzchołka (`nearTri`). Zostaje wierzchołek przy ścianie z naprawy albo z wypełniania zakrytego (skin podniesiony ponad podłogę, `onWall`), na ścianie wyrzeźbionej z rzutów (dalej od celu niż skin + `PULL_WALL` · h = 1 h: zatyczka błotka w poprzek otworu, którą dociąganie ściągało na ściany otworu, 81–141 przebić na długiej rurze 45°) i taki, którego kierunek od celu nie wskazuje na zewnątrz (punkt o h dalej nie jest w komórce powietrza, `outwardFrom`): w cienkich elementach i przy wewnętrznej skórze modelu najbliższy punkt bywa z boku albo po drugiej stronie. Kierunek i zapas do skinu błotka trafiają do `pullDir`.
2. `RELAX_ROUNDS` rund relaksacji stycznej (`relaxFoil`, `commitRelax`, Jacobi przez `iterPos`): wierzchołek idzie o połowę drogi do środka sąsiadów, ale tylko w płaszczyźnie stycznej (normalna od najbliższego punktu celu), i wraca na swoją odległość od celu; zostaje, gdy po przesunięciu najbliższy punkt celu jest po drugiej stronie. Sąsiadów daje lista CSR wierzchołek → krawędzie (`adjacency`, `vertEdges`), budowana na GPU po każdej siatce: zliczenie stopni, suma prefiksowa w jednej grupie (`scanAdjacency`), wypełnienie atomikami i sortowanie listy każdego wierzchołka (wynik niezależny od kolejności atomików); `checkAdjacency` sprawdza, że każda krawędź jest na liście obu końców. Tej samej listy użyje fizyka.
3. `FLIP_ROUNDS` rund flipów krawędzi, potem druga relaksacja. Runda: `linkEdges` (krawędź → dwa trójkąty przez CSR), `proposeFlips` (kandydat: przekątna c–d czworokąta a, d, b, c, gdy najgorsza jakość dwóch trójkątów rośnie o 5 %, a i b mają stopień ≥ 5, nowe normalne zgadzają się ze starą, trójkąty leżą w jednej płaszczyźnie do 30°, chyba że któryś jest zdegenerowany, a przekątne a–b i c–d są od siebie najwyżej o 0.02 h), `claimFlips` (kandydat bez istniejącej krawędzi c–d zgłasza zysk atomowym maksimum na obu trójkątach), `applyFlips` (kandydat, który wygrał oba trójkąty i zablokował je atomowo), nowe CSR. Kontrola CSR sprawdza też, że na liście wierzchołka nie ma zdublowanej krawędzi.
4. `PULL_ROUNDS` rund więzu cięciw: `pushChords` sprawdza próbki trójkąta co 1/3 ze znakiem względem jego normalnej i brak do offsetu rozkłada na wierzchołki wagami barycentrycznymi (atomowe maksimum w `pullPush`), `pushVerts` przesuwa wierzchołki o ten brak wzdłuż kierunku z dociągania, najwyżej do skinu błotka. Długie cięciwy grubych liści same ustawiają się tyle dalej, ile wynosi ich ugięcie.
5. `restEdges`: długości spoczynkowe krawędzi z nowych pozycji.

Test (`test/pull.ts`, res 64 i 128, jednolita i adaptacyjna; twarde warunki dla ścieżki z relaksacją): z relaksacją wszystkie kształty (sfera, sześcian, sklejone sfery, rura) bez przebić, zakładek i igieł, lista sąsiadów bez błędów, najgorsza jakość trójkąta 0.13–0.68 (bez relaksacji 0.05–0.45), odległość od celu do folii średnio 0.33–0.50 h. Bez relaksacji: sfera, sześcian i rura bez przebić i bez zakładek, odległość od celu do folii średnio 0.23–0.39 h, maksimum 0.44–0.76 h (bez dociągania 1.1–2.4 h). Sklejone sfery: przy res 64 czysto w siatce jednolitej, w rowku zapchanym naprawą zostaje 3–18 przebić i zakładek, rząd tego, co siatka adaptacyjna miała już bez dociągania. Przy res 128 siatka jednolita sześcianu i rury przepełnia kubełki kontroli (wierzchołki z dwóch ścian zbiegają się wokół krawędzi), a na ostrych krawędziach rosną igły (rura adaptacyjna 220). Pierwsza wersja bez kierunku i bez granicy rozbiegała się na policjancie (2 023 przebicia).

Policjant przy res 256: odległość od celu do folii średnio 0.80–0.84 h zamiast 1.06–1.11 h (średnia obejmuje wewnętrzną skórę modelu), siatka jednolita bez przebić i 22 zakładki, adaptacyjna 10 przebić i 45 zakładek.

Policjant przy res 256 z relaksacją, tolerancja 0.5 h: bez przebić, 9–14 zakładek i ok. 45 igieł (trójkąty zdegenerowane są już w siatce jednolitej), kontrola przebić niepełna (kubełki przepełnione ok. 50 razy); antena: bez przebić, zakładek i igieł, najgorsza jakość 0.30, odległość średnio 0.29 h. Przy tolerancji 4–16 h grube cięciwy uginają się o kilka h, a więz może odsunąć wierzchołek najwyżej do skinu błotka (0.35 h przy offsecie 0.25 h): cięciwy wchodzą w cel (antena 41–73, policjant ok. 160 zakładek). Większy zapas dla grubych liści wypychał płaty na sąsiednie (policjant ok. 500 przebić), więc przy dociąganiu sensowna tolerancja to do ok. 1 h.

Flipy (`test/pull.ts`, wariant flip): χ bez zmian, lista sąsiadów bez błędów i duplikatów, bez przebić i zakładek; najgorsza jakość tam, gdzie była słaba, rośnie (rura jednolita res 128 0.19 → 0.46, rura adaptacyjna 0.13 → 0.35, sześcian adaptacyjny 0.38 → 0.52). Antena przy 256: 0.27 → 0.49 (jednolita), 0.30 → 0.51 (adaptacyjna). Policjant: igły i trójkąty zdegenerowane zostają (44–49, jakość 0) mimo 565–1 890 flipów; to trójkąty o prawie pokrywających się wierzchołkach (krawędź < 0.05 h, licznik `shortEdges`: 62 i 54), już w Surface Nets, w cienkich elementach przy ścianach, gdzie relaksacja wierzchołków nie rusza. Relaksacja takich wierzchołków po powierzchni błotka (z gradientu pola, tylko przy krótkich krawędziach) zbijała igły do 3, ale robiła 21 nowych przebić (sprawdzone detektorem, który nie pomija trójkątów zdegenerowanych: bez niej 0), więc odpadła. Te pary usuwa kolaps krawędzi zaraz po Surface Nets (niżej).

GUI: `pull` (off, 0.5, 0.25, 0.1 h, domyślnie 0.25 h), `relax` i `flip` (domyślnie włączone) w panelu „foil build”.

## Kolaps krótkich krawędzi

Surface Nets w cienkich elementach przy ścianach błotka dają pary niemal pokrywających się wierzchołków połączonych krawędzią (ławka przy res 256: 63 pary bliżej niż 0.05 h). Wachlarze takich dwóch wierzchołków nachodzą na siebie: przebicia były już w samych Surface Nets (ławka 4, policjant 2), dociąganie i relaksacja tylko zbliżały pary do 0.0000 h. Kolaps idzie zaraz po pierwszym CSR, przed dociąganiem, `COLLAPSE_ROUNDS` rund:

1. `clearFlips`, `linkEdges`: krawędź → dwa trójkąty.
2. `proposeCollapse`: krawędź (a, b) z trójkątami (a, b, c), (b, a, d) krótsza niż `COLLAPSE_EDGE` · h (0.1 h); wspólni sąsiedzi a i b to tylko c i d (warunek łącza, inaczej kolaps skleiłby dwa płaty); c i d stopnia ≥ 5, nowy wierzchołek ≥ 3; każda krawędź wokół a i b ma dwa trójkąty; żadna normalna trójkąta wachlarza nie obraca się o więcej niż 60° po przeniesieniu a i b do środka m. Klucz: priorytet (krótsza wyżej) nad hashem m. Nie zależy od numeracji wierzchołków, którą Surface Nets nadają w kolejności atomowego licznika (pozycje jako zbiór są te same, indeksy przy każdym uruchomieniu inne), więc ten sam kształt daje te same kolapsy; z indeksem krawędzi w kluczu liczba kolapsów skakała między uruchomieniami.
3. Rezerwacja w trzech krokach: `claimCollapse` (atomowe maksimum klucza na samych końcach a i b; krawędzie, które wygrały oba, tworzą rzadkie skojarzenie), `ringCollapse` (te zgłaszają klucz na wszystkich trójkątach wachlarzy a i b), `tieCollapse` (kandydat, który wygrał cały wachlarz, zgłasza numer krawędzi: dogrywka przy równych kluczach). Kolaps zmienia tylko trójkąty wachlarzy a i b (i pozycję a, która leży tylko w nich), więc zwycięzcy są rozłączni. Stopień c i d spada o jeden na kolaps, który zabiera trzy trójkąty ich wachlarza, stąd stopień ≥ 5. Rezerwacja wierzchołków całego otoczenia zamiast trójkątów dawała 3 razy mniej kolapsów na rundę (zwycięzcy dalej od siebie o krok). `wonTie` wymaga niepustych wachlarzy: za ostatnią krawędzią zostają po kompaktowaniu stare wpisy z wierzchołkami bez listy sąsiadów, które bez tego wygrywały z pustym wachlarzem i zabijały przypadkowe trójkąty.
4. `applyCollapse`: a w m, b martwy (`id`), trójkąty (a, b, c), (b, a, d) i krawędzie a–b, b–c, b–d martwe (`a`), reszta krawędzi i trójkątów b przechodzi na a.
5. Kompaktowanie: `scanCompact` (nowe indeksy żywych wierzchołków, krawędzi i trójkątów, suma prefiksowa w jednej grupie), `moveVerts`, `moveEdges`, `moveTris` (do buforów pomocniczych z przenumerowaniem), `commitMesh` (z powrotem), `finishCompact` (liczniki, `meshStats.collapses`), `prepareDispatch`, nowe CSR.

Test (`test/collapse.ts`): icosfera L3 z 31 krótkimi krawędziami o rozłącznych otoczeniach daje dokładnie V − 31, E − 93, F − 62, χ = 2, siatka zorientowana (każda skierowana krawędź raz i jej odwrotność), CSR bez błędów, bez przebić, wierzchołek w środku krawędzi, res 64 i 128. 7-wierzchołkowy torus (każde dwa wierzchołki sąsiadami) z krótką krawędzią: 0 kolapsów. Pozostałe testy (`carve`, `check`, `pull`, `gap`, `adaptive`, `cover`) przechodzą z kolapsem w `buildSurface`; `carve` pilnuje też, że kolejne uruchomienia dają te same liczby.

Modele (domyślne GUI, jednolita / adaptacyjna): ławka 256 148 / 111 kolapsów, przebicia 4 → 0 (ustawienia z rzutami, tol 0.25 h), igły 19 → 1; policjant 256 przebicia 2 / 2 → 0 / 0, igły 56 / 48 → 2 / 5, najgorsza jakość 0 → 0.08 / 0.03; agent 192 przebicia 4 / 3 → 1 / 0, igły ~110 → 6 / 4; χ bez zmian. Koszt w granicach szumu pomiaru czasu budowy.

GUI: `collapse` (domyślnie włączony) w panelu „foil build”, liczba kolapsów i flipów w info.

## Upraszczanie (QEM)

Siatka adaptacyjna z kostek daje na styku dużych i małych liści długie drzazgi i przebicia w każdej skali (czajniczek przy 64 i 256: 1–3 przebicia, 20–34 igieł, jednolita 0 i 0). Bazą jest więc jednolita siatka 256 po kolapsie krótkich krawędzi, a gęstość zbija upraszczanie gotowej folii, nieprzywiązane do osiowych kostek. Idzie po ułożeniu folii: bez dociągania zaraz po kolapsie, z dociąganiem po flipach i drugiej relaksacji, przed więzem cięciw.

1. `initQuadrics`: kwadryka wierzchołka z płaszczyzn jego trójkątów (`Quadric`, macierz [A b; bᵀ c]), wyśrodkowana w wierzchołku: płaszczyzny przechodzą przez niego, więc b = c = 0, a koszt rzędu (0.5 h)² nie ginie w różnicy dużych liczb f32.
2. Rundy (`SIMPLIFY_ROUNDS` = 40): `linkEdges`, `linkTriangles`; `edgeCost`: kwadryki końców przeniesione do środka krawędzi i zsumowane, punkt najmniejszego kosztu z A y = −b (przy osobliwym A albo punkcie dalej niż długość krawędzi: najtańszy ze środka i końców); kandydat, gdy koszt (suma kwadratów odległości od pierwotnych płaszczyzn) ≤ tolerancja², tolerancja z widoczności celu w nowym punkcie (`visibleTolerance`: widoczne 0.5 h, zakryte suwak `tol`). `proposeSimplify`: warunek łącza i stopnie jak przy kolapsie, a każdy trójkąt wachlarzy po przeniesieniu: normalna obraca się najwyżej o 45°, jakość nie spada poniżej min(0.2, dawna), środek trójkąta i środki jego krawędzi przy m leżą co najmniej połowę offsetu dociągania od celu (pole `dist`, trójliniowo). Wachlarze przez `triNeighbors`, żeby zmieścić się w 8 buforach storage. Rezerwacja jak przy kolapsie, `mergeQuadrics` (suma kwadryk w nowym punkcie, błąd względem pierwotnej powierzchni się sumuje), `applySimplify`, kompaktowanie z kwadrykami i kierunkami dociągania (`moveVertData`, `commitVertData`), `finishSimplify` (`meshStats.simplified`), CSR.

Runda zwija ok. 7–8 % wierzchołków (zwycięzca ma oba wachlarze dla siebie). Cała budowa folii z upraszczaniem przy 256: policjant 0.34 s, sześcian 0.6 s.

Test (`test/simplify.ts`, ścieżka z dociąganiem, relaksacją i flipami, res 64 i 128, widoczność 1, tolerancja 0.5 h): sfera, sześcian, sklejone sfery, rura zostają z 6–17 % wierzchołków; χ bez zmian, 2E = 3F, siatka zorientowana, CSR bez błędów, 0 przebić, 0 odwróconych, odległość od celu do folii rośnie najwyżej o tolerancję. Sfera z zakrytym dołem przy tolerancji 16 h: dół rzadszy (przy dociąganiu ogranicza go odstęp nowych cięciw od celu, nie tolerancja).

Modele przy 256 (rzuty, tol 0.5 h), bez dociągania: policjant 70 232 → 9 147, czajniczek 111 737 → 8 859, sześcian 374 978 → 29 671, ławka 88 801 → 13 423, wszędzie 0 przebić i 0 odwróconych. Z dociąganiem 0.25 h mniej uproszczeń i ławka 4 przebicia, 21 odwróconych, więc GUI ma domyślnie siatkę jednolitą z upraszczaniem i bez dociągania.

## Naprawa przecięć i igieł (lokalna decymacja)

Przecięcia, igły i trójkąty odwrócone, które zostają po dociąganiu i upraszczaniu, są małe i lokalne (kilka trójkątów). Zamiast zmieniać dociąganie (po polu odległości i etapami ze średnią z sąsiadami i bezpiecznikiem zagięć próbowane: każdy wariant poprawiał jeden model i psuł inny), na końcu budowy idzie najwyżej `REPAIR_ROUNDS` = 32 rund: pełna kontrola folii (`measureQuality`, `intersectFoil`), `markRepair` (krawędzie trójkątów z flagą 1, 2 albo 4 w `foilCheck`: przecięcie, igła, odwrócony), `proposeRepair` (kolaps krawędzi najwyżej `REPAIR_EDGE` = 16 h, krótsze pierwsze, do środka albo jednego z końców: tego, przy którym najgorszy trójkąt wachlarzy jest najlepszy, co najmniej 0.02 albo nie gorszy niż przed kolapsem: igły leżą skupiskami i sąsiednia igła zostaje w wachlarzu, więc próg bezwzględny blokował każdy kolaps w skupisku (kocioł, 3 rundy: z 374 oznaczonych krawędzi wszystkie odrzucone za stopnie albo jakość, wachlarz zawsze był już zdegenerowany); wybór w dwóch najniższych bitach klucza, `applyCollapse` go czyta; igła z wierzchołkiem prawie na przeciwległym boku znika, gdy ten wierzchołek zwija się na koniec krawędzi; warunek łącza jak przy kolapsie; c i d stopnia ≥ 4, bo zwycięzcy rundy mają rozłączne wachlarze, a wachlarz krawędzi zabiera przy c trzy kolejne trójkąty, więc c traci dwie krawędzie tylko przy stopniu ≥ 6 (przy progu 5 jak w kolapsie zostawały płetwy: małe trójkąty, 0.1–2 h², dobrej jakości, z pokryciem 0 i wierzchołkami stopnia 4); orientacji wachlarza nie porównujemy, bo bywa zagięty), ta sama rezerwacja, `applyCollapse`, kompaktowanie, `finishRepair` (`meshStats.repaired`, `meshStats.repairRounds`: rundy, które coś zwinęły), CSR.

Test (`test/check.ts`, część 5): icosfera na poziomie skinu z wierzchołkiem przesuniętym za sąsiada (4 przecięcia na CPU): po naprawie 0 przecięć, 0 odwróconych, χ = 2, zwinięty 1 wierzchołek. Modele przy 256 z dociąganiem 0.25 h (z upraszczaniem): ławka 4 przecięcia / 21 odwróconych → 0 / 0 (20 wierzchołków), agent 4 / 2 → 0 / 0 (4), policjant 0 / 1 → 0 / 0 (3); bez dociągania nie ma czego naprawiać. Z igłami: policjant, ławka i kocioł (res 64) bez igieł, najgorsza jakość ≥ 0.1 (z dociąganiem) i 0.2 (bez).

GUI wybiera limit rund (domyślnie 32). Runda bez kolapsu zostawia siatkę bez zmian (klucze i CSR deterministyczne), więc kolejne dają to samo: wynik jest wynikiem zbieżności, chyba że `repairRounds` dobił do limitu. Rundy po zbieżności nie są pomijane: bramka na GPU (argumenty indirect zerowane, gdy runda nic nie zwinęła) kosztowała 7–15 ms na pustą rundę (walidacja indirect w Dawnie), a pełna runda bez zmian ok. 4 ms. Rundy do zbieżności przy 256 (owijanie 0.1 h, upraszczanie, siatka adaptacyjna, 3 przebiegi): 7_st_planes13 (rzuty, tol 0.5) 20–22, przy 8 rundach zostawały 4 przecięcia i 3 odwrócone, przy 32 0 / 0; 7_st_planes0 (flood, tol 64) 5–20 (budowa nie jest powtarzalna: V 3048–3286); agent_f (rzuty, tol 4) 3–14; czajnik (rzuty, tol 64) 1–3; antena 0–1. Limit 32 zamiast 8: +90–130 ms na budowę, 128: +450–500 ms. Modele przy 256 (owijanie 0.1 h, upraszczanie, siatka adaptacyjna; przecięcia / odwrócone / igły bez naprawy → 3 rundy → 8 rund, mediany z 3): kocioł (rzuty bez sond, tol 64) 16 / 63 / 432 → 5 / 10 / 27 → 0 / 0 / 4; 7_st_planes0 (flood, tol 64) 18 / 35 / 220 → 5 / 18 / 26 → 1 / 3 / 4; 7_st_planes13 (rzuty, tol 0.5) 33 / 91 / 465 → 7 / 34 / 68 → 0 / 4 / 0; antena (flood, tol 64) 0 / 2 / 12 → 0 / 2 / 2 → 0 / 0 / 0. Przy 16 rundach przecięcia czasem wracają (kocioł: 0, 4, 0), bo kolaps nie sprawdza geometrii nowego wachlarza.

Płetwy: wypełnianie zakrytego zostawia ostrza błotka (przy progu widoczności 0 płetw nie ma; przy 0.01 suit_m ma ich 12 trójkątów z wierzchołkami bez masy 0.6–4 h od celu), których owijanie nie rusza, a kontrola nie widzi (nie przecinają się). `markRepair` bierze więc też krawędzie z załamaniem > 120° i środkiem co najmniej 1 h od celu (`targetDistance`). Kryterium sprawdzone pokryciem (płetwa: oba trójkąty z pokryciem < 0.25): suit_m 7 z 7 takich krawędzi bez pokrycia i 0 z pokryciem, kocioł (res 128, próg 0.1) 55 bez pokrycia i 4 z pokryciem, antena żadnej. Płetwy (trójkąty / pole, mediany z 3): suit_m (rzuty, próg 0.01, pull 0.25, tol 4) 12 / 22 h² → 0; kocioł (res 128, flood) przy progu 0.01 26 / 106 h² → 18 / 41 h², przy 0.1 109 / 446 h² → 52 / 349 h². Kocioł przy progu 0.01 ma przy tym więcej przecięć (5 → 10) i odwróconych (5 → 11). Wierzchołki bez masy dostające w owijaniu naciąg bez ssania (zamiast kolapsu): na suit_m o połowę mniej załamań, ale na kotle dziesięć razy więcej odwróconych (membrana wpada w zakryte wnęki), więc odrzucone. Przed warunkiem względnym i detektorem w wierzchołkach przecięcia na 7_st_planes0 rosły od trzeciej rundy (15 → 5 → 8 → 19), a antena traciła 360 wierzchołków i zyskiwała 30 załamań > 90°. 7_st_planes13 przy rzutach ma 34 krawędzie nierozmaitościowe z błotka: GUI robi najwyżej 4 przebiegi naprawy błotka (`REPAIR_PASSES`), a ten model potrzebuje 5–10 (przy 10: 0 krawędzi, χ −2, budowa 1.6 → 2.75 s).

Fałdy przy dociąganiu (kocioł, res 64; załamania między sąsiednimi trójkątami > 60° / > 90°): bez dociągania 244 / 8, przy 0.5 h 431 / 22, 0.25 h 630 / 78, 0.1 h 556 / 45. Robi je samo rzutowanie na najbliższy punkt celu (bez relaksacji i flipów 547 / 47, bez więzu cięciw 637 / 63): przy offsecie mniejszym niż h sąsiednie wierzchołki trafiają na różne nierówności celu drobniejsze niż krok siatki. Skin 0.6 h bez dociągania działa jak filtr.

Dlatego krok dociągania jest uśredniany z sąsiadami: `pullFoil` liczy tylko kierunek i krok (`pullDir` = (kierunek, offset − odległość)), `smoothPull` przesuwa wierzchołek o pół własnego kroku i pół średniej kroków sąsiadów (sąsiad bez kierunku daje 0, więc obok ściany folia schodzi łagodnie), `commitRelax` zatwierdza, `finishPull` wpisuje w `w` zapas dla więzu cięciw. Na gładkim celu kroki sąsiadów są prawie równe (sfera w `test/pull.ts` bez zmian), a nierówności drobniejsze niż krok siatki się znoszą. Załamania > 60° / > 90° przy 0.25 h: kocioł (64) 630 / 78 → 489 / 54, policjant (256) 970 / 32 → 598 / 17, ławka (256) 3024 / 124 → 2007 / 71, odległość od celu bez zmian, 0 przebić i 0 odwróconych. Sama średnia sąsiadów (bez własnego kroku) wzmacniała szachownicę i zostawiała przebicia; więcej rund wygładzania (2, 6) zmniejszało załamania > 60° jeszcze trochę, ale > 90° nie, i przy 0.1 h wracały przebicia (część wierzchołków schodziła poniżej offsetu).

## Owijanie (XPBD z kontaktem)

Dociąganie do najbliższego punktu fałduje folię na nierównościach celu drobniejszych niż krok siatki (sekcja wyżej), a każda kolejna reguła poprawiała jeden model i psuła inny. Owijanie robi to samo zadanie fizyką: folia, która się kurczy, jest ssana do celu i trzymana kontaktem na offsecie `Params.pullOffset` · h. Idzie po kolapsie, przed upraszczaniem (`wrapPasses` w `test/common.ts`, `wrapping` w GUI), zamiast `pullFoil` i całej jego ścieżki.

1. `wrapStart`: wierzchołek, który dociąganie by przesunęło (te same warunki: `onWall`, `PULL_WALL`, `outwardFrom`), dostaje masę 1 i swoją odległość od celu jako górną granicę kontaktu (`WrapVertex.bound`), reszta masę 0 i stoi. `linkEdges` raz, topologia się nie zmienia.
2. `WRAP_SUBSTEPS` = 40 podstepów:
   - `wrapRest`: długość spoczynkowa krawędzi to 0.9 obecnej. Przy stałych długościach folia startująca na skinie wpadała w ściskanie tam, gdzie musi stracić pole (łuk wokół krawędzi sześcianu kurczy się z promienia skinu do offsetu): sześcian przy 128 miał 4 718 odwróconych. Kurczenie względem obecnej długości to folia termokurczliwa: zawsze naciągnięta, nigdy ściśnięta.
   - `foilNormals`, `suckFoil`: krok 0.05 h w stronę najbliższego punktu celu (dalej niż zasięg kubełków wzdłuż normalnej folii), z kontaktem. Naciąg nie ściąga płaskiej ściany, bo płaska membrana nie ma siły normalnej. Ssanie wzdłuż normalnej folii przesuwało wierzchołki na brzegu cienkiej blachy w bok, a kontakt odpychał je promieniowo od krawędzi. Przez kolejne podstepy arkusz objeżdżał brzeg na drugą stronę (`7_st_planes45` przy 64: 241 przebić, z ssaniem do celu 5).
   - `WRAP_ITERATIONS` = 8 iteracji: `solveDistance` (XPBD, podatność 0), `chebyshev` (Jacobi przez CSR, na razie ω = 1, γ = 1), `contactFoil`.
   - `chordFoil`, `pushFoil`: kontakt cięciw. Środki boków i środek trójkąta też mają leżeć na offsecie. Najgorsza próbka pcha wierzchołki o wektor braku z wagą barycentryczną, a wierzchołek bierze średnią z trójkątów (`WrapPush`, `ai32` w stałym przecinku); pchnięcie może podnieść górną granicę. Bez tego cięciwy między arkuszami po obu stronach cienkiej blachy szły przez jej brzeg (`7_st_planes45`: 75 trójkątów odwróconych, sprawdzone na CPU, środki 0.01 h od celu). Próbka po stronie celu względem normalnej trójkąta nie pcha: wypychanie wzdłuż normalnej trójkąta przepychało jeden arkusz przez drugi (139 przebić).
3. `restEdges`.

Kontakt (`wrapContact`): krok najwyżej do połowy offsetu od odległości z ostatniego kontaktu (odległość jest 1-Lipschitz, więc taki krok nie przechodzi przez cel), potem odległość od celu przycięta do [offset, `bound`].

**Najbliższy punkt celu musi być dokładny.** `nearestTargetPoint` (trójkąty najbliższe środkom ośmiu komórek, `nearTri`) myli się, gdy trójkąty celu są mniejsze od komórki. Prawdziwie najbliższego często wśród kandydatów nie ma, a odległość √(z² + r²) do kandydata o r obok pozwala wierzchołkowi na wysokości z zejść do zera. Sześcian przy 64: ponad 1 % wierzchołków owiniętej folii na powierzchni albo pod nią. Ten sam błąd ma dociąganie: na sześcianie `pull` i nawet sam skin mają wierzchołki 0.006 h od celu. Nie pomogły: odległość do płaszczyzny kandydata (na krawędziach wypukłych kwadratowy narożnik offsetu, zygzak, 1 486 odwróconych przy 128) ani zachłanne zejście po sąsiadach trójkątów celu (utyka na garbach). Działają kubełki celu: kostki `TARGET_BIN`³ = 2³ komórek z listami trójkątów, których prostopadłościan powiększony o `TARGET_REACH` = 0.75 h przecina kostkę (`clearTargetBins`, `countTargetBins`, `scanTargetBins`, `fillTargetBins` po splacie, `targetBinTris` na `TARGET_BIN_ENTRIES` = 2²⁵ wpisów, nadmiar w `ContactStats.binOverflow`). `nearestOnTarget` przegląda listę kubełka punktu i jest dokładny do 0.75 h, dalej zwraca „co najmniej 0.75 h”.

Test (`test/wrap.ts`, skin jak w GUI, res 64 i 128, porównanie ze skinem i dociąganiem): owijanie bez przebić i odwróconych, CSR bez błędów, χ bez zmian, bez przepełnienia kubełków. Sfera: każdy wierzchołek od 0.250 h do 0.260 h od celu (podniesienie o ugięcie cięciw ok. l²/6R), dociąganie 0.213–0.371 h. Sześcian: 0.250–0.313 h (dociąganie 0.006–0.570 h); załamania > 60° na samych krawędziach (672 przy 64), bo promień offsetu jest mniejszy niż bok trójkąta. Sześcian z górną ścianą pofalowaną falą h/4 o amplitudzie 0.3 h (powierzchnia offsetu płaska do ok. 0.03 h, tylko res 64, przy 128 cel ma 7 mln trójkątów): 340 załamań > 60° wobec 672 na gładkim i 517 przy dociąganiu. Czas owijania 0.1–0.4 s, pofalowany sześcian 4.6 s (listy kubełków po ok. 2 000 trójkątów).

Modele (GUI: jednolita, kolaps, upraszczanie, bez naprawy; przebicia / odwrócone, średnia odległość od celu, załamania > 60° / > 90°):

| model, res | skin + QEM | dociąganie + QEM | owijanie + QEM |
|---|---|---|---|
| `7_st_planes45`, 64 | 0 / 0, 0.76 h, 417 / 31 | 1 / 1, 0.54 h, 695 / 189 | 0 / 0, 0.55 h, 495 / 53 |
| `7_st_planes45`, 128 | | 0 / 0, 0.48 h, 1 293 / 234 | 0 / 0, 0.45 h, 985 / 105 |
| `7_st_planes45`, 256 | 0 / 0, 0.67 h, 1 207 / 100 | 4 / 2, 0.44 h, 1 388 / 90 | 0 / 0, 0.41 h, 1 398 / 70 |
| radiowóz, 64 | 0 / 0, 1.61 h, 150 / 3 | 0 / 0, 1.45 h, 207 / 11 | 0 / 1, 1.43 h, 132 / 17 |
| radiowóz, 128 | | 3 / 2, 1.56 h, 813 / 154 | 0 / 1, 1.53 h, 567 / 121 |
| stforek, 64 | 0 / 0, 0.73 h, 144 / 0 | 0 / 1, 0.52 h, 196 / 22 | 0 / 1, 0.45 h, 136 / 28 |
| stforek, 128 | | 0 / 0, 0.65 h, 144 / 14 | 0 / 0, 0.58 h, 78 / 5 |

Owijanie po upraszczaniu (na długich cięciwach QEM) wypadało gorzej: `7_st_planes45` przy 64 21–36 przebić. Podłoga kontaktu z odstępu do przeciwległego arkusza folii (oba arkusze cienkiej blachy schodzą najwyżej do odstępu 0.5–1 h) nic nie zmieniała i odpadła. Owijanie kosztuje: `7_st_planes45` (141 tys. trójkątów celu) 1.3–2.6 s przy 64 i 2.8 s przy 256 (dociąganie 0.1 s i 1.9 s), radiowóz 2.6 s przy 64, prawie cały czas to przeglądanie list kubełków.

GUI: `wrap` (domyślnie włączony) przy włączonym `pull`; info pokazuje załamania (`measureFolds`) i odległość wierzchołków od celu (`measureContact`).

## Kontrola siatki folii

Niezmienniki siatki, które mają pilnować każdej operacji na niej (`clearCheck`, `measureQuality`, `binFoil`, `intersectFoil`, `CheckStats`, flagi w `foilCheck`):
- Igły: jakość q = 4√3·pole / Σ l² (1 równoboczny, 0 zdegenerowany) poniżej 0.1; liczba i najgorsza jakość.
- Trójkąty odwrócone: zakładki siatki. Kierunek na zewnątrz, sumowany w trzech wierzchołkach trójkąta (jednostkowe kierunki pola i obsadzenia), dają dwa źródła: gradient d − s i obsadzenie błotka (`mudOutward`, gradient trójliniowej interpolacji: błotko 1, powietrze 0). Każde zawodzi gdzie indziej: pole nie wskazuje strony na ścianach wyrzeźbionych z rzutów (daleko od celu, d > s po obu stronach; długa rura 45° przy res 128: 385 fałszywych), obsadzenie przy krawędziach dociągniętej folii widzi powietrze z boku (34 fałszywe), a w głębi błotka go nie ma. Trójkąt jest odwrócony, gdy jest odwrócony względem obu tam, gdzie są określone. Test: icosfera na poziomie skinu z co dziesiątym trójkątem odwróconym daje dokładnie 128 = 128; długa rura z rzutów, z dociąganiem i bez: 0. Kierunek był wcześniej brany w środku trójkąta. Przy ostrej krawędzi celu i dociąganiu 0.1 h trójkąt wzdłuż krawędzi ścina narożnik jak faza: wierzchołki leżą na offsecie, ale środek wpada 0.16–0.5 h w cel, gdzie gradient odległości bez znaku wskazuje w głąb (antena przy 256, tol 64: 754 „odwróconych”, z czego 749 ze środkiem w celu i normalną na zewnątrz, przy 4 załamaniach > 90°; w wierzchołkach 2). Naprawa zwijała te krawędzie, a większy trójkąt głębiej ścinał narożnik.
- Samoprzecięcia: trójkąty w kubełkach 4³ komórek (listy we wspólnej tablicy `binTris`: zliczenie `countBins`, suma prefiksowa `scanBins`, wypełnienie `binFoil`; nadmiar ponad tablicę w `binOverflow`), w kubełku pary bez wspólnego wierzchołka, każdą parę liczy jeden kubełek (ten z rogiem przecięcia ich prostopadłościanów). Liczy się tylko przebicie właściwe (Möller 1997): każdy trójkąt ma wierzchołki po obu stronach płaszczyzny drugiego dalej niż 1e-4 długości krawędzi, a odcinki przecięcia nachodzą na siebie. Bez tego warunku płaskie ściany folii (wierzchołki z szumem f32) i trójkąty stykające się dawały tysiące fałszywych przecięć.

GUI liczy to po każdej budowie folii (panel: samoprzecięcia, odwrócone, igły, najgorsza jakość) i ma tryb wyświetlania folii `check`: przebicia czerwone, igły pomarańczowe, odwrócone fioletowe.

Test (`test/check.ts`): siatki z CPU liczone tym samym testem brute force: icosfera 0, dwie przenikające się icosfery (niesymetrycznie, bo lustrzane mają wspólne punkty) 78 = 78, icosfera z wierzchołkiem przepchniętym za przeciwną ścianę 10 = 10, pas trójkątów o znanej jakości: igły i najgorsza jakość jak na CPU. Folie z Surface Nets (sfera, sześcian, sklejone sfery, rura; res 64, 128; jednolite i adaptacyjne): bez przebić; odwrócone tylko w siatce adaptacyjnej sklejonych sfer (6 i 18, w rowku zapchanym naprawą) — otwarte.

Zakładki siatki adaptacyjnej: liść płaskiej ściany przy ostrej krawędzi łączył się trójkątem z liściem drugiej ściany na skos przez narożnik, przez drobny pasek wzdłuż krawędzi (antena przy 256: 137 odwróconych). Płaskość liczona na kostce powiększonej o komórkę z każdej strony usuwa je (antena i rura: 0), kosztem słabszego scalania: antena 3 262 → 11 179 wierzchołków, policjant przy 256 9 173 → 23 603 (jednolita 65 336). Wyrównanie 2:1 (`balanceLeaves`, `BALANCE_ROUNDS` rund) prawie nic tu nie zmieniało, ale zostaje.

## Odległość od celu do folii

Wierzchołki folii leżą na d = s, więc od strony folii wszystko wygląda dobrze; ile folia naprawdę odstaje, widać od strony celu. W odróżnieniu od `measureBurial` (do najbliższej komórki powietrza na kratce) to odległość do samej siatki folii, więc widzi cięciwy i grube liście siatki adaptacyjnej.

1. `clearGap`, `splatFoil`, `splatFoilNearest`: pole odległości od folii w pasie `reach() + 2h` wokół niej (`foilDist`) i id najbliższego trójkąta folii w komórce (`foilTri`), jak splat celu, przez dispatch indirect po trójkątach folii.
2. `measureGap`: każdy trójkąt celu bierze najgorszą odległość z próbek co 1/3 (narożniki, boki, środek) do trójkątów folii najbliższych ośmiu komórkom wokół próbki, dokładnie (punkt–trójkąt). Wynik w `targetGap` (f32 po id trójkąta celu), maksimum w `GapStats`, histogram ważony polem co 0.25 h do 8 h w `gapHistogram` (średnia z histogramu, bo pole × odległość małych trójkątów celu w stałym przecinku zaokrągla się do zera). Trójkąt z próbką poza pasem jest nieosiągnięty (−1): cel leży pod folią głębiej niż pas, np. w zapchanym rowku albo w wypełnionej wnęce.

Test (`test/gap.ts`): cel to sfera R = 0.5, folia to icosfera o wierzchołkach na R + s wgrana z CPU. Icosfera jest wypukła, więc odległość punktu wewnątrz od jej brzegu to minimum po płaszczyznach ścian i CPU liczy ją dokładnie. GPU zgadza się do 0.0003 h na maksimum, histogramy identyczne (W1 = 0), res 64–128, poziomy 2 i 3. Na folii z Surface Nets: sfera i sześcian, jednolita folia odstaje najwyżej o s + 0.13 h. Sklejone sfery: rowek zapchany naprawą, cel pod nim 6–8 h od folii, przy res 128 część trójkątów głębiej niż pas.

GUI liczy to po każdej budowie folii: panel pokazuje maksimum, średnią i liczbę trójkątów celu głębiej niż pas, tryb wyświetlania celu `gap` koloruje cel odległością ponad skin (`heat` od 0 do 4 h, głębiej niż pas fioletowo). Policjant przy res 128: maksimum 4.4 h pod połą płaszcza, średnia 0.88 h przy s = 0.6 h.

## Pokrycie folii

Odległość mówi, jak daleko folia leży od celu; pokrycie mówi, czy gęstość folii pasuje do celu. Każda próbka widocznego celu oddaje swoje pole najbliższemu trójkątowi folii, a pokrycie trójkąta to suma tego pola przez jego pole: rozciągnięcie rzutu folii na cel (najbliższy punkt).

- ≈ 1: trójkąt leży nad celem jak on sam (na wypukłości R mniej, (R / (R + s))², we wklęsłości więcej);
- ≫ 1: pod trójkątem jest więcej celu niż on: wypustka, zmarszczki, za rzadka folia (kandydat do podziału);
- ≈ 0: trójkąt rozpięty nad pustką albo nad celem zakrytym (próg widoczności z histogramu celu; bez analizy widoczność jest nieznana i liczy się cały cel).

1. `clearCover`, `clearFlips`, `linkEdges`, `linkTriangles`: zerowanie sum i sąsiedzi trójkąta przez krawędź (`triNeighbors`) z list krawędź → trójkąty.
2. `measureCover`: trójkąt celu dzieli się na n² trójkątów o boku najwyżej `COVER_STEP` · h (n ≤ `COVER_MAX_DIV`), środek każdego oddaje 1/n² pola najbliższemu trójkątowi folii (`foilCover`, stały przecinek 2^28). Najbliższy: kandydat z ośmiu komórek `foilTri` jak w `measureGap`, potem zejście po sąsiadach, dopóki któryś jest bliżej. Bez zejścia trójkąty mniejsze od komórki nigdy nie były najbliższe: jednolita folia anteny miała 49 % pola z pokryciem 0, z zejściem 0 %.
3. `finalizeCover`: pokrycie w miejscu sumy (bity f32) i histogram log₂ pokrycia na [−4, 4] ważony polem folii (`coverHistogram`).

Test (`test/cover.ts`): cel icosfera R = 0.5, folia ta sama siatka przeskalowana do R + s, więc każda ściana ma pokrycie (R / (R + s))²; GPU do 0.1 % na każdej ścianie, także dla drobnej folii (L5 przy res 64, trójkąty mniejsze od komórki). Zakryta połowa celu daje 0 na folii nad nią. Rzadka folia (L2) nad gęstym celem (L4): zgodność z CPU (te same próbki, dokładnie najbliższa ściana) do 0.05 % na ścianę. Płaszczyzna z dwóch dużych trójkątów pod drobną folią: pokrycie 1 na każdej ścianie. Zawsze Σ pokrycie · pole folii = pole widocznego celu.

GUI: tryb folii `cover` (niebieski mało celu, szary 1, czerwony dużo, skala log₂ ±4) i histogram w panelu info z udziałem pola folii poniżej ½ i powyżej 2. Przy res 256 antena: < ½ 0.5–0.8 %, > 2 0 %; policjant: < ½ 3.6 %, > 2 25–28 %; agent przy res 192: pokrycie 0 na 22 % pola folii.

## Odchyłka cięciw

Wierzchołki folii leżą na d = skin, ale trójkąty są cięciwami. Na wypukłości schodzą pod skin, a nad zapchanym rowkiem wychodzą ponad. Ta odchyłka jest kryterium adaptacji remeshu: tam, gdzie cięciwy trzymają poziom, siatka może być rzadka.

- `skinOffset(x)` (include `field`): d − skin w dowolnym punkcie, trójliniowo z `dist` w środkach komórek. Poza pasem splatu wynik jest nasycony do ±(skin + ramp + h): plus w powietrzu, minus w błotku.
- `measureChord`: jeden wątek na trójkąt, próbki barycentryczne co 1/6. Dla narożników, boków i wnętrza osobno: maksymalne przebicie (pod skin) i maksymalny odstęp (nad skin). `ChordStats` to bity f32 w `atomicMax`.

Test: folia to icosfera R + skin (+δ) poziomów 1–4 wgrana z CPU, cel to sfera R. GPU zgadza się z tą samą interpolacją na CPU do 0.004 h. Błąd samego pola względem odległości analitycznej to 0.004–0.009 h, a 0.028 h przy próbce 1.2 h od celu na res 64.

Siatka z Surface Nets przy res 64–128: sfera ≤ 0.02 h, sześcian do 0.12 h przebicia na zaokrąglonych krawędziach, dwie sklejone sfery do 0.41 h odstępu nad rowkiem zapchanym przez naprawę.

**Kolce z wierzchołków bez masy** (`settleHeld`, po owijaniu i drugi raz po upraszczaniu). Owijanie nie rusza wierzchołków bez masy (ściana z naprawy albo z wypełniania zakrytego, brak pewnego kierunku na zewnątrz, ściana wyrzeźbiona z rzutów), więc taki wierzchołek wśród owiniętych sąsiadów sterczał kolcem z trójkątami o małym pokryciu. Gdy co najmniej połowa sąsiadów ma masę, idzie w stronę najbliższego punktu celu (`nearestTargetPoint`, bo kubełki sięgają tylko 0.75 h) na medianę ich odległości od celu, najmniej offset i tylko bliżej: odcinek do najbliższego punktu leży w pustej kuli, więc nie przechodzi przez cel. Upraszczanie scala wierzchołki i zostawia nowe kolce, stąd drugi przebieg. Nadmiar odległości od celu nad medianą sąsiadów (p90): agent_f 0.73 → 0.03 h, civilian_f 0.64 → 0.02 h; przebić 0 przed i po, zakładek więcej (451 → 513, 365 → 485). Test (`engine/test/settle.ts`): na sferze po owijaniu wierzchołki bez masy podniesione o 1.5 h od celu wracają (p95 po wierzchołkach, mediana z 3 budów: odległość od mediany sąsiadów 0.004 h przy res 64 i 0 przy 128, w bok 0.16 h i 0; pojedyncze do 0.4 h w bok przy res 64, bo `nearestTargetPoint` bierze trójkąty najbliższe środkom komórek), a wierzchołek z sąsiadami bez masy zostaje.

## Rzut obrazu na folię

Tryb `sheet` w GUI maluje folię obrazem, z którego powstał model (ujęcie z przodu, `packages/assets`), a gdzie obraz nie sięga, teksturą Trellisa dopasowaną do jego barw (`sheetFit`). Rzut ma trzy źródła błędów: obraz jest zarejestrowany do celu, a folia leży nad celem; model Trellisa ma inne proporcje niż obraz; obraz ma inną głębokość niż model (pasmo włosów, którego model nie ma).

**Folia nad celem.** Piksel bierze punkt folii wzdłuż osi rzutu, a tam, gdzie piksel folii wypada poza wycinek (folia wystaje poza sylwetkę celu, na palcach sklejonych błotkiem grubiej), najbliższy punkt celu (`sheetSource`). Rzut wszędzie z najbliższego punktu celu rozmywał rysy: w oczodołach i przy nosie najbliższy punkt leży na grzbiecie obok. Maska wycinka nie jest zwężana (alfa ≥ 0.6 kryje): po szarym tle z BiRefNetem brzeg wycinka nie ma obwódki, a zwężenie o 0.005 zostawiało na rękach i dłoniach szary pas na ok. 10 % szerokości z każdej strony (punkt folii i najbliższy punkt celu poza wycinkiem). **Co widzi kamera rzutu.** Przy wgraniu arkusza renderer rysuje cel z kamery każdego rzutu do mapy głębi (`sheetSeen`, `depth32float`) w siatce samego obrazu (`sheetUv`, z perspektywą: w przycięcia (distance + z) / distance, więc głębokość zostaje liniowa), najwyżej 2048 px na dłuższym boku. Punkt folii (i punkt, którego piksel bierze) jest zasłonięty, gdy leży za widoczną powierzchnią celu w swoim pikselu dalej niż 2 h. Zwrócenie do kamery (`seenFacing`) to nachylenie tej mapy w skali folii: najmniejsze kwadraty przyrostu głębokości z próbek o ±h i ±2 h na obu osiach obrazu, bez próbek za skokiem głębi (nachylenie > 6) i poza celem; pokrycie rośnie od cos 0.25 do 0.5. Wcześniej zwrócenie szło z normalnej najbliższego punktu celu, a Trellis robi oczy jako głębokie doły z nawisem fałdy powieki i czarnym albedo: folia przykrywa dół i bierze właściwy piksel obrazu, ale najbliższy punkt celu leżał na ścianie albo pod nawisem, rampa gasiła rzut i wychodziły czarne plamy tekstury Trellisa (oczy agent_f z przodu i z boku, pod rondem civilian_f, pasmo przy berecie). Wygładzanie normalnych (40 rund uśredniania z sąsiadami) ich nie usuwało. Mapa widzi to, co kamera, więc doły i fałdy mniejsze od komórki znikają, a bok ręki zostaje ślizgowy. Test (`gui/test/sheetSeen.ts`, pokrycie z trybu `depth`): na sferze brzeg rzutu w r/R = 0.915 przy analitycznym √(1 − 0.375²) = 0.927; mała sfera przed dużą: punkty dużej sfery za małą w obrazie bez rzutu (9/9), poza nią z rzutem (9/9), oglądane z boku. Wgłębienie w sferze (płaskie dno 1.5–3 komórki, strome ściany) przechodziło już przed zmianą, więc nie odtwarza oka Trellisa.

**Ślizgowe boki.** Tam, gdzie piksel folii wypada poza wycinek i folia bierze piksel najbliższego punktu celu, zwrócenie to mniejsze z zwrócenia z mapy i zwrócenia normalnej folii. Na bokach rąk i płaszcza najbliższy punkt celu leży na sylwetce obrazu, a zwrócenie z mapy przy sylwetce wychodziło średnie (brak próbek po stronie tła), więc rzut rozciągał 1–2 piksele brzegu obrazu na cały ślizgowy pas folii (smugi jak mocne światła i cienie); na palcach folia patrzy w kamerę i rzut zostaje. Test głębi gaśnie przy zwróceniu od cos 0.4 do 0.2: głębia obrazu przy sylwetce jest rozmyta, a głębokość zmienia się o wiele na piksel, więc niezgodność skakała co wiersz obrazu (zęby). Przy wygaszaniu od 0.6 do 0.35 pas z testu `sheetDepth` na ślizgowych końcach wchodził do dopasowania barw (skala do 26 %).

**Szew barw na brzegu rzutu.** Jedno dopasowanie barw na całą teksturę Trellisa zostawia lokalne różnice tonu: na agentce skóra Trellisa pod uchem i na żuchwie (miejsca, których kamera obrazu nie widzi, między konturem policzka a włosami) wychodziła jaśniejsza i bardziej różowa niż skóra obrazu obok. Siatka 64³ wokół modelu: w punktach folii, które rzut pokrywa, różnica obraz − dopasowana tekstura (średnia w komórce), potem 24 rundy fali: pusta komórka z wypełnionym sąsiadem bierze średnią wypełnionych sąsiadów i odległość o krok większą, wypełniona uśrednia się z sąsiadami, komórki z pomiarem stałe. Folia dodaje różnicę do tekstury celu z zanikiem exp(−(kroki / 12)²), trójliniowo. Rozlewanie Jacobiego z zanikiem w całej siatce rozcieńczało różnicę pustymi komórkami powietrza (w komórce na brzegu rzutu zostawała ⅓). Test (`gui/test/sheetSeam.ts`): sfera, obraz w lewej połowie z czerwonym nalotem; skok R/G między punktem 50° (rzut) i 78° (tekstura) od przodu: bez szwu 0.168 / 0.135 (lewy / prawy brzeg), z szwem 0.034–0.046.

**Proporcje: wyrównanie obrazu siatką** (`assets/align.ts`, krok 8 łańcucha). Maska obrazu dostaje siatkę trójkątów (`assets/mesh2d.ts`, z salina: obrysy z bitmapy, Douglas–Peucker 0.75 px, siatka co 6 px, Delaunay), sylwetka celu jest rasteryzowana tą samą rejestracją co GUI (`registerSheet`, `sheetPixel`). PBD Gauss–Seidel, 800 iteracji: wierzchołki brzegu ciągnięte do celu z dopasowania w obie strony (wierzchołek do najbliższego punktu brzegu celu i punkt brzegu celu do najbliższego wierzchołka; sama pierwsza strona nie wydłużała palców), krawędzie trzymają długość, trójkąty pole. Odkształcona siatka z UV z pozycji przed odkształceniem wypieka obraz i głębię od nowa (`<model>_aligned.png`, `sheet.json` wskazuje na nie, oryginały w `alignedFrom`), GUI się nie zmienia. Pole celu poza obrazem: agent_f 7.7 → 1.2 %, technik 5.8 → 0.7 %, patrolman 7.4 → 1.1 %, civilian_f 5.0 → 1.0 %; obrazu poza celem 0.2–0.7 %; 2–5 trójkątów odwróconych na ok. 10 tys.; ok. 15 s z wypiekaniem obrazu 4020². Test (`assets/test/align.ts`): tożsamość rusza wierzchołki najwyżej o 0.77 px (tolerancja uproszczenia obrysu), dysk powiększony o 6 % rozciąga się ×1.056–1.058 w każdym pasie promienia, elipsa ×1.15 / ×0.95 i przesunięcie o 20 px zostawiają do 0.4 % pola poza siatką, bez odwróconych.

**Wnętrze: przepływ do tekstury celu** (`assets/align.ts`, `assets/flow.py`). Obrys nie mówi, gdzie na modelu kończy się mankiet: na agent_f Trellis ma go o ok. 1.5 szerokości palca dalej ku dłoni, z paskiem w innym miejscu, więc skóra z obrazu szła na rękaw. Tekstura Trellisa powstała z tego obrazu, więc jej barwy pokazują, gdzie co leży na modelu. `renderTexture` rysuje ją w rzucie arkusza (z-bufor na CPU), RAFT (torchvision, raft_large, GPU) liczy przepływ obrazu wypieczonego z bieżącej siatki do niej: oba na tym samym szarym tle, barwy tekstury przeniesione na barwy obrazu (średnia i odchylenie na kanał), przepływ w obie strony, ważny tam, gdzie wstecz wraca do 3 px. Trzy rundy: przepływ, potem ten sam PBD z wierzchołkami wnętrza ciągniętymi do punktu z przepływu (0.3 na iterację, tylko ważny), brzeg dalej do sylwetki. Przepływ przed PBD jest uśredniany z odbiciem względem osi symetrii sylwetki celu (kolumna największego pokrycia maski z odbiciem) i rozmywany gaussem 6 px ważonym ważnością (`regularizeFlow`): sam RAFT wyginał proste krawędzie (klamra paska) i rysy twarzy do rozmytej, krzywej tekstury Trellisa. Na osi składowa w bok znika, szum niesymetryczny spada. Przepływ resztkowy przez to rośnie (agent_f mediana 0.70 → 1.25 px), bo obraz mniej goni błędy tekstury; odwróconych 2–20 trójkątów (civilian_f najwięcej). Test: oś elipsy w kolumnie 300.5, pole symetryczne z szumem parzystym względem osi wraca do 2.5e-7 px, pole stałe po rozmyciu bez zmian. Przepływ do tekstury (mediana / p95 długości ważnego): agent_f 2.19 / 15.5 → 0.70 / 2.6 px, technik 1.36 / 3.8 → 0.78 / 2.0, patrolman 2.13 / 10.9 → 0.82 / 2.5, civilian_f 2.17 / 7.7 → 1.34 / 2.7; pole celu poza obrazem bez zmian (0.6–1.2 %), odwróconych 4–15 trójkątów na ok. 10 tys. (szum przepływu), ok. 40 s na postać. Twarz zostaje (tekstura ma tam rozmyte plamy, przepływ prawie zerowy). W pełnej rozdzielczości pracy (1024²; korelacja ok. 1 GB, przy braku pamięci GPU połowa) zamiast połowy: na teście pas przesunięty o 11.75 px przesuwa się o 10.4 px zamiast 8.6–9.4. Test (`assets/test/align.ts`): dysk ze wzorem i pasem, tekstura to ten sam obraz przesunięty gładkim polem 12 · exp(−(Δy / 80)²) w innych barwach i z miękkim brzegiem pasa; środek pasa ma wylądować w 1.5 px od oczekiwanego, obrys na celu. Na jednolitym dysku bez wzoru RAFT nie miał się czego trzymać (przy przesunięciu 0 dawał −0.8 px, a sam pas odpadał w teście zgodności).

**Perspektywa** (opcja, `assets/perspective.ts`). Depth Pro (`assets/depth-pro.py`, ~/Projects/laboratorium/ml-depth-pro, GPU, 20–30 s) szacuje kąt widzenia ujęcia: agent_f 19.3°, technik 24.6°. Odległość kamery i środek rzutu dopasowane do IoU sylwetek (start z osią na wysokości środka modelu) trafiają do `views[0].perspective`, a `sheetUv` skaluje wtedy jak distance / (distance − z). Technik: IoU 93.3 → 96.3 %, pole celu poza obrazem 5.7 → 2.8 %, po wyrównaniu 0.7 → 0.4 %; kąt z najlepszym IoU (25–30°) zgadza się z Depth Pro, na agent_f kąt nic nie zmienia. Twarz jest jednak gorsza niż ortograficznie (kontur nosa przesunięty: obraz z generatora ma w twarzy mniej perspektywy niż w skali postaci), więc domyślnie rzut jest ortograficzny.

**Poza z frontu** (GUI: `fit pose`, `fitSheetPose` w `gui/src/sheet.ts`). Obraz z generatora w trybie asset bywa ujęty z innej kamery niż płótno: na typewriterze Qwen patrzy z góry (widać trzy rzędy klawiszy, na płótnie pasek), a rejestracja z obwiedni bierze skalę z wysokości, więc cel wychodził szerszy od obrazu z obu stron. Rzut ma oś pionową `up` (`SheetView`, `sheetUv`, `SHEET_SEEN_VERTEX`, `seenFacing`, `sheetPixel`); bez pozy `up` = right × forward, czyli dawne Y świata. Dopasowanie na CPU, na celu (więc niezależnie od rozdzielczości folii): miękkie IoU (Σ min / Σ max po rozmyciu 3 × 3) sylwetki celu i maski wycinka (alfa ≥ 0.5, udział piksela). Przegląd pitch ±30° × yaw ±10° co 5° w siatce 256 px, w każdym punkcie skala, środek i roll z obwiedni i momentów sylwetki (pole, środek masy, oś główna), potem spadek po yaw, pitch, roll, skali i środku w siatce 512 px z krokami 2° / 1° / 2 % / 4 px malejącymi o połowę w 4 rundach. Sylwetka: przednie trójkąty wierszami (nawinięcie ze znaku objętości), piksele wierzchołków, domknięcie o piksel. Perspektywa z ogniskowej Depth Pro (`depth.focal` w `sheet.json`), odległość kamery focal / skala. Typewriter (3266², 293 tys. trójkątów, 8.8 s w bun): pitch 13.5°, yaw 1.0°, roll −0.3°, IoU 78.3 → 97.7 % (ortograficznie pitch 14.8°, 95.0 %). Pomiar przeglądu (`assets/test/_typewriterPose.ts`, IoU binarne): maksimum przy pitch 12.5–15°; ICP płaskorzeźby z metrycznej głębi Depth Pro (bez modelu) zbiega z każdego startu (0 / 15 / 30°) do pitch 12–13° i kamery 5.6–6.6 (dopasowanie: 6.5), ale sylwetka po ICP gorsza (70–76 %, Qwen ma inne proporcje niż model). Reszta głębi per piksel maleje monotonnie do 40°, W1 histogramów głębi wskazuje −5°, NCC gradientu tekstury i obrazu to szum (≤ 0.2): żadna z nich nie nadaje się do pozy. Sama obwiednia bez rollu dawała w przeglądzie miarę skaczącą między sąsiednimi kątami (bryła testu z rollem 1.5°: yaw ze złym znakiem). Test (`gui/test/sheetPose.ts`, bez GPU): bryła z prostopadłościanów bez symetrii, maska rasteryzowana w znanej pozie; ortograficznie (yaw −4, pitch 13, roll 1.5) i z perspektywą 20° (3, 13, −1) kąty do 0.5° i środek do 0.3 px, IoU 99.5 %; z przodu bez obrotu zostaje (do 0.13°). `depth-pro.py` zapisuje do `sheet.json` kąt widzenia, ogniskową i odległości skali uint16 (`fov`, `focal`, `near`, `far`).

**Głębia.** `assets/depth.ts` (Depth Anything V2 Small, ONNX przez transformers.js, CPU, 10 s, Apache-2.0) zapisuje głębię względną obrazu (`<obraz>_depth.bin`, uint16, wpis `depth` w `sheet.json`). Renderer dopasowuje w przestrzeni obrazu, na rzut i kafel (16 × 16 na obraz), d ≈ a · v + b: d to głębia widocznej powierzchni celu w pikselu (mapa `sheetSeen`), v głębia obrazu. Grupa 128 wątków na kafel: próbki co drugi piksel mapy w wycinku, bez brzegów sylwetki i skoków głębi, sumy w f32 i drzewo w pamięci grupy, potem 3 rundy z odpornym rozrzutem 1.4826 · mediana |reszt| (histogram w pamięci grupy) i próbkami w 2.5 takiego rozrzutu. Puste kafle biorą średnią sąsiadów, prosta w punkcie obrazu idzie dwuliniowo między środkami kafli, a rozrzut rzutu to mediana rozrzutów kafli. Rzut nie kryje, gdzie reszta przekracza 3 rozrzuty (najmniej 0.01), z największą resztą w promieniu 2 pikseli głębi obrazu (na brzegu niezgodnego pasa kolor i głębia mieszają się dwuliniowo); tryb folii `depth` pokazuje niezgodność w heat. Jedna prosta na postać zostawiała rozrzut 0.03–0.04 w gładkich pasach (klatka piersiowa dalej niż w modelu, ręce i nogi bliżej; Depth Pro tak samo), więc tolerancja wynosiła ok. 0.1 (12–15 h), a rondo kapelusza civilian_f z oczami z obrazu na brzegu (niezgodność ok. 0.05) przechodziło. Samo obniżenie tolerancji do 1 rozrzutu usuwało oczy z ronda, ale też obraz ze środka płaszcza (9–18 % pola). Odporny rozrzut jednej prostej ≈ zwykłe odchylenie i 0.1–0.9 % reszt ponad 3σ, więc to wygięcie, nie odstające. Na kaflach: rozrzut 0.0004 na teście, na postaciach ok. 0.006 (offline: civilian_f 0.0067, agent_f 0.0078 z interpolacją między kaflami), odrzucone 2–3.5 % widocznego pola: dolny brzeg ronda, włosy przy twarzy, brzegi klap i poły, czubki butów; płaszcz z przodu zostaje. Sumy atomowe w stałym przecinku przekrzywiały prostą o 2–3 % (zaokrąglenia gładkiej głębi się nie znoszą). Test (`gui/test/sheetDepth.ts`): sfera, głębia afiniczna: a i b każdego kafla do 0.07 % i 0.001; głębia wygięta o 0.05 · (r/R)² z pasem przez sferę bliżej o 0.04 i w magencie: pas odrzucony w 5/5 punktów, poza nim 0/20 ponad tolerancję, barwy jak bez pasa (bez głębi pas przesuwa je o 1.5).

## Głębia rzutu: znak, granica Z, większość trójkąta

**Niezgodność ze znakiem.** Tryb folii `depth` pokazuje niezgodność głębi rzutu ze znakiem (`depthColor`): czerwony obraz bliżej niż widoczna powierzchnia celu (pasmo włosów przed czołem), niebieski dalej (model ma coś przed obrazem, np. rondo niższe niż na obrazie), zielony zgodne, pełny kolor od 2 tolerancji. Test `gui/test/sheetDepth.ts`: pas bliżej o 0.04 wychodzi dodatni (+1.74 do +2.0), reszta sfery −0.66 do +0.12.

**Granica Z.** Punkt folii za pierwszą powierzchnią celu w swoim pikselu (`sheetHidden`) bierze rzut, jeśli głębokość jego najbliższego punktu celu zgadza się z głębią obrazu (prosta kafla, `sheetBehind`): pod rondem civilian_f obraz pokazuje twarz głębiej niż rondo modelu, więc twarz dostaje obraz, a rondo nie. Bez głębi obrazu taki punkt jest zasłonięty jak wcześniej. Test `gui/test/sheetSeen.ts` (mała sfera tylko w modelu przed dużą, głębia obrazu dużej sfery) **nie przechodzi**: w kaflu z przesłaniaczem dopasowanie prostej na GPU zostaje przekrzywione (a = −5 … −6.7 po rundzie 1 zamiast −2), choć ten sam algorytm na CPU w rundzie 1 wraca do a = −2. Kontrola (obraz z małą sferą: punkty za nią bez rzutu) przechodzi.

**Nachylenie kafla ku medianie.** Dopasowanie kafli idzie w dwóch przebiegach: drugi ściąga nachylenie ku medianie nachyleń dopasowanych kafli pierwszego, a = (cov + λ · a_med) / (var + λ), λ = 1e-4 (`SheetFit.depthSlope`). W kaflu, w którym głębia obrazu prawie się nie zmienia (twarz pod rondem, środek sfery), nachylenie było nieokreślone i kilkanaście procent próbek przesłaniacza przechylało prostą (a = −3.6 … −4.6 zamiast −2), z ściąganiem −2.4 … −2.5.

**Większość trójkąta.** Zgoda głębi i zasłaniania (`sheetAccept`) liczy się na trójkąt folii: średnia w 7 punktach ważona kryciem wycinka (`sheetTriAccept`), a folia, wypiekanie, dopasowanie barw i szew biorą decyzję trójkąta (`sheetMajority`, przejście 0.4–0.6). Folia jest rzadka, a granica niezgodności przecina trójkąty: dolna krawędź ronda modelu zostawiała w poprzek oczu pas tekstury Trellisa. Brzeg wycinka i zwrócenie zostają na piksel. Tryb `depth` zostaje na piksel (diagnostyka).

## Tekstura celu z rzutu wzdłuż osi

Poza rzutem obrazu folia brała teksturę Trellisa w najbliższym punkcie celu. Na wypukłościach pod folią (paski i kieszenie plecaka suit_m_1024) wiele punktów folii trafiało w ten sam grzbiet, a wklęsłości wypadały, więc detal się rozmazywał. Teraz cel jest rysowany z sześciu kamer ortograficznych wzdłuż ±x, ±y, ±z do map głębokości i UV tekstury (1536², `targetViewDepth`, `targetViewUv`, przy wgraniu tekstury), a piksel folii bierze UV z kamer zwróconych do jego normalnej (|cos| od 0.2, waga cos⁴), w których nie leży za widoczną powierzchnią dalej niż 2 h (`targetProjected`). Najbliższy punkt zostaje tam, gdzie żadna kamera nie widzi. Tak samo tryby `sheet` i `model`, wypiekanie, dopasowanie barw i szew. Test `gui/test/targetViews.ts` (walec z żebrami, czerwone grzbiety i niebieskie doliny, udział czerwieni z tyłu wobec analitycznego trafienia osi z) jest napisany, wyniku jeszcze nie ma: wcześniejsza wersja walca (długie trójkąty na całą wysokość) budowała folię ponad 20 min.

## Albedo i barwa obrazu rzutu

Ujęcia mają w prompcie płaskie światło, a mimo to zostaje w nich cieniowanie (fałdy płaszcza, cienie pod klapami i rondem, ciemniejszy dół płaszcza), a tekstura Trellisa, którą folia pokazuje poza rzutem, jest bez światła. Łańcuch assetu robi dwa kroki: albedo obrazu przed opisem rzutu (`albedo.py`, krok 6 `asset.ts`, `--albedo marigold` domyślnie, `hunyuan` albo `none`; opis rzutu, wyrównanie i GUI biorą obraz bez światła, głębia liczy się z obrazu ze światłem) i barwę z tekstury po wyrównaniu (`tone.ts`, ostatni krok `align.ts`).

**Przeniesienie ilorazu** (`assets/albedo.py`). Model liczy albedo w swojej siatce (Marigold 768, Hunyuan 512), a do obrazu w pełnej rozdzielczości idzie tylko iloraz jasności albedo / obraz: liniowo, rozmyty gaussem σ = 4 px siatki modelu w masce, o średnim logarytmie 0. Detal, szwy i wzory zostają z obrazu, barwa i ogólna jasność też: Marigold rozjaśnia o 3–5× i ciągnie ku niebieskiemu, a iloraz liczony na kanał gasił czerwoną opaskę agentki i szarzył skórę. Przy σ = 1.5 przechodziła blada, pusta twarz z Marigolda (jasne plamy w oczach), a przy σ = 8 zostają fałdy (rozrzut do Trellisa na patrolmanie 0.086 → 0.176).

**Test** (`assets/test/albedo.ts`): sfera z pionowymi pasami w dwóch barwach, światło Lamberta z otoczeniem 0.35. β to nachylenie log(wynik / albedo) względem log L wewnątrz pasów: obraz 1.001, tożsamość 1.001, wyrocznia (prawdziwe albedo w siatce modelu) 0.010 przy rozrzucie 0.007. Modele, mediana z 3 seedów:

| model | β | rozrzut | kontrast pasów |
|---|---|---|---|
| Marigold IID appearance v1-1 | −0.002 | 0.023 | ×0.88 |
| Hunyuan3D-2 delight | −0.054 | 0.077 | ×1.79 |
| Marigold IID lighting v1-1 | 0.029 | 0.025 | ×1.18 |

Hunyuan rozjaśnia ciemne barwy prawie dwukrotnie, tak jak Trellis zamieniał granat w morski. Marigold lighting na patrolmanie daje kanał R × 0.04 (granat na czerwono), więc odpada.

**Postacie** (`assets/albedo-compare.ts`). Odniesieniem jest tekstura Trellisa w rzucie arkusza, a miarą odporny rozrzut log-ilorazu jasności obraz / tekstura (gauss 8 px siatki 1024, maska zwężona o 6 px):

| | agent_f | civilian_f | patrolman | agentka |
|---|---|---|---|---|
| obraz | 0.387 | 0.452 | 0.581 | 0.310 |
| Hunyuan | 0.252 | 0.201 | 0.280 | 0.272 |
| Marigold | 0.252 | 0.106 | 0.100 | 0.102 |

Miara nagradza też zgodność z uprzedzeniami Trellisa. Na oko Hunyuan zmienia obraz mało, a Marigold wyraźnie zdejmuje cienie fałd i klap. Przepływ resztkowy wyrównania obrazu z Marigolda (mediana / p95): agent_f 1.39 / 2.71 px, civilian_f 1.49 / 2.95, patrolman 0.70 / 2.05, agentka 1.73 / 9.66, przy 11–42 odwróconych trójkątach.

Wagi: `~/Models/marigold` (Open RAIL++-M) i `~/Models/hunyuan3d-delight` (Tencent Hunyuan 3D 2.0 Community License, terytorium bez UE). UniRelight (Cosmos 7B) nie mieści się w 12 GB, a IC-Light prześwietla obraz i nie daje albedo. Edycja qwen-image-2.1 z promptem „unlit albedo” trzyma kadr (IoU sylwetek 0.985, środek o 0.6 px), ale rysuje płaską, kreskówkową postać (granat patrolmana na średni niebieski, uproszczona twarz) i trwa ok. 7 min na obraz 1024² wobec 20 s Marigolda.

**Barwa z tekstury** (`assets/tone.ts`). Na wypieczonym, wyrównanym obrazie niskie częstotliwości OKLab (L, a i b, gauss σ = 9.5 px siatki 1024) zastępują niskie częstotliwości tekstury Trellisa w tym samym rzucie (`renderTexture`), ważone pokryciem wnętrza teksturą (pełne od połowy pokrycia); wysokie zostają z obrazu. Ton obrazu zgadza się wtedy z teksturą przy brzegu rzutu, a resztka cieniowania znika. Samo L zostawiało szew w odcieniu (Trellis ma skórę bardziej różową), a podmiana tylko L lub z rozmyciem 24 px wypadała słabiej (próby `okl_lowT8`, `lowT24`, `lowT8ab` na agent_f i civilian_f). Brzeg: piksele z alfą < 0.98 mają w barwie tło (szare z BiRefNetu, a po `bake` to, co leżało pod przezroczystymi pikselami), a GUI kryje rzutem od alfy 0.6, więc rozciągały się na ślizgowych bokach w jasne pasma. Biorą barwę wnętrza obok (gauss 2 px siatki) i to samo przesunięcie, które obejmuje cały brzeg. Średnie przesunięcie OKLab: agent_f 0.059, patrolman 0.049, civilian_f 0.043, agentka 0.021. Test (`assets/test/tone.ts`): dysk 2048² z gradientem cieniowania ±0.12 L, szachownicą ±0.04 L o boku 4 px i brzegiem zmieszanym z szarym tłem, tekstura jednolita w innym tonie. Niskie częstotliwości w r < 0.8 R różnią się od tekstury najwyżej o 0.0022 / 0.0011 / 0.0015 (L / a / b; obraz 0.165 / 0.031 / 0.030), szachownica zostaje (0.0400 → 0.0400), brzeg kryjący jest w 0.016 OKLab od tekstury (obraz 0.228). Błędy tekstury przechodzą do obrazu: ciemny pas w dole płaszcza agent_f jest z Trellisa.

## Stan na 2026-10-11

- Build artefaktu i typecheck przechodzą.
- `test/mud.ts` przechodzi na GPU: `nix develop -c /run/current-system/sw/bin/bun ./test/mud.ts` w `packages/engine`. Bun 1.3.13 z flake'a pada segfaultem w Dawnie, więc trzeba systemowego 1.4.2. Instancja Dawna musi zostać osiągalna (`navigator.gpu`), inaczej proces kończy się `std::system_error: Invalid argument`.
- Błąd przy skin/h ≥ 2.3 (sfera r=0.5 i sześcian a=1): objętość ≤ 0.03 %, pole sześcianu ≤ 0.13 %. Pole sfery ma stałe +0.83 % niezależnie od res, do wyjaśnienia.
- `test/mesh.ts` przechodzi (sfera r=0.5 i sześcian a=1, res 64–128, skin/h 1.1–5.5): χ = 2, F = 2V − 4, zero krawędzi nierozmaitościowych, otwartych quadów i przepełnień, topologia powtarzalna. Pole siatki: sfera −0.02 % przy res 128, sześcian −0.15 %. Objętość ≤ 0.14 %. Budowa siatki przy res 128 zajmuje ok. 0.36 ms.
- Pole siatki sfery z tego samego pola zgadza się ze Steinerem do −0.02 %, a `measureMud` daje +0.83 %. Błąd siedzi więc w estymatorze Σ|∇ρ|·h², nie w polu. Hipoteza: estymator zależy od orientacji powierzchni względem kratki (sześcian osiowy wychodzi czysto).
- `test/mesh.ts` obejmuje też dwie sfery: sklejone, rozdzielone i 4 przerwy wokół progu 2·skin, gdzie bez naprawy powstawały szachownice. Wszystkie przypadki dają rozmaitość (0 krawędzi nierozmaitościowych, 2E = 3F) z tą samą topologią w każdej próbie. Kule rozdzielone o ok. 1 komórkę skleja naprawa (χ = 2 zamiast 4). Pole sklejonych sfer jest o ok. 1 % niższe niż suma kul, bo naprawa zapycha rowek między nimi. Objętość ≤ 0.14 %.
- `stforek/7_stforek_0.glb` przy res 128 i skin 0.03: przed naprawą 4 krawędzie nierozmaitościowe, po naprawie 0 (16 napraw, χ = 2).
- `test/burial.ts` przechodzi, a `test/mesh.ts` ma przypadki ze skinem poniżej h/2: folia jest szczelna (χ = 2), sfera zgadza się ze Steinerem dla 0.6 h do 0.13 %.
- `test/chord.ts` przechodzi. Odchyłkę cięciw mierzy `measureChord` (sekcja wyżej).
- GUI buduje folię po wczytaniu modelu i pokazuje ją półprzezroczyście z polem i objętością (`docs/gui.md`).
- CSR sąsiedztwa (`adjacency`, `vertEdges`) buduje się po każdej siatce folii (sekcja Dociąganie folii do celu); korzysta z niego pętla Jacobiego owijania.
- `test/wrap.ts` przechodzi (sekcja Owijanie), pozostałe testy silnika też.
- `gui/test/sheetFit.ts`, `gui/test/sheetDepth.ts`, `gui/test/render.ts` i `assets/test/align.ts` przechodzą (sekcja Rzut obrazu na folię).

## Eksport GLB z teksturą

Przycisk `glb` w GUI: siatka folii z GPU (jak OBJ), atlas UV z xatlas-wasm (`gui/src/atlas.ts`, z `shrinkrwap/packages/app/src/geometry/uvAtlas.ts`: pierwszy przebieg tnie na wyspy, `mergeSmallCharts` dokleja wyspy poniżej 10 trójkątów do sąsiada o najdłuższej wspólnej krawędzi, rozkładając trójkąty przez krawędź, chyba że któryś się odwraca, rozciąga ponad 2× albo nachodzi na wyspę; drugi przebieg pakuje gotowe wyspy z bisekcją największej gęstości, która mieści się w jednym atlasie 2048². Na foliach z `issues/` wysp 168 → 122 (agentka), 187 → 137 (agent_f), 88 → 57 (patrolman), poniżej 10 trójkątów 65 → 16, 64 → 21, 44 → 9, pokrycie atlasu 58 → 55 %, 58 → 57 %, 55 → 47 %. Trójkąt i atlasu to trójkąt i folii w obu przebiegach, sprawdzone do 6·10⁻⁸ na pozycjach, bo wypiekanie bierze po nim zgodę głębi trójkąta), barwy wypieczone na GPU: siatka atlasu rysowana w przestrzeni UV, a fragment liczy kolor tym samym kodem co tryb folii `sheet` (rzut, test głębi, szew, tekstura celu poza rzutem; `Renderer.bake`). Wyspy poszerzone o 8 tekseli (`padAtlas`), PNG, GLB z jedną siatką i materiałem (`gui/src/glbExport.ts`). Agentka: folia 8 247 wierzchołków, atlas 10 938 wierzchołków, pokrycie 57 %, xatlas 6.3 s, wypiekanie 0.12 s, poszerzenie 1.5 s, PNG 1.9 s, plik 4.3 MB. Folia bez celu pod spodem (błotko w szczelinach) dostaje szarość. Test (`gui/test/bake.ts`): sfera z rzutem w barwach tekstury celu, GLB czytany z powrotem loaderem GUI: barwa w UV wierzchołków różni się od T(v) o medianę 0.001 i p95 0.0025, UV w [0, 1].

## Następne kroki

1. Punkty obserwacji zamiast rzutów: środki największych pustych kul (oś przyśrodkowa wolnej przestrzeni) rozglądają się wokół, żeby zobaczyć przerwy między palcami; komórki, których żaden punkt nie widzi, stają się ścianą floodu.
2. Uchwyty z częściowego wypełniania (rewolwer χ −6 przy progu 0.9): mostki nad szczelinami z tunelami pod spodem. Do zmierzenia, czy tunele są cienkie (wtedy domknąć je naprawą albo progiem otoczenia) czy to rzeczywiste przejścia.
3. Miejsca zakopane mimo s na podłodze wskazują, gdzie potrzebna jest gęstsza kratka (bloki).
4. Remesh dalej: podział krawędzi tam, gdzie pokrycie ≫ 1; dopisuje na końcu buforów, bez kompaktowania.
5. Symetria: kanoniczny układ assetu (góra, lewo–prawo, przód–tył) i symetryczne wyniki (uśrednianie z lustrem, remes połowy).
6. Sprawdzić hipotezę o +0.83 % w `measureMud` na sześcianie obróconym względem kratki.
7. Owijanie: koszt (kubełki celu 1 komórka zamiast 2, mniej podstepów albo Chebyshev z ω > 1 po pomiarze zbieżności), dokładny `nearestOnTarget` w dociąganiu, `pushChords` i kontroli odstępu QEM (te same błędy przy trójkątach celu mniejszych od komórki), wierzchołki bez masy przy ścianach z naprawy (stopnie 0.35 h), potem model wzrostu.
8. Głębia rzutu: dopasowanie kafla na GPU nie prostuje prostej po odrzuceniu próbek przesłaniacza (test granicy Z w `sheetSeen`, na CPU ten sam algorytm działa); `targetViews` do uruchomienia; krok barwy z tekstury bierze z Trellisa też odcień (garnitur suit_m grafitowy na obrazie wychodzi granatowy), do rozważenia samo L albo a, b z mniejszą wagą. Owijanie przy res ≤ 32 na gęstych celach kosztuje sekundy (weave 94 tys. trójkątów: 7.3 s przy 16, kilka wątków przegląda listy kubełków po dziesiątki tysięcy trójkątów), co w przeglądarce zabija GPU; przy res ≥ 128 0.5 s.
9. Rzeźbienie liniami: `dig` dokłada załamań wokół prętów skirt mimo wygładzania (732 wobec 316 bez kopania); linie liczyć raz na model i rozdzielczość (przy zmianie tol, naprawy itp. brać gotowe powietrze); naprawa błotka w GUI ma najwyżej 4 przebiegi (`REPAIR_PASSES`), a 7_st_planes13 przy floodzie potrzebuje 5–10, pomysł: zatrzymywać przebiegi na GPU. Rzut obrazu: szew barw na brzegu rzutu (różnica obrazu i dopasowanej tekstury Trellisa przy brzegu rozlana na teksturę); kafel głębi wchłania niezgodność większą od siebie (rondo szersze niż kafel by przeszło); przepływ do tekstury zostawia kilka odwróconych trójkątów (wygładzić przepływ albo odrzucać ruch, który odwraca trójkąt).

## Pomysł na później: wzrost zamiast remeshu

Trójkąt folii dostaje docelową powierzchnię `A0` sterowaną tym, ile powierzchni celu przykrywa (`A_cov`):
- **Przydział od strony celu:** próbka celu oddaje swoje `dA` najbliższemu trójkątowi folii. Suma przydziałów = powierzchnia celu.
- **Skalowanie kształtu:** cały kształt spoczynkowy skaluje się izotropowo, żeby nie robić igieł.
- **Tempo:** `A0` rośnie powoli i z limitem.
- **Podział:** 1→4, gdy `A0` przekroczy 4× rozmiar bazowy. Kolaps tylko jako cofnięcie podziału.

Warunki konieczne, zmierzone na starym projekcie:
- **Sam wzrost nie wciąga folii do wnęki.** Attraction do najbliższego punktu ciągnie w bok (skirt: wierzchołki namiotu 24–47 skinów od celu). Potrzebna jest siła od przypisanych próbek celu.
- **Ukryta powierzchnia nie może karmić wzrostu.** Bez maski zewnętrzności (tu: błotko) folia rośnie pod płaszcz.
- **Kolizje folia×folia nie zatrzymają wzrostu.** Szczeliny węższe niż grubość folii muszą wypaść z przydziału, a `A0/A_init` potrzebuje twardego limitu.

## Nauczki ze starego projektu

- **Miary od strony folii są ślepe na mostki** (`contactDist`, „okrycie 100%” przy 45% nieowiniętego celu). Owinięcie mierzy się od strony celu.
- **Jeden przebieg to nie pomiar.** Potrzebne N ≥ 3 i mediana.
- **Stały procent zawsze coś oznaczy.** Progi muszą być względne albo kwantylowe i zestawione z losowym null modelem.
- **Nawinięcie trójkątów celu ustawia znak kontaktu.** Proceduralne modele miały kiedyś odwrócone nawoje i zaślepki.
- **Midpoint wstawiony w głąb pola przebija drugi arkusz folii.**
- **Przecięcia folia×folia idą za igłami, nie za liczbą operacji.**
- **Skin skaluje się z krawędzią siatki.** Przy niskiej rozdzielczości kontakt musi być proporcjonalnie grubszy.
- **Sondy WebGPU nie wolno puszczać, gdy aplikacja jest otwarta.** GPU jest współdzielone.
