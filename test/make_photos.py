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

# Foto grandi (42 MP) e una verticale salvata ruotata con orientamento EXIF 6, per i test di esportazione (e2e22)
B = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'big'); os.makedirs(B, exist_ok=True)
for i in range(2):
    im = Image.new('RGB', (8000, 5334), (90 + i * 60, 120, 160)); d = ImageDraw.Draw(im)
    d.rectangle([0, 0, 1600, 1600], fill=(230, 30, 30)); d.ellipse([3000, 1500, 6000, 4500], outline='white', width=40)
    im.save(os.path.join(B, 'BIG_%d.jpg' % i), quality=85)
up = Image.new('RGB', (3000, 4500), (60, 150, 90)); d = ImageDraw.Draw(up); d.rectangle([0, 0, 900, 900], fill=(230, 30, 30))
ex = Image.Exif(); ex[0x0112] = 6
up.rotate(90, expand=True).save(os.path.join(B, 'ROT.jpg'), quality=88, exif=ex.tobytes())
