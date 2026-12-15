# assets

Postacie do shrinkwrapa: od opisu do modelu z rzutem frontu dla GUI. Wyniki w `out/<id>/` (poza repo), GUI podpina je jako zestaw `generated` (`bun run --cwd packages/gui models:link`).

Obrazy, upscale, BiRefNet, Trellis i LLM (`describe.ts`, `enhance.ts`) robi serwer dyfuzora (`bun run serve` w `~/Projects/laboratorium/dyfuzor`, inny adres w `DYFUZOR_URL`) przez klienta `dyfuzor/src/client.ts`: zadania czekają w jego kolejce GPU, a załadowane tam modele (PolyStrata, llama-server) są przed nimi zwalniane. Skrypty Pythona (albedo, Depth Pro, RAFT) chodzą lokalnie.

```sh
bun asset.ts --id agent_f                       # postać z CHARACTERS (prompts.ts), ujęcie z przodu
bun asset.ts --id agent_f --trellis pixal3d     # ten sam wycinek przez Pixal3D (trellis.cpp 0.8), do porównań
bun test/align.ts                               # wyrównanie siatką na maskach o znanym wyniku, przepływ na pasie (GPU)
bun test/albedo.ts marigold hunyuan             # albedo na sferze o znanym albedo (GPU)
bun test/tone.ts                                # barwa z tekstury na dysku o znanym wyniku
```

Łańcuch (`asset.ts`, krok z istniejącym plikiem jest pomijany):

1. ujęcie qwen-image-2.1 (Q6), 768×1024, cfg 4.5, światło bez cieni (`RENDER_FRONT`), tło „Solid neutral gray”;
2. upscale ESRGAN, potem tło wycina BiRefNet z trellis.cpp 0.8 (zadanie `mesh` z `cutoutOnly`). Zielony klucz przebarwiał ubrania, a „Transparent” przy 768×1024 daje alfę w łatach i białe tło, które zostawia jasną obwódkę;
3. kwadrat 1024 przycięty po alfie;
4. Trellis (TRELLIS.2, trellis.cpp 0.8.1); Pixal3D wypadał gorzej;
5. `albedo.py`: obraz bez światła (Marigold IID, `--albedo hunyuan` albo `none`; model w swojej siatce, do obrazu idzie gładki iloraz jasności; uv i GPU jak Depth Pro, diffusers przez `--with`, wagi w ~/Models/marigold i ~/Models/hunyuan3d-delight) → `front_up_albedo.png`;
6. `sheet-spec.ts`: opis rzutu dla GUI na obrazie bez światła (`<id>.sheet.json`);
7. `depth-pro.py`: głębia obrazu ze światłem (Apple Depth Pro, 1536 px, uv i GPU w ~/Projects/laboratorium/ml-depth-pro) → `front_up_depthpro.bin`; ma prążki o okresie kilku pikseli, więc `align.ts` ją rozmywa; `depth.ts` (Depth Anything V2 Small) dawał rozmytą głębię z otoczką w tło;
8. `align.ts`: obraz i głębia zgięte do sylwetki modelu (`mesh2d.ts`), a wnętrze do tekstury Trellisa w tym samym rzucie przepływem optycznym i do głębi modelu (szczegół cieniowania Depth Pro wobec modelu, `--flow=both` domyślnie) (`flow.py`, RAFT z torchvision, uv i GPU jak Depth Pro, wagi w ~/Models/raft), na końcu niskie częstotliwości barwy OKLab z tej tekstury (`tone.ts`) → `<id>_aligned.png`.

Przedmiot z gotowego ujęcia 3/4 (`--item nixie --image obraz.png --mode asset`): Trellis z 3/4, potem model w rzucie z przodu z teksturą Trellisa (`front-canvas.ts`) jako płótno i ujęcie 3/4 jako wygląd w edicie qwen-image-2.1-turbo z promptem bez opisu przedmiotu (`FRONT_FROM_CANVAS`) → `front.png`. Dalej upscale, BiRefNet, albedo, opis rzutu i Depth Pro jak dla ujęcia z przodu, bez `align.ts`. Płótno z głębią (`--canvas depth`) qwen przerysowywał w bieli bez wyglądu z 3/4.

`albedo-compare.ts` zestawia obrazy z teksturą Trellisa w rzucie. Liczby w README repozytorium (sekcja Albedo i barwa obrazu rzutu).

Opcjonalnie: `depth-pro.py` (Apple Depth Pro, uv i GPU w ~/Projects/laboratorium/ml-depth-pro) daje głębię z pełnego obrazu (trzeci argument: bok wyniku, sieć liczy w 1536²; wariant do porównania w GUI to `<id>_depthpro.sheet.json` obok symlinku `<id>_depthpro.glb`) i kąt widzenia ujęcia, a `perspective.ts` z tym kątem rejestrację perspektywiczną w `sheet.json`. Liczby i powody w README repozytorium (sekcja Rzut obrazu na folię).
