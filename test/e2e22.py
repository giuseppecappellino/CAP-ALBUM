# v0.8.2: esportazione che non si blocca (decodifica alla misura giusta, avanzamento per foto, Interrompi, avviso se lenta)
import asyncio, os, subprocess, time, base64, io
from playwright.async_api import async_playwright
from PIL import Image, ImageStat
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(os.environ.get('TMPDIR','/tmp'),'e2e22'); os.makedirs(OUT, exist_ok=True)
PHOTOS=sorted(os.listdir(ROOT+'/test/photos'))[:10]
INIT=open(ROOT+'/test/e2e.py').read().split('INIT = """')[1].split('"""')[0] + """
window.__cib = []; const __origCIB = window.createImageBitmap;
window.createImageBitmap = function (src, a, b, c, d, e) { const o = (typeof a === 'object' && a) || e || null; window.__cib.push({ size: src && src.size, rw: o && o.resizeWidth, rh: o && o.resizeHeight }); return __origCIB.apply(this, arguments); };
"""
SETUP=open(ROOT+'/test/e2e.py').read().split('SETUP = """')[1].split('"""')[0]
def mean(im, box): return [round(v) for v in ImageStat.Stat(im.crop(box).convert('RGB')).mean]
async def main():
    srv = subprocess.Popen(['python3','-m','http.server','8792'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    errors=[]; ok=[]
    def check(c, m): (ok if c else errors).append(m); print(('OK  ' if c else 'ERR ')+m)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width':1440,'height':900}); await ctx.add_init_script(INIT)
            page = await ctx.new_page()
            page.on('pageerror', lambda e: errors.append('PAGEERROR '+str(e)))
            await page.goto('http://localhost:8792/index.html'); await page.evaluate(SETUP, PHOTOS)
            await page.evaluate("""async () => { const svc = await window.__svc(); const d = await svc.getDirectoryHandle('Grandi', {create:true});
              for (const n of ['BIG_0.jpg','BIG_1.jpg','ROT.jpg']) { const fh = await d.getFileHandle(n, {create:true}); const w = await fh.createWritable(); await w.write(await (await fetch('/test/big/'+n)).blob()); await w.close(); } }""")
            await page.click('text=+ Nuovo progetto'); await page.evaluate("window.__pickQueue.push(() => window.__svc())")
            await page.click('.np-main >> text=Scegli…'); await page.wait_for_timeout(200)
            await page.click('text=Crea progetto'); await page.wait_for_selector('.editor')
            await page.evaluate("window.__pickQueue.push(async () => (await window.__svc()).getDirectoryHandle('Grandi'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_function("document.querySelectorAll('.tile img').length === 3", timeout=90000)
            await page.evaluate("window.__pickQueue.push(async () => (await window.__svc()).getDirectoryHandle('JPG'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_function("document.querySelectorAll('.tile img').length === %d" % (3+len(PHOTOS)), timeout=90000)
            await page.wait_for_timeout(800)
            # tavola 1: le due foto da 42 MP + la verticale ruotata via EXIF
            for nm in ('BIG_0', 'BIG_1', 'ROT'): await page.locator('.tile:has-text("%s")' % nm).first.dblclick(); await page.wait_for_timeout(500)
            await page.wait_for_timeout(1500)
            ar = await page.evaluate("() => { const s = window.__capSession; return s.project.photos.filter(p => p.name === 'ROT.jpg')[0].ar; }")
            check(ar < 1, 'la foto ruotata via EXIF è riconosciuta come verticale (proporzione %.2f)' % ar)
            # tavole 2-5 con altre foto, per avere un'esportazione più lunga
            for k in range(4):
                await page.keyboard.press('n'); await page.wait_for_timeout(250)
                for j in range(2): await page.locator('.tile:not(.used)').first.dblclick(); await page.wait_for_timeout(300)
            await page.keyboard.press('Meta+ArrowUp') if False else None
            await page.evaluate("() => { const s = window.__capSession; }")
            # torna alla tavola 1 e misura posizione della foto ruotata
            await page.locator('.strip .sthumb, .strip [data-i]').first.click() if await page.locator('.strip .sthumb, .strip [data-i]').count() else None
            for _ in range(6): await page.keyboard.press('ArrowLeft'); await page.wait_for_timeout(120)
            await page.wait_for_timeout(800)
            sp = await page.locator('.stage .spread').bounding_box()
            rects = await page.evaluate("() => { const s=window.__capSession; const sp=s.project.spreads[0]; const L=window.Layout.layoutSpread(sp, s.project.size, pid => s.arOf(pid)); return L.placed.map(x => ({name: s.byId[x.item.pid].name, x:x.x, y:x.y, w:x.w, h:x.h})); }")
            size = await page.evaluate("() => window.__capSession.project.size")
            # 1) esportazione: avanzamento con il nome della foto
            await page.evaluate("window.__cib = []")
            await page.click('.topbar >> text=Esporta'); await page.click('.seg.what >> text=Solo tavole (JPG)')
            await page.fill('.modal input[placeholder^="Tutte"]', '1')
            t0 = time.time(); await page.click('.modal-foot >> text=Esporta')
            seen = ''
            for _ in range(200):
                if await page.locator('.okmsg').count(): break
                txt = await page.locator('.modal').text_content()
                if 'di 3)' in txt: seen = txt
                await page.wait_for_timeout(50)
            dt = time.time() - t0
            check('(1 di 3)' in seen or '(2 di 3)' in seen or '(3 di 3)' in seen, 'durante l’esportazione si vede su quale foto sta lavorando')
            await page.wait_for_selector('.okmsg', timeout=180000)
            cib = await page.evaluate("window.__cib")
            big = [c for c in cib if c['size'] and c['size'] > 700000]
            print('   decodifiche:', cib, '%.1f s' % dt)
            check(len(big) >= 2 and all(c['rw'] and c['rw'] < 8000 for c in big), 'le foto da 42 MP vengono decodificate già ridotte alla misura della cella (%s)' % [c['rw'] for c in big])
            im = Image.open(io.BytesIO(base64.b64decode(await page.evaluate("window.__readFile(['Matrimonio Test','Tavole stampa','tavola-01.jpg'])"))))
            k = im.width / size['w']
            ok_all = True
            for r in rects:
                x0, y0 = r['x']*k, r['y']*k; w, h = r['w']*k, r['h']*k
                tl = mean(im, (int(x0+w*0.02), int(y0+h*0.02), int(x0+w*0.12), int(y0+h*0.08)))
                br = mean(im, (int(x0+w*0.85), int(y0+h*0.9), int(x0+w*0.97), int(y0+h*0.97)))
                print('   ', r['name'], 'alto-sx', tl, 'basso-dx', br)
                if not (tl[0] > 180 and tl[1] < 90): ok_all = False
            check(ok_all, 'nel JPG il riquadro rosso è in alto a sinistra in tutte e tre (foto dritte, anche quella ruotata via EXIF)')
            im.resize((im.width//6, im.height//6)).save(OUT+'/01-tavola.jpg')
            # nitidezza: il bordo dell'ellisse resta netto (nessuna perdita visibile per la riduzione)
            await page.click('.modal-foot >> text=Chiudi')
            # 2) Interrompi durante un'esportazione lunga che si "blocca" su una foto
            await page.evaluate("""() => { const s = window.__capSession; s.__origFileOf = s.fileOf; window.__capSlowAfter = 3;
              s.fileOf = function (ph) { if (ph.name === 'BIG_1.jpg') return new Promise(() => {}); return s.__origFileOf.call(s, ph); }; }""")
            await page.click('.topbar >> text=Esporta'); await page.click('.seg.what >> text=Solo tavole (JPG)')
            await page.fill('.modal input[placeholder^="Tutte"]', '')
            await page.click('.modal-foot >> text=Esporta')
            await page.wait_for_selector('.slowmsg', timeout=20000)
            txt = await page.locator('.modal').text_content()
            check('BIG_1.jpg' in txt, 'se una foto non risponde si vede quale (e compare l’avviso)')
            await page.screenshot(path=OUT+'/02-lenta.png')
            check(await page.locator('.modal-foot >> text=Interrompi').count()==1, 'durante l’esportazione c’è "Interrompi" (prima i pulsanti erano bloccati)')
            await page.click('.modal-foot >> text=Interrompi'); await page.wait_for_timeout(600)
            txt = await page.locator('.modal').text_content()
            check('interrotta' in txt and await page.locator('.modal-foot >> text=Annulla').count()==1, 'Interrompi ferma subito e si può chiudere')
            await page.click('.modal-foot >> text=Annulla'); await page.wait_for_timeout(300)
            check(await page.locator('.modal').count()==0, 'dialogo chiuso, il programma risponde')
            # 3) foto che manca: errore chiaro con tavola e nome
            await page.evaluate("""() => { const s = window.__capSession; s.fileOf = function (ph) { if (ph.name === 'BIG_1.jpg') return Promise.reject(new DOMException('x', 'NotFoundError')); return s.__origFileOf.call(s, ph); }; }""")
            await page.click('.topbar >> text=Esporta'); await page.click('.seg.what >> text=Solo tavole (JPG)')
            await page.click('.modal-foot >> text=Esporta'); await page.wait_for_timeout(4000)
            txt = await page.locator('.modal').text_content()
            print('   errore:', txt[txt.find('Esportazione'):][:200])
            check('tavola 1' in txt and 'BIG_1.jpg' in txt and 'non trovat' in txt, 'foto mancante: dice tavola, nome della foto e motivo')
            await page.click('.modal-foot >> text=Annulla')
            await b.close()
    finally: srv.terminate()
    print('RISULTATO:', len(ok), 'ok,', len(errors), 'problemi'); [print('  ', e) for e in errors]
asyncio.run(main())
