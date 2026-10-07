# GUI

Pakiet `gui` przyjdzie po silniku. Źródło: `shrinkrwap/packages/app/src`.

## Bierzemy

| co | skąd |
|---|---|
| sterowanie viewportem: orbita, zoom, pan | `render/camera.ts` (`OrbitCamera`), obsługa pointer/wheel w `app.ts` |
| tryby zaznaczania 1/2/3: wierzchołek / krawędź / ściana | klawisze w `app.ts`, podświetlenie w `shaders/filmFragment.wgsl`, `shaders/filmFacets.wgsl` |
| font bitmapowy | `shaders/font.wgsl`, `scripts/gen-font.ts` |
| wybór modelu | wiersz `model` w `hud.ts` (sam `<select>`) |
| reset | klawisz `r` |
| play / pause | spacja |
| step | `.` = 1 klatka, `>` = 10 klatek |

## Nie bierzemy

- `hud.ts` poza wyborem modelu — panel suwaków, wiersze statystyk, presety
- histogram (`histogramFragment.wgsl`, `statsFragment.wgsl`, `statsFormat.wgsl`, `statsLayout.ts`)
- warstwy renderu na literach (`j`, `n`, `c`, `w`, `t`, `f`, `u`, `x`)

## Zasady

- CPU nie zna siatki. Renderer czyta bufory silnika bezpośrednio, bez readbacku geometrii.
- Wybór elementu pod kursorem: dziś raycast na CPU (`render/pick.ts`). W shrinkwrap2 do przeniesienia na GPU — pass ID albo raycast w compute — żeby nie wymagał kopii siatki po stronie CPU.
