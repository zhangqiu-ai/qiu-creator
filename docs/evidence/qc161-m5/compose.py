"""QC-161 M2–M4: side-by-side comparison images, prototype on the left, the App on the right.

usage: python3 compose.py LEFT.png RIGHT.png OUT.png "left label" "right label" [crop-left x0,y0,x1,y1]
Both images are scaled to the same height (at most 1400px); a label bar sits on top.
NATIVE=1 keeps both at their own pixel size (top-aligned), so sizes compare 1:1.
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont

left, right, out, llabel, rlabel = sys.argv[1:6]
crop = sys.argv[6] if len(sys.argv) > 6 else None
a = Image.open(left).convert('RGB')
if crop:
    a = a.crop(tuple(int(v) for v in crop.split(',')))
b = Image.open(right).convert('RGB')
bar, gap = 40, 24
# Wide strips (a toolbar, an icon row) go one above the other at the same width.
stacked = a.width / a.height > 3 or b.width / b.height > 3
if os.environ.get('NATIVE') == '1':
    canvas = Image.new('RGB', (a.width + gap + b.width, max(a.height, b.height) + bar), (255, 255, 255))
    canvas.paste(a, (0, bar))
    canvas.paste(b, (a.width + gap, bar))
    stacked = False
elif stacked:
    w = min(max(a.width, b.width), 1600)
    a = a.resize((w, round(a.height * w / a.width)))
    b = b.resize((w, round(b.height * w / b.width)))
    canvas = Image.new('RGB', (w, a.height + b.height + 2 * bar + gap), (255, 255, 255))
    canvas.paste(a, (0, bar))
    canvas.paste(b, (0, a.height + gap + 2 * bar))
else:
    h = min(max(a.height, b.height), 1400)
    a = a.resize((round(a.width * h / a.height), h))
    b = b.resize((round(b.width * h / b.height), h))
    canvas = Image.new('RGB', (a.width + gap + b.width, h + bar), (255, 255, 255))
    canvas.paste(a, (0, bar))
    canvas.paste(b, (a.width + gap, bar))
draw = ImageDraw.Draw(canvas)
font = ImageFont.load_default()
for face in ('/System/Library/Fonts/STHeiti Medium.ttc', '/System/Library/Fonts/Hiragino Sans GB.ttc'):
    try:
        font = ImageFont.truetype(face, 22)
        break
    except OSError:
        continue
draw.text((8, 9), llabel, fill=(36, 36, 41), font=font)
rpos = (8, a.height + bar + gap + 9) if stacked else (a.width + gap + 8, 9)
draw.text(rpos, rlabel, fill=(36, 36, 41), font=font)
canvas.save(out)
