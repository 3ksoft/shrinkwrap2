"""Głębia obrazu arkusza z Apple Depth Pro na GPU, w formacie `depth.ts`: uint16 LE, 0 = najdalej, 65535 = najbliżej,
znormalizowana po pikselach sylwetki, w siatce obrazu przeskalowanej do OUT_SIDE px na dłuższym boku. Depth Pro daje
głębię metryczną (liniową w odległości od kamery) i ogniskową, którą wypisuje jako kąt widzenia. Środowisko i wagi:
~/Projects/laboratorium/ml-depth-pro (uv), ~/Models/depth-pro/depth_pro.pt.

    uv run --project ~/Projects/laboratorium/ml-depth-pro python depth-pro.py out/x/front_up.png out/x/front_up_depth.bin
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

OUT_SIDE = 1024
GRAY = 128

source, output = sys.argv[1], sys.argv[2]
rgba = Image.open(source).convert("RGBA")
W, H = rgba.size
w, h = (OUT_SIDE, round(OUT_SIDE * H / W)) if W >= H else (round(OUT_SIDE * W / H), OUT_SIDE)
small = rgba.resize((w, h), Image.LANCZOS)
alpha = np.asarray(small)[:, :, 3]
# Szare tło, na jakim powstał obraz: Depth Pro dostaje RGB.
background = Image.new("RGBA", small.size, (GRAY, GRAY, GRAY, 255))
rgb = np.asarray(Image.alpha_composite(background, small).convert("RGB"))

config = DEFAULT_MONODEPTH_CONFIG_DICT
config.checkpoint_uri = os.path.expanduser("~/Models/depth-pro/depth_pro.pt")
model, transform = depth_pro.create_model_and_transforms(config=config, device=torch.device("cuda"), precision=torch.half)
model.eval()
with torch.no_grad():
    prediction = model.infer(transform(rgb))
depth = prediction["depth"].float().cpu().numpy()
focal = float(prediction["focallength_px"])

# Bliżej = większe, jak w depth.ts; skala liniowa w odległości (Depth Pro jest metryczny).
closer = -depth
inside = alpha > 128
lo, hi = closer[inside].min(), closer[inside].max()
values = np.clip((closer - lo) / (hi - lo), 0, 1)
(np.round(values * 65535).astype("<u2")).tofile(output)
fov = 2 * math.degrees(math.atan(w / 2 / focal))
print(f"{output}: {w}×{h}, odległość postaci {depth[inside].min():.2f}–{depth[inside].max():.2f} m, poziomy kąt widzenia {fov:.1f}°", file=sys.stderr)
print(json.dumps({"file": os.path.basename(output), "width": w, "height": h}))
