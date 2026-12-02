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

# Un file per ogni formato importabile (e2e23). HEIC/AVIF richiedono: pip install pillow-heif
F = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'formats'); os.makedirs(F, exist_ok=True)
def fbase(W=3000, H=2000, col=(40, 120, 200)):
    im = Image.new('RGB', (W, H), col); d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W // 5, W // 5], fill=(230, 30, 30)); d.ellipse([W * .4, H * .3, W * .8, H * .8], outline='white', width=20); return im
fbase(col=(200, 150, 40)).save(F + '/F_png.png')
fbase(col=(40, 170, 90)).save(F + '/F_webp.webp', quality=85)
fbase(col=(150, 60, 170)).save(F + '/F_tiff_lzw.tif', compression='tiff_lzw')
fbase(col=(60, 140, 160)).save(F + '/F_tiff_zip.tiff', compression='tiff_adobe_deflate')
try:
    import pillow_heif; pillow_heif.register_heif_opener()
    fbase(2000, 3000, (170, 90, 60)).save(F + '/F_heic.heic', quality=80)
    fbase(col=(90, 90, 200)).save(F + '/F_finto.jpg', format='HEIF', quality=80)   # HEIC con estensione .jpg
    fbase(col=(120, 160, 60)).save(F + '/F_avif.avif', quality=60)
except Exception as e:
    print('HEIC/AVIF non creati (manca pillow-heif):', e)
open(F + '/F_raw.CR3', 'wb').write(b'x' * 100); open(F + '/F_photoshop.psd', 'wb').write(b'8BPS' + b'\0' * 100)
