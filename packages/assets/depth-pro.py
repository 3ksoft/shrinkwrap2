"""Głębia obrazu arkusza z Apple Depth Pro na GPU, w formacie `depth.ts`: uint16 LE, 0 = najdalej, 65535 = najbliżej,
znormalizowana po pikselach sylwetki, w siatce obrazu przeskalowanej do `side` px na dłuższym boku (domyślnie 1024 jak
`depth.ts`; sieć liczy w 1536², więc więcej nie daje szczegółu). Wejście idzie w pełnej rozdzielczości. Depth Pro daje
głębię metryczną (liniową w odległości od kamery) i ogniskową, którą wypisuje jako kąt widzenia. Środowisko i wagi:
~/Projects/laboratorium/ml-depth-pro (uv), ~/Models/depth-pro/depth_pro.pt.

    uv run --project ~/Projects/laboratorium/ml-depth-pro python depth-pro.py out/x/front_up.png out/x/front_up_depth.bin [side]
"""

import json
import math
import os
import sys

import depth_pro
import numpy as np
import torch
from depth_pro.depth_pro import DEFAULT_MONODEPTH_CONFIG_DICT
from PIL import Image

GRAY = 128

source, output = sys.argv[1], sys.argv[2]
side = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
rgba = Image.open(source).convert("RGBA")
W, H = rgba.size
w, h = (side, round(side * H / W)) if W >= H else (round(side * W / H), side)
alpha = np.asarray(rgba.resize((w, h), Image.LANCZOS))[:, :, 3]
# Szare tło, na jakim powstał obraz: Depth Pro dostaje RGB.
background = Image.new("RGBA", rgba.size, (GRAY, GRAY, GRAY, 255))
rgb = np.asarray(Image.alpha_composite(background, rgba).convert("RGB"))

config = DEFAULT_MONODEPTH_CONFIG_DICT
config.checkpoint_uri = os.path.expanduser("~/Models/depth-pro/depth_pro.pt")
model, transform = depth_pro.create_model_and_transforms(config=config, device=torch.device("cuda"), precision=torch.half)
model.eval()
with torch.no_grad():
    prediction = model.infer(transform(rgb))
depth = torch.nn.functional.interpolate(prediction["depth"].float()[None, None], size=(h, w), mode="area")[0, 0].cpu().numpy()
focal = float(prediction["focallength_px"])

# Bliżej = większe, jak w depth.ts; skala liniowa w odległości (Depth Pro jest metryczny).
closer = -depth
inside = alpha > 128
# Percentyle zamiast skrajnych: piksele brzegu sylwetki mają głębię tła i rozciągały skalę na metry.
lo, hi = np.percentile(closer[inside], [1, 99])
values = np.clip((closer - lo) / (hi - lo), 0, 1)
(np.round(values * 65535).astype("<u2")).tofile(output)
fov = 2 * math.degrees(math.atan(W / 2 / focal))
print(f"{output}: {w}×{h}, odległość postaci {-hi:.2f}–{-lo:.2f} m (1–99 %), poziomy kąt widzenia {fov:.1f}°", file=sys.stderr)
# Do sheet.json idzie wszystko, co daje Depth Pro: kąt widzenia, ogniskowa (px obrazu wejścia) i odległości, między
# którymi rozpięta jest skala uint16 (m).
print(json.dumps({"file": os.path.basename(output), "width": w, "height": h, "fov": round(fov, 3), "focal": round(focal, 2), "near": round(float(-hi), 4), "far": round(float(-lo), 4)}))
