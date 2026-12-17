# GUI

Pakiet `gui`: Vue + Vite. Źródło pomysłów: `shrinkrwap/packages/app/src`.

## Stan

```sh
bun run --cwd packages/gui models:shapes # sfera, sześcian, rura, dwie sfery z testów silnika → generated/shapes
bun run --cwd packages/gui models:link   # katalog modeli → public/models.json (symlinki, poza repo)
bun run --cwd packages/gui dev           # http://localhost:5191
nix develop -c /run/current-system/sw/bin/bun packages/gui/test/render.ts   # renderer bez przeglądarki
```

- Model celu z listy albo z pliku `.glb` lub `.ply`: przycisk importu albo upuszczenie pliku w dowolnym miejscu strony (nasłuch na `window`, ramka „drop to load”); bez modelu środek ekranu mówi, co zrobić. Loader bierze pozycje i indeksy (z PLY także kolory wierzchołków), normalizuje do [-1, 1]³ i wpisuje je wprost do `targetVerts` i `targetTris` silnika.
- PLY z TRELLIS-a to surowa siatka sprzed decymacji: 5–15× gęstsza niż GLB, z kolorami wierzchołków, ale z gorszą topologią (patrz `bun run --cwd packages/gui models:measure`). Limity celu (`MAX_TARGET_TRIS` = 16.7M) mieszczą największy plik z katalogu (`crates`, 13.9M ścian). Kolory leżą w osobnym buforze renderera, a siatka krawędzi wygasa na trójkątach mniejszych niż kilka pikseli.
- Renderer to osobny silnik sandblastera w GUI. Adoptuje bufory celu i `params` z silnika (ten sam `GPUBuffer`) i rysuje przez vertex pulling, bez kopii geometrii.
- Wygląd: GLB z teksturą base color (UV + obraz webp, dekoduje przeglądarka; tekstura renderera zmienia rozmiar z modelem), PLY z kolorami wierzchołków, reszta szara. Bez mipmap, więc z daleka tekstura migocze.
- Model kontrolek (`src/ui.ts`): jeden stan widoku (`View`: aktywny obiekt, tryb zaznaczania, tryb wyświetlania celu i folii) plus zaznaczenie, i tabela akcji `{ id, label, key, run }`. Przycisk w nagłówku i skrót wołają tę samą akcję, a panel pomocy powstaje z tabeli. Nowa funkcja to nowa akcja albo nowy tryb wyświetlania, a nie checkbox czy litera obsłużona osobno.
- `?dev` w adresie odsłania warsztat: katalog modeli, ustawienia `advanced`, tryby zaznaczania, tryby wyświetlania diagnostyczne (`visibility`, `gap`, `depth`, `check`, `cover`) i statystyki w panelu informacji. Bez niego GUI jest wersją dla użytkownika: wczytanie pliku, kilka ustawień, eksport.
- Panele: po prawej informacje: `target` (plik, wierzchołki, trójkąty) i `foil` (wierzchołki, trójkąty, ile razy mniej trójkątów niż cel), liczby z separatorem tysięcy, z przyciskiem `?` w rogu, który otwiera skróty w osobnym okienku pod spodem. Po lewej etapy od góry do dołu, etap bez wejścia przygaszony: `1 · model` (import, z `?dev` także wybór modelu, stan wczytania), `2 · foil` (ustawienia budowy i `build`, pasek i czas w trakcie budowy, czas ostatniej) i `3 · export` (aktywny przy aktualnej folii; postęp eksportu GLB pod przyciskami), eksport folii: `obj` (pozycje, normalne wierzchołków ważone polem, trójkąty; plik `<model>-foil.obj`) i `glb` (folia z teksturą, plik `<model>-foil.glb`: atlas UV z xatlas-wasm, `src/atlas.ts`, bok 2048; barwy wypieczone w przestrzeni UV tym samym kodem co tryb `sheet`, `Renderer.bake`, bez arkusza tekstura celu, bez niej szarość; wyspy poszerzone o 8 tekseli; PNG z przeglądarki; test `test/bake.ts`)), informacje w prawym górnym (stan, symetria i histogram celu, statystyki folii z wartościami kontroli w kolorach mapy `check` i histogramem pokrycia, zaznaczenie, błędy; bez `?dev` tylko liczby wierzchołków i trójkątów, problemy i błędy); skróty pod przyciskiem `?` (klawisz `?`).
- Nagłówek jak w Blenderze: obiekt `target` / `foil` (Tab), tryb zaznaczania wierzchołek / krawędź / ściana (1/2/3, ikony) i tryb wyświetlania aktywnego obiektu. Cel: `appearance`, `gray`, `visibility`, `gap` (odległość od celu do folii ponad skin), `hidden`. Folia: `glass`, `solid`, `sheet` (tylko z arkuszem), `depth` (niezgodność głębi rzutu ze znakiem: czerwony obraz bliżej niż cel, niebieski dalej, zielony zgodne; tylko z arkuszem z głębią), `model` (tekstura celu w najbliższym punkcie, bez arkusza), `check` (przebicia, igły, odwrócone), `cover` (pole widocznego celu pod trójkątem / jego pole, log₂: niebieski mało, szary 1, czerwony dużo), `hidden`.
- Ustawienia budowy folii są w etapie `2 · foil`; na wierzchu res, pull (`offset`), tol (`simplify hidden`) i cut z mirror, reszta w `advanced` (z `?dev`): res (domyślnie 256, najdrobniejsza kratka), błotko (`mud`: flood albo rzeźbienie z rzutów, domyślnie rzeźbienie; przy rzeźbieniu `probes`: sondy przy celu i `coarse`: szablon zgrubny, oba domyślnie włączone), siatka (`mesh`: jednolita albo adaptacyjna, domyślnie adaptacyjna), kolaps krótkich krawędzi (`collapse`), dociąganie do celu (`pull` w % rozmiaru modelu, domyślnie 0 %; `edge` domyślnie wyłączone, `strain` domyślnie włączone) owijaniem (`wrap`, domyślnie włączone) albo krokiem do najbliższego punktu z relaksacją styczną (`relax`) i flipami krawędzi (`flip`), upraszczanie QEM (`simplify`) i naprawa przecięć kolapsem krawędzi (`repair`), obie domyślnie włączone, tolerancja płaskości scalania i QEM (`tol` w % rozmiaru modelu, domyślnie 0 %) oraz płaszczyzna odcięcia (`cut`: strona odcięta i suwak położenia, podgląd płaszczyzny do czasu budowy, `mirror`: druga połowa folii z odbicia dociągniętej, `lid` przy błotku flood: flood nie wchodzi od strony odciętej; README: Płaszczyzna odcięcia), a przy obu rodzajach błotka zamykanie tuneli (`tunnels`: przeloty węższe niż W h zatyka błotko bez nowych uchwytów; README: Zamykanie tuneli; info pokazuje kawałki folii i genus). Gałki tylko zmieniają ustawienia: folię buduje przycisk `build` pod ustawieniami (klawisz `b`), podświetlony, gdy ustawienia różnią się od zbudowanej folii lub gdy model nie ma jeszcze folii. Budowa idzie etapami (pole odległości, błotko, siatka, owijanie, upraszczanie, naprawa, pomiary), każdy osobnym submitem; długie pętle kawałkami, których długość dobiera zmierzony czas pierwszej rundy, tak żeby submit trwał ok. 100 ms (`SUBMIT_MS`): przeglądarka zabija GPU po kilku sekundach jednego submitu, a między submitami maluje klatki. Pod przyciskiem nazwa etapu, runda i czas. Utrata urządzenia daje komunikat o przeładowaniu strony.
- Do zbudowania folii nowego modelu widać sam cel (`appearance`; bufory folii trzymają jeszcze poprzednią), a zmiana modelu w trakcie budowy czeka na jej koniec. Po zbudowaniu aktywna jest folia, cel jest ukryty, a folia w trybie `sheet`, bez arkusza `model` (z teksturą), bez niej `solid`. Silnik i jego testy mają własne ustawienia domyślne.
- Lewy przycisk obraca, kółko przybliża, `r` resetuje kamerę. Gizmo osi w prawym dolnym rogu: klik w oś ustawia widok wzdłuż niej.
- Pick to osobny przebieg na żądanie, tylko dla aktywnego obiektu: cel `rgba32uint` z 1-based id pod kursorem i `rgba16float` z punktem świata. Klik czyta po jednym pikselu z obu. Przy aktywnym celu klik przechodzi przez folię, przy aktywnej folii trafia ją; ukrytego obiektu nie da się zaznaczyć.
  - Lewy klik zaznacza w trybie 1/2/3 i wpisuje id do `params.selectedVertices`. `RenderCamera.activeObject` mówi shaderowi, który obiekt je podświetla (wspólna funkcja `highlight`, z barycentryków). Zmiana obiektu, trybu, modelu albo nowa folia czyści zaznaczenie.
  - Prawy klik centruje kamerę na trafionym punkcie aktywnego obiektu.
- Folia: na żądanie `buildFoil(res)` buduje błotko na GPU (5 × seed i 8 rund floodu, między nimi 4 naprawy konfiguracji krytycznych) i siatkę Surface Nets. Panel pokazuje V, F, χ, pole i objętość folii, liczbę napraw błotka, h oraz ostrzeżenia. Skinu nie ma w HUD: engine bierze podłogę 0.6 h. Widoczność celu liczy się raz po zmianie modelu; tryb `visibility` celu koloruje nią cel i pokazuje histogram widoczności ważony polem (skala logarytmiczna), który jest suwakiem progu (domyślnie 0.01, dolny 1 % skali): przeciągnięcie zmienia `Params.visibilityThreshold` bez przebudowy, a podpis podaje procent pola celu poniżej progu.
- Paleta (`src/palette.ts`) to `heat` ze starego projektu: niebieski przy zerze, przez zielony, ciemnoczerwony przy jedynce. Widoczność: zakryte niebiesko, widoczne czerwono, poniżej progu przygaszone do 45 %, brak pomiaru szaro. Jedna definicja daje funkcje TS dla HUD i kod WGSL dla renderera, więc słupek histogramu i trójkąt na modelu mają ten sam kolor.
- Wypełnianie zakrytego: przy progu > 0 `buildFoil` wypełnia błotkiem wnęki, których najbliższy trójkąt celu jest poniżej progu (README: Wypełnianie zakrytego). Suwak zmienia próg, folię przebudowuje `build`. Bez analizy bieżącego modelu wypełnianie jest pomijane.
- Po wczytaniu modelu `analyzeTarget` liczy w 256³ widoczność i płaszczyznę symetrii; HUD pokazuje kąt, przesunięcie i dopasowanie płaszczyzny.
- Renderer rysuje folię drugim programem przez `drawIndirect` z `triDraw`. W trybie `glass` półprzezroczyście z siatką, `solid` kryjąco, `sheet` w kolorach rzutu frontu, a tam, gdzie front nie sięga, z teksturą celu dopasowaną do barw frontu (`sheetFit`, test `test/sheetFit.ts`). Piksel bierze punkt folii, a poza wycinkiem najbliższy punkt celu; z głębią obrazu w `sheet.json` rzut nie kryje tam, gdzie głębia obrazu po dopasowaniu (prosta na kafel obrazu) nie zgadza się z głębią widocznej powierzchni celu (test `test/sheetDepth.ts`), a z `perspective` rzut jest perspektywiczny (README: Rzut obrazu na folię). Zasłanianie i zwrócenie do kamery rzutu idą z mapy głębi celu z kamery rzutu (`sheetSeen`, test `test/sheetSeen.ts`). Za brzegiem rzutu tekstura celu dostaje lokalną różnicę obraz − dopasowana tekstura, rozlaną od brzegu z zanikiem (szew, `SEAM_*`, test `test/sheetSeam.ts`). Panel ustawień pokazuje obraz arkusza (klik powiększa, „original” przełącza na obraz sprzed wyrównania, „depth aware”, przy arkuszu z głębią, domyślnie włączone, wyłącza porównanie głębi obrazu z celem: rzut idzie jak dla arkusza bez głębi, test `test/sheetDepth.ts`).

## Bierzemy

| co | skąd |
|---|---|
| sterowanie viewportem: orbita, zoom, centrowanie (zrobione); pan | `render/camera.ts` (`OrbitCamera`), obsługa pointer/wheel w `app.ts` |
| tryby zaznaczania 1/2/3: wierzchołek / krawędź / ściana (zrobione na celu i folii) | klawisze w `app.ts`, podświetlenie w `shaders/filmFragment.wgsl`, `shaders/filmFacets.wgsl` |
| font bitmapowy (przeniesiony, nieużywany) | `shaders/font.wgsl`, `scripts/gen-font.ts` |
| wybór modelu (zrobione) | wiersz `model` w `hud.ts` (sam `<select>`) |
| reset | klawisz `r` |
| play / pause | spacja |
| step | `.` = 1 klatka, `>` = 10 klatek |

## Nie bierzemy

- `hud.ts` poza wyborem modelu — panel suwaków, wiersze statystyk, presety
- histogram (`histogramFragment.wgsl`, `statsFragment.wgsl`, `statsFormat.wgsl`, `statsLayout.ts`)
- warstwy renderu na literach (`j`, `n`, `c`, `w`, `t`, `f`, `u`, `x`)

## Zasady

- CPU nie zna siatki. Renderer czyta bufory silnika bezpośrednio, bez readbacku geometrii.
- Wybór elementu pod kursorem idzie przez pass ID na GPU, nie przez raycast na CPU. CPU dostaje tylko id i punkt pod kursorem.
