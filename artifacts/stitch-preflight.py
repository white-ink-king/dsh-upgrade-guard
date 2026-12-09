"""Join the two scroll frames of the guard card into one figure.

Both frames are the same page at two scroll positions, 2x scale, and the second
frame is shifted a few pixels horizontally. Join at the first repeated row.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
SRC = HERE / "screenshots"
BASE = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else HERE.parent / "docs" / "images"
a = Image.open(SRC / "preflight1.png").convert("RGB")
b = Image.open(SRC / "preflight2.png").convert("RGB")
A = np.asarray(a).astype(np.int16)
B = np.asarray(b).astype(np.int16)
ga, gb = A.mean(axis=2), B.mean(axis=2)
bg = float(np.median(ga[:40, :40]))
ma = np.abs(ga - bg) > 8
mb = np.abs(gb - bg) > 8


def borders(m):
    cols = m.sum(axis=0)
    cand = [x for x in range(200, m.shape[1] - 120) if cols[x] > m.shape[0] * 0.45]
    return cand[0], cand[-1]


xL1, xR1 = borders(ma)
xL2, xR2 = borders(mb)
dx = xL1 - xL2
print(f"img1 card {xL1}..{xR1}  img2 card {xL2}..{xR2}  dx={dx}")

div_b = [y for y in range(40, 260) if mb[y, xL2 + 10:xR2 - 10].mean() > 0.85]
y2 = (div_b[0] + 2) if div_b else 100
while y2 < 400 and mb[y2, xL2 + 40:xR2 - 40].mean() < 0.02:
    y2 += 1
print("img2 dividers:", div_b[:4], "content starts", y2)


def runs_at(m, x1, x2, y0):
    ys = [y for y in range(y0, m.shape[0]) if m[y, x1] and m[y, x2]]
    out, start, prev = [], ys[0], ys[0]
    for y in ys[1:]:
        if y - prev > 6:
            out.append((start, prev))
            start = y
        prev = y
    out.append((start, prev))
    return out


runs_b = runs_at(mb, xL2, xR2, y2)
run_b = next(r for r in runs_b if r[0] <= y2 + 6)
print("img2 card runs:", runs_b[:3], "using", run_b)

# vertical alignment with the horizontal shift applied
h = 200
strip = gb[y2:y2 + h, xL2 + 30:xR2 - 30]
best, besty = 1e9, None
for y in range(200, A.shape[0] - h):
    d = np.abs(ga[y:y + h, xL1 + 30:xR1 - 30] - strip).mean()
    if d < best:
        best, besty = d, y
print("img1 vertical match at", besty, "mean diff", round(float(best), 2))

runs_a = runs_at(ma, xL1, xR1, 0)
run_a = next(r for r in runs_a if r[0] <= besty <= r[1] + 6)
print("img1 card run:", run_a)

pad = 14
left = xL1 - pad
right = xR1 + pad
head = a.crop((left, max(0, run_a[0] - pad), right, besty))
# tail keeps img2 pixels but shifted by dx so the card borders line up
tail = b.crop((left - dx, y2, right - dx, min(B.shape[0], run_b[1] + pad)))
out = Image.new("RGB", (right - left, head.height + tail.height), (255, 255, 255))
out.paste(head, (0, 0))
out.paste(tail, (0, head.height))
target = BASE / "preflight.png"
out.save(target, "PNG", optimize=True)
print("saved", target, out.size, "head", head.height, "tail", tail.height)
