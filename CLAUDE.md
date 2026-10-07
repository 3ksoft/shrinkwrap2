Przeczytaj [README.md](README.md) przed pracą: zasady, stan i następne kroki.

- CPU nie zna siatki: tylko bufory, parametry, dispatche, readback do pomiaru.
- Po każdej zmianie `.wgsl` albo schemy: `bun run build:artifact` (runtime czyta artefakt).
- Shadery w `packages/engine/src/shaders` to samo ciało funkcji; nowy shader = plik + `SHADER_NAMES` + wpis w `definition.ts`.
- `packages/schema/src/schema.ts` bez komentarzy.
- Stary projekt `~/Projects/shrinkrwap` to biblioteka: kopiuj pojedyncze funkcje i okrajaj, nie całe pliki.
- Każda nowa wielkość dostaje test na kształcie z wynikiem analitycznym; pomiar = N ≥ 3 i mediana.
- Nie puszczaj testów WebGPU, gdy Karol ma otwartą aplikację — zapytaj.
- Komentarz opisuje stan obecny, nie historię.
