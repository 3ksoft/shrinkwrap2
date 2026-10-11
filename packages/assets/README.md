# assets

Postacie do shrinkwrapa: od opisu do modelu z rzutem frontu dla GUI. Wyniki w `out/<id>/` (poza repo), GUI podpina je jako zestaw `generated` (`bun run --cwd packages/gui models:link`).

```sh
bun asset.ts --id agent_f                       # postać z CHARACTERS (prompts.ts), ujęcie z przodu
bun asset.ts --id agent_f --trellis pixal3d     # ten sam wycinek przez Pixal3D (trellis.cpp 0.8), do porównań
bun test/align.ts                               # wyrównanie siatką na maskach o znanym wyniku, przepływ na pasie (GPU)
```

Łańcuch (`asset.ts`, krok z istniejącym plikiem jest pomijany):

1. ujęcie qwen-image-2.1 (Q6), 768×1024, cfg 4.5, światło bez cieni (`RENDER_FRONT`), tło „Solid neutral gray”;
2. upscale ESRGAN, potem tło wycina BiRefNet z trellis.cpp 0.8 (`--bg-only`). Zielony klucz przebarwiał ubrania, a „Transparent” przy 768×1024 daje alfę w łatach i białe tło, które zostawia jasną obwódkę;
3. kwadrat 1024 przycięty po alfie;
4. Trellis (TRELLIS.2, trellis.cpp 0.5.3); Pixal3D wypadał gorzej;
5. `sheet-spec.ts`: opis rzutu dla GUI (`<id>.sheet.json`);
6. `depth.ts`: głębia względna (Depth Anything V2 Small) → `front_up_depth.bin`;
7. `align.ts`: obraz i głębia zgięte do sylwetki modelu (`mesh2d.ts`), a wnętrze do tekstury Trellisa w tym samym rzucie przepływem optycznym (`flow.py`, RAFT z torchvision, uv i GPU jak Depth Pro, wagi w ~/Models/raft) → `<id>_aligned.png`.

Opcjonalnie: `depth-pro.py` (Apple Depth Pro, uv i GPU w ~/Projects/laboratorium/ml-depth-pro) daje głębię z pełnego obrazu (trzeci argument: bok wyniku, sieć liczy w 1536²; wariant do porównania w GUI to `<id>_depthpro.sheet.json` obok symlinku `<id>_depthpro.glb`) i kąt widzenia ujęcia, a `perspective.ts` z tym kątem rejestrację perspektywiczną w `sheet.json`. Liczby i powody w README repozytorium (sekcja Rzut obrazu na folię).
