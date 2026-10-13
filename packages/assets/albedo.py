"""Albedo obrazu rzutu: model zdejmuje światło w swojej rozdzielczości, a do obrazu w pełnej rozdzielczości idzie tylko
gładki iloraz albedo / obraz (liniowe RGB, rozmyty gaussem `sigma` px siatki modelu w masce postaci, o średnim
logarytmie 0). Detal, szwy i wzory zostają z obrazu, a dyfuzja nie dorysowuje nowych. Alfa bez zmian. Iloraz idzie
z jasności (`luma`, domyślnie: światło ujęć jest białe, więc barwa zostaje z obrazu; Marigold na kanałach gasił opaskę
agentki i szarzył skórę) albo osobno na kanał (`rgb`).

Modele (wagi w ~/Models):
- `hunyuan`: Hunyuan3D-2 delight (InstructPix2Pix na SD 1.5, 512², białe tło po zwężeniu alfy o 1 px, 50 kroków
  Euler ancestral, cfg obrazu 1.5, tekstu 1.0; jak `Light_Shadow_Remover` w Hunyuan3D-2),
- `marigold` (domyślny): Marigold IID appearance v1-1 (albedo sRGB, 768 na dłuższym boku, szare tło, zespół 4 próbek),
- `marigold-lighting`: Marigold IID lighting v1-1 (albedo z rozkładu na albedo, cieniowanie i resztę),
- `file:<png>`: gotowe albedo z pliku w siatce 768 (wyrocznia testu `test/albedo.ts`).

Środowisko jak `depth-pro.py`, diffusers dokładane przez `--with`:

    uv run --project ~/Projects/laboratorium/ml-depth-pro --with diffusers --with transformers --with accelerate \
        python albedo.py out/x/front_up.png out/x/front_up_albedo.png [model] [sigma] [luma|rgb] [seed]

Wypisuje JSON ze zdjętą skalą na kanał i rozrzutem log-ilorazu w masce; obok wyniku zapisuje `<wynik>_model.png`
(wyjście modelu w jego siatce, do porównań).

Domyślnie Marigold, `luma`, sigma 4 (≈ 33 px obrazu 6336²) i seed 42. Pomiar na sferze (`test/albedo.ts`) i na postaciach
(`albedo-compare.ts`, rozrzut log-ilorazu jasności do tekstury Trellisa w rzucie) w README repozytorium, sekcja Albedo
obrazu rzutu. Przy sigma 1.5 iloraz rozróżniał oczy (Marigold daje bladą, pustą twarz) i zostawiał w nich jasne plamy,
przy 8 fałdy płaszcza wracały (patrolman 0.086 → 0.176).
"""

import json
import os
import sys

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

GRAY = 128
MODELS = os.path.expanduser("~/Models")

source, output = sys.argv[1], sys.argv[2]
model_name = sys.argv[3] if len(sys.argv) > 3 else "marigold"
sigma = float(sys.argv[4]) if len(sys.argv) > 4 else 4
channels = sys.argv[5] if len(sys.argv) > 5 else "luma"
seed = int(sys.argv[6]) if len(sys.argv) > 6 else 42
LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)[:, None, None]


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def model_size(W, H, side):
    """Siatka modelu: `side` na dłuższym boku, oba boki podzielne przez 8 (VAE)."""
    k = side / max(W, H)
    return max(8, round(W * k / 8) * 8), max(8, round(H * k / 8) * 8)


def hunyuan(rgba):
    from diffusers import EulerAncestralDiscreteScheduler, StableDiffusionInstructPix2PixPipeline

    w, h = model_size(*rgba.size, 512)
    small = np.asarray(rgba.resize((w, h), Image.LANCZOS)).copy()
    alpha = -F.max_pool2d(-torch.from_numpy(small[:, :, 3]).float()[None], 3, 1, 1)[0].numpy()
    small[alpha == 0, :3] = 255
    pipe = StableDiffusionInstructPix2PixPipeline.from_pretrained(
        f"{MODELS}/hunyuan3d-delight/hunyuan3d-delight-v2-0", torch_dtype=torch.float16, safety_checker=None)
    pipe.scheduler = EulerAncestralDiscreteScheduler.from_config(pipe.scheduler.config)
    pipe.set_progress_bar_config(disable=True)
    pipe = pipe.to("cuda")
    result = pipe(prompt="", image=Image.fromarray(small[:, :, :3]), generator=torch.manual_seed(seed), height=h, width=w,
                  num_inference_steps=50, image_guidance_scale=1.5, guidance_scale=1.0).images[0]
    return np.asarray(result.convert("RGB")).astype(np.float32) / 255, (w, h)


def marigold(rgba, repo):
    from diffusers import MarigoldIntrinsicsPipeline

    w, h = model_size(*rgba.size, 768)
    background = Image.new("RGBA", rgba.size, (GRAY, GRAY, GRAY, 255))
    rgb = Image.alpha_composite(background, rgba).convert("RGB").resize((w, h), Image.LANCZOS)
    pipe = MarigoldIntrinsicsPipeline.from_pretrained(f"{MODELS}/marigold/{repo}", variant="fp16", torch_dtype=torch.float16).to("cuda")
    pipe.set_progress_bar_config(disable=True)
    out = pipe(rgb, ensemble_size=4, processing_resolution=max(w, h), match_input_resolution=True,
               generator=torch.Generator("cuda").manual_seed(seed))
    albedo = pipe.image_processor.visualize_intrinsics(out.prediction, pipe.target_properties)[0]["albedo"]
    return np.asarray(albedo.convert("RGB").resize((w, h), Image.LANCZOS)).astype(np.float32) / 255, (w, h)


def masked_blur(values, mask, sigma):
    """Gauss w masce: blur(v · m) / blur(m), więc tło nie wchodzi do brzegu postaci. `values` [c, h, w]."""
    radius = max(1, int(3 * sigma))
    x = torch.arange(-radius, radius + 1, dtype=torch.float32)
    kernel = torch.exp(-0.5 * (x / sigma) ** 2)
    kernel /= kernel.sum()
    t = torch.from_numpy(np.concatenate([values * mask, mask[None]], 0))[:, None]
    t = F.conv2d(F.pad(t, (radius, radius, 0, 0), mode="replicate"), kernel[None, None, None, :])
    t = F.conv2d(F.pad(t, (0, 0, radius, radius), mode="replicate"), kernel[None, None, :, None])
    t = t[:, 0].numpy()
    return t[:-1] / np.maximum(t[-1:], 1e-6), t[-1]


rgba = Image.open(source).convert("RGBA")
W, H = rgba.size
if model_name == "hunyuan":
    albedo, (w, h) = hunyuan(rgba)
elif model_name == "marigold":
    albedo, (w, h) = marigold(rgba, "marigold-iid-appearance-v1-1")
elif model_name == "marigold-lighting":
    albedo, (w, h) = marigold(rgba, "marigold-iid-lighting-v1-1")
elif model_name.startswith("file:"):
    w, h = model_size(W, H, 768)
    albedo = np.asarray(Image.open(model_name[5:]).convert("RGB").resize((w, h), Image.BOX)).astype(np.float32) / 255
else:
    raise SystemExit(f"model: hunyuan, marigold, marigold-lighting, nie {model_name}")
torch.cuda.empty_cache()
stem = os.path.splitext(output)[0]
Image.fromarray(np.round(albedo * 255).astype(np.uint8)).save(f"{stem}_model.png")

# Iloraz w siatce modelu. Obraz zmniejszony polem (area) do tej samej siatki co wejście modelu; maska tylko z pikseli
# w pełni kryjących, bo brzeg wejścia modelu miesza postać z tłem.
small = np.asarray(rgba.resize((w, h), Image.BOX)).astype(np.float32) / 255
mask = (small[:, :, 3] > 0.99).astype(np.float32)
image_lin = to_linear(small[:, :, :3]).transpose(2, 0, 1)
albedo_lin = to_linear(albedo).transpose(2, 0, 1)
if channels == "luma":
    image_lin = (image_lin * LUMA).sum(0, keepdims=True)
    albedo_lin = (albedo_lin * LUMA).sum(0, keepdims=True)
blurred_albedo, weight = masked_blur(albedo_lin, mask, sigma)
blurred_image, _ = masked_blur(image_lin, mask, sigma)
ratio = blurred_albedo / np.maximum(blurred_image, 1e-4)
# Poza maską iloraz z najbliższego wnętrza (rozmycie szerokie), żeby półprzezroczysty brzeg postaci dostał coś gładkiego.
wide, _ = masked_blur(ratio, mask, 4 * sigma)
ratio = np.where(weight[None] > 0.5, ratio, wide)
inside = mask > 0
# Średni log-iloraz (na kanał) w masce = 0: jasność i barwa obrazu z generatora są zamierzone, a modele je przesuwają
# (Marigold appearance jaśniej 3–5× i ku niebieskiemu), więc z modelu zostaje tylko zmienność w obrazie, czyli światło.
scale = np.exp(np.log(np.maximum(ratio[:, inside], 1e-4)).mean(1))
ratio /= scale[:, None, None]
log_ratio = np.log(np.maximum(ratio[:, inside], 1e-4))
ratio = np.broadcast_to(ratio, (3, h, w)).copy()

full = torch.from_numpy(ratio)[None]
full = F.interpolate(full, size=(H, W), mode="bilinear", align_corners=False)[0].numpy()
source_rgba = np.asarray(rgba).astype(np.float32) / 255
result = to_srgb(to_linear(source_rgba[:, :, :3]) * full.transpose(1, 2, 0))
out = np.concatenate([result, source_rgba[:, :, 3:]], 2)
Image.fromarray(np.round(out * 255).astype(np.uint8), "RGBA").save(output)
print(json.dumps({
    "model": model_name,
    "grid": [w, h],
    "scale": [float(s) for s in scale],
    "spread": [float(c.std()) for c in log_ratio],
}))
