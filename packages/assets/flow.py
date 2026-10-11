"""Przepływ optyczny obrazu rzutu do tekstury celu w tym samym rzucie (RAFT z torchvision, GPU), dla `align.ts`.
Oba obrazy RGBA tej samej wielkości kładzie na szarym tle, barwy tekstury przenosi na barwy obrazu (średnia i odchylenie
na kanał po maskach), liczy przepływ w obie strony w pełnej rozdzielczości (bez pamięci GPU w połowie: na pasie
przesuniętym o 12 px z testu `align.ts` błąd 1.3 px zamiast 2.3–3.2) i zapisuje float32 LE [3, h, w]: dx, dy
(piksel obrazu → piksel tekstury, w pikselach wejścia) i ważność (1, gdy przepływ wstecz wraca do punktu w CONSISTENT px,
a oba końce leżą w maskach). Wypisuje JSON z medianą i p95 długości ważnego przepływu. Środowisko jak `depth-pro.py`,
wagi ~/Models/raft (raft_large_C_T_SKHT_V2).

    uv run --project ~/Projects/laboratorium/ml-depth-pro python flow.py obraz.png tekstura.png przeplyw.bin
"""

import json
import os
import sys

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from torchvision.models.optical_flow import raft_large

GRAY = 128
CONSISTENT = 3.0
UPDATES = 24
WEIGHTS = os.path.expanduser("~/Models/raft/raft_large_C_T_SKHT_V2-ff5fadd5.pth")

image_path, texture_path, output = sys.argv[1], sys.argv[2], sys.argv[3]


def load(path):
    rgba = np.asarray(Image.open(path).convert("RGBA")).astype(np.float32)
    alpha = rgba[..., 3:] / 255
    return rgba[..., :3] * alpha + GRAY * (1 - alpha), rgba[..., 3] > 127


image, image_mask = load(image_path)
texture, texture_mask = load(texture_path)
for c in range(3):
    t, i = texture[..., c][texture_mask], image[..., c][image_mask]
    texture[..., c][texture_mask] = (t - t.mean()) / (t.std() + 1e-6) * i.std() + i.mean()
texture = np.clip(texture, 0, 255)

h, w = image_mask.shape
# RAFT chce boków podzielnych przez 8, w połowie rozdzielczości przez 16.
ph, pw = -h % 16, -w % 16
model = raft_large()
model.load_state_dict(torch.load(WEIGHTS))
model = model.cuda().eval()


def both(scale):
    def tensor(rgb):
        x = F.pad(torch.from_numpy(rgb).permute(2, 0, 1)[None].cuda() / 127.5 - 1, (0, pw, 0, ph), mode="replicate")
        return x if scale == 1 else F.interpolate(x, scale_factor=scale, mode="area")

    a, b = tensor(image), tensor(texture)
    with torch.no_grad():
        flows = torch.cat([model(a, b, num_flow_updates=UPDATES)[-1], model(b, a, num_flow_updates=UPDATES)[-1]])
    if scale != 1:
        flows = F.interpolate(flows, scale_factor=1 / scale, mode="bilinear", align_corners=False) / scale
    return flows[:, :, :h, :w].cpu()


try:
    flows, scale = both(1), 1
except torch.OutOfMemoryError:
    torch.cuda.empty_cache()
    flows, scale = both(0.5), 0.5
forward, backward = flows[0], flows[1]

ys, xs = torch.meshgrid(torch.arange(h, dtype=torch.float32), torch.arange(w, dtype=torch.float32), indexing="ij")
tx, ty = xs + forward[0], ys + forward[1]
grid = torch.stack([tx / (w - 1) * 2 - 1, ty / (h - 1) * 2 - 1], -1)[None]
back = F.grid_sample(backward[None], grid, align_corners=True)[0]
landed = F.grid_sample(torch.from_numpy(texture_mask.astype(np.float32))[None, None], grid, align_corners=True)[0, 0]
error = torch.hypot(forward[0] + back[0], forward[1] + back[1])
valid = (error < CONSISTENT) & torch.from_numpy(image_mask) & (landed > 0.99)

out = torch.cat([forward, valid[None].float()]).numpy().astype("<f4")
out.tofile(output)
length = torch.hypot(forward[0], forward[1])[valid].numpy()
print(json.dumps({
    "valid": float(valid.sum() / max(1, image_mask.sum())),
    "median": float(np.median(length)) if length.size else 0.0,
    "p95": float(np.percentile(length, 95)) if length.size else 0.0,
    "scale": scale,
}))
