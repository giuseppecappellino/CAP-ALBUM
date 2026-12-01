# Crea le 24 foto di prova in test/photos (ogni terza verticale). Non asimmetriche: servono ai test di specchia/capovolgi e contrasto.
import os, colorsys
from PIL import Image, ImageDraw, ImageFont
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'photos'); os.makedirs(D, exist_ok=True)
try: F = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 150)
except Exception: F = ImageFont.load_default()
for i in range(24):
    v = i % 3 == 2
    W, H = (2000, 3000) if v else (3000, 2000)
    r, g, b = [c * 255 for c in colorsys.hsv_to_rgb((i * 0.13) % 1, 0.6, 0.85)]
    im = Image.new('RGB', (W, H)); d = ImageDraw.Draw(im)
    for x in range(0, W, 6):                      # sfumatura: chiaro a sinistra, scuro a destra
        k = 1.0 - 0.75 * x / W
        d.rectangle([x, 0, x + 6, H], fill=(int(r * k), int(g * k), int(b * k)))
        if x % 60 == 0: d.line([(x, 0), (x, H)], fill=(int(r * k * .9), int(g * k * .9), int(b * k * .9)), width=3)
    d.ellipse([W * .18, H * .25, W * .52, H * .55], outline='white', width=12)               # ellisse spostata a sinistra
    d.polygon([(W * .62, H * .2), (W * .9, H * .35), (W * .7, H * .6)], fill=(250, 245, 235))  # triangolo chiaro a destra
    d.text((60, 40), 'DSC%d' % (1000 + i), fill='white', font=F)
    im.save(os.path.join(D, 'DSC%d.jpg' % (1000 + i)), quality=88)
