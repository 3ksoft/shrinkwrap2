import vue from "@vitejs/plugin-vue";
import { cp, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

/**
 * Build bez katalogu modeli. `public/models` to dowiązania do cudzych assetów
 * (gigabajty), a wydanie ich nie czyta — model wgrywa użytkownik. Stąd
 * `copyPublicDir: false` i własna kopia reszty `public/`: ikon i artefaktu.
 */
const publicWithoutModels = (): Plugin => ({
  name: "public-without-models",
  apply: "build",
  async writeBundle(options) {
    const pub = resolve(import.meta.dirname, "public");
    const out = options.dir ?? resolve(import.meta.dirname, "dist");
    for (const entry of await readdir(pub)) {
      if (entry === "models" || entry === "models.json") continue;
      await cp(resolve(pub, entry), resolve(out, entry), { recursive: true });
    }
  },
});

export default defineConfig({
  /**
   * Ścieżki względne. itch.io serwuje grę HTML z podkatalogu na własnym CDN
   * (`html-classic.itch.zone/html/<id>/`), więc `/assets/…` od korzenia
   * trafiałoby w cudzy katalog. Kod sięga po pliki z `public/` przez
   * `import.meta.env.BASE_URL`.
   */
  base: "./",
  server: {
    port: 5190,
    strictPort: true,
    fs: { allow: [".."] },
    /**
     * HMR wyłączony: przeładowanie strony wypala pole odległości i kompiluje
     * shadery od nowa, więc każdy zapis pliku kasował trwający przebieg.
     * Zmiany wchodzą po ręcznym odświeżeniu.
     *
     * Obserwator plików musi przy tym ZOSTAĆ włączony. To on unieważnia cache
     * transformacji; wyciszony (`watch.ignored`) sprawiał, że vite serwował
     * starą wersję modułu także po ręcznym F5 — czyli dokładnie odwrotnie, niż
     * obiecuje akapit wyżej. Samo `hmr: false` wystarcza: przeglądarka nie
     * dostaje polecenia przeładowania, więc przebieg żyje, dopóki go sam nie
     * odświeżysz.
     */
    hmr: false,
  },
  // Modele TRELLIS-a leżą poza repo (patrz scripts/link-models.ts) i są
  // podlinkowane do public/models — vite serwuje je w devie bez kopiowania.
  assetsInclude: ["**/*.glb"],
  build: { copyPublicDir: false },
  // Worker atlasu UV (`atlasWorker.ts`) ładuje xatlas-wasm dynamicznym importem, a format iife nie dzieli kodu.
  worker: { format: "es" },
  plugins: [vue(),publicWithoutModels()],
});
