W standardowym pliku `.ply` z 3D Gaussian Splatting (format wprowadzony przez Inria, którego używa też Trellis) jeden punkt to **aż 62 liczby zmiennoprzecinkowe (`f32`), czyli dokładnie 248 bajtów na jeden splat**.

Ponieważ robisz to pod WebGPU / WGSL (widzę, że masz tam pięknie rozpisane struktury pod compute passy, PBD/XPBD z `lambda`, macierze `Quadric` itd.), rozbijmy to na czynniki pierwsze.

---

### Co dokładnie siedzi w surowym pliku `.ply` (62 x `f32`):

1. **Geometria środka:**
   * `x, y, z` – pozycja środka elipsoidy (**3 floaty**)
   * `nx, ny, nz` – wektor normalny (**3 floaty**, w splatach zazwyczaj same zera, ale standard pliku PLY je wymusza)
2. **Kształt i orientacja elipsoidy:**
   * `scale_0, scale_1, scale_2` – promienie elipsoidy wzdłuż 3 osi (**3 floaty**, zapisane jako $\log(\text{scale})$, czyli w shaderze robisz `exp(scale)`)
   * `rot_0, rot_1, rot_2, rot_3` – kwaternion obrotu (**4 floaty**, zazwyczaj $w, x, y, z$, znormalizowany)
3. **Przezroczystość:**
   * `opacity` – krycie (**1 float**, zapisane w przestrzeni logitowej, w shaderze robisz `sigmoid(opacity)`)
4. **Kolor (Harmoniki Sferyczne - Spherical Harmonics):**
   * `f_dc_0, f_dc_1, f_dc_2` – kolor bazowy RGB (**3 floaty**)
   * `f_rest_0` do `f_rest_44` – współczynniki SH stopnia 3 do symulowania odbić światła zależnych od kąta kamery (**45 floatów!**)

To właśnie harmoniki sferyczne (`f_rest`) zabierają ponad 70% wagi całego pliku.

---

### Ile z tego NAPRAWDĘ potrzebujesz w swoim remesherze?

Do Twojego algorytmu (kolizje promieni, depth probes, owijanie `foil`) widokowo-zależne odbicia światła są **całkowicie zbędne**. Interesuje Cię tylko twarda geometria elipsoid i ewentualnie ich gęstość.

Czysta elipsoida to tylko **11 floatów** (pozycja 3 + skala 3 + kwaternion 4 + krycie 1).

W WGSL (biorąc pod uwagę reguły wyrównania do 16 bajtów dla storage bufferów) możesz to upakować w swoim schemacie `@schema-pop/schema` idealnie w **48 bajtów (3 × 16 bajtów)**:

```typescript
  Splat: {
    // 16 bajtów: vec3f (12B) + f32 (4B)
    pos: "vec3f",
    opacity: "f32",     // logit -> sigmoid(opacity)

    // 16 bajtów: vec3f (12B) + f32 padding (4B)
    scale: "vec3f",     // log scale -> exp(scale)
    _pad: "f32",

    // 16 bajtów: vec4f (16B)
    rot: "vec4f",       // kwaternion rotacji (w, x, y, z)
  },
```

*(Jeśli chciałbyś zachować bazowy kolor pod późniejsze teksturowanie/baking mesha, dodajesz `color: "vec3f"` i nadal mieścisz się w 64 bajtach).*

---

### Jak Twój promień (`probe`) bada taką elipsoidę w compute shaderze?

Nie musisz budować skomplikowanych macierzy kowariancji 3D ($\Sigma = R S S^T R^T$), jak robią to rasteryzatory ekranowe. Jeśli Twój compute shader rzuca promienie:

1. Przekształcasz promień ze świata do **lokalnej przestrzeni elipsoidy**:
   * Odejmujesz pozycję środka (`pos`).
   * Obracasz promień odwrotnością kwaterniona `rot` (czyli kwaternionem sprzężonym).
   * Skalujesz osie promienia przez `1.0 / exp(scale)`.
2. W tej przestrzeni elipsoida staje się **zwykłą jednostkową sferą o promieniu 1.0**.
3. Robisz banalnie tani test przecięcia promień–sfera (`ray-sphere intersection`).
4. Jeśli jest trafienie, sprawdzasz `opacity > threshold` – i masz punkt powierzchni pod swój `foil` / `mud`.