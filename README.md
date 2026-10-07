# shrinkwrap2

Folia owijająca model 3D: XPBD na WebGPU, od zera. Poprzedni projekt (`~/Projects/shrinkrwap`) jest biblioteką shaderów, pomysłów i nauczek, a nie bazą kodu. Bierzemy z niego pojedyncze funkcje, gdy są potrzebne, i od razu je okrajamy.

## Zasady

1. **CPU nie zna siatki.** CPU alokuje bufory, wpisuje parametry (`Frame`, `Grid`, harmonogram ω) i odpala dispatche. Topologia, pozycje, krawędzie i sąsiedztwo żyją wyłącznie na GPU. Readback służy tylko do pomiaru (`Stats`, `MudStats`).
2. **Najpierw fizyka, potem zmiany siatki.** Remesh wraca dopiero, gdy fizyka na stałej topologii jest czysta i zmierzona.
3. **Niezmienniki zamiast reguł.** Siatka jest rozmaitością i nie ma samoprzecięć. Każda przyszła operacja na siatce jest sprawdzana lokalnie przed commitem. Stary remesher zarósł regułami i to była ta zła ściana.
4. **Pomiar przed architekturą.** Każda nowa wielkość dostaje test na kształcie z wynikiem analitycznym, zanim cokolwiek na niej zbudujemy.
5. **Schema bez komentarzy.** `packages/schema/src/schema.ts` to czysty layout danych.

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
| `packages/engine/test/mud.ts` | walidacja pomiaru powierzchni na sferze i sześcianie |
| `packages/gui` | nowe GUI (Vue), zakres w [docs/gui.md](docs/gui.md) |

Nowy shader wymaga trzech zmian: plik `.wgsl`, nazwa w `SHADER_NAMES` i wpis w `programs` w `definition.ts`.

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

ω i γ siedzą w uniformie `iteration` z dynamic offset (stride 256), jeden rekord na iterację. Harmonogram liczy `chebyshevOmegas({ iterations, rho, delay })`: przez `delay` iteracji ω = 1, potem rekurencja Wanga.

Ryzyka do zmierzenia:
- ρ zależy od rozdzielczości i topologii; po zmianie topologii harmonogram trzeba zresetować,
- kontakty trzymamy poza pętlą Chebysheva,
- XPBD z miękkimi więzami nie ma gwarancji zbieżności przy tej ekstrapolacji.

## Powierzchnia celu: błotko

Model trzeba otaplać w błotku i zapchać mu dziurki. To, co powstanie, traktujemy jak siatkę gęstości.

1. `clearGrid`: `dist = ∞`, `air = 0`
2. `splatDistance`: jeden wątek na trójkąt celu; dokładna odległość do środków komórek w AABB + (skin + rampa), `atomicMin` na bitach f32. Pole istnieje tylko w pasie przy powierzchni.
3. `seedAir` i `floodAxis`: powietrze startuje z brzegu siatki przez komórki z `d > skin`. Jeden wątek obsługuje linię tam i z powrotem, osie X/Y/Z na zmianę, a rundy idą do `floodChanges == 0`. To, czego powietrze nie dosięgnie, jest błotkiem: wnętrze, kieszenie i szczeliny węższe niż 2·skin.
4. `measureMud`: ρ = rampa z dystansu (szerokość `ramp` = 2h) tylko na granicy błotka i powietrza, poza nią 0 albo 1. Powierzchnia to Σ|∇ρ|·h², objętość to Σρ·h³. `finalizeMud` redukuje wynik do `MudStats`.

Wartość referencyjna to Steiner dla wielościanu: `A(s) = A + s·Σ l·θ + 4πs²`, dla sześcianu `6a² + 6πa·s + 4πs²`. `A(skin)` posłuży później jako niezmiennik modelu wzrostu: Σ A0 folii → A(skin).

Ograniczenie: `splatDistance` przechodzi po całym AABB trójkąta, więc duże trójkąty kosztują dużo. Trójkąty z Trellisa są małe. W teście ściany sześcianu są podzielone.

## Stan na 2026-10-07

- Build artefaktu i typecheck przechodzą.
- **Nic nie było jeszcze uruchomione na GPU.** Ani kompilacja WGSL na urządzeniu, ani `test/mud.ts`.
  - Poza devshellem Dawn (`webgpu` 0.4.0) nie ma `libvulkan.so.1`.
  - W `nix develop` bun 1.3.13 z flake'a pada segfaultem przy ładowaniu Dawna.
  - Do sprawdzenia: systemowy bun 1.4.2 z `LD_LIBRARY_PATH` i `VK_ICD_FILENAMES=/run/opengl-driver/share/vulkan/icd.d/nvidia_icd.json` z devshella. Alternatywa: Deno, jak w krystalu.
- Krawędzi i CSR jeszcze nikt nie buduje, więc pętla Jacobiego nie ma danych.

## Następne kroki

1. Uruchomić `test/mud.ts`. Tabela błędu pola i objętości w funkcji res (64/128/192) i skin/h.
2. Siatka startowa na GPU: Surface Nets z pola błotka (stare `buildCageVertices`, `buildCageTriangles`, okrojone), potem krawędzie z trójkątów (klucz (min, max), sort, deduplikacja), potem CSR sąsiedztwa (walencja, prefix sum, wypełnienie).
3. Test zbieżności: rezyduum w funkcji iteracji dla Jacobiego, Jacobiego z Chebyshevem (kilka ρ) i Gauss-Seidela ze starego projektu.
4. Kontakt z celem (okrojony `solveUdfCollision`) i folia×folia.
5. Model wzrostu: A0 trójkąta sterowane przydziałem A_cov od strony celu (opis niżej).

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
