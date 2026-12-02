# v0.10.0: modalita' professionale (foto libere sulla tavola, calamita, righelli, misure, livelli)
import asyncio, os, subprocess, time, base64, io, json
from playwright.async_api import async_playwright
from PIL import Image, ImageStat
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(os.environ.get('TMPDIR','/tmp'),'e2e24'); os.makedirs(OUT, exist_ok=True)
PHOTOS=sorted(os.listdir(ROOT+'/test/photos'))[:8]
INIT=open(ROOT+'/test/e2e.py').read().split('INIT = """')[1].split('"""')[0]
SETUP=open(ROOT+'/test/e2e.py').read().split('SETUP = """')[1].split('"""')[0]
def mean(im, box): return [round(v) for v in ImageStat.Stat(im.crop(box).convert('RGB')).mean]
async def main():
    srv = subprocess.Popen(['python3','-m','http.server','8794'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    errors=[]; ok=[]
    def check(c, m): (ok if c else errors).append(m); print(('OK  ' if c else 'ERR ')+m)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width':1512,'height':900}); await ctx.add_init_script(INIT)
            page = await ctx.new_page()
            page.on('pageerror', lambda e: errors.append('PAGEERROR '+str(e)))
            page.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await page.goto('http://localhost:8794/index.html'); await page.evaluate(SETUP, PHOTOS)
            await page.click('text=+ Nuovo progetto'); await page.evaluate("window.__pickQueue.push(() => window.__svc())")
            await page.click('.np-main >> text=Scegli…'); await page.wait_for_timeout(200)
            await page.click('text=Crea progetto'); await page.wait_for_selector('.editor')
            await page.evaluate("window.__pickQueue.push(async () => (await window.__svc()).getDirectoryHandle('JPG'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_function("document.querySelectorAll('.tile img').length === %d" % len(PHOTOS), timeout=60000)
            for i in range(4): await page.locator('.tile').nth(i).dblclick(); await page.wait_for_timeout(450)
            await page.wait_for_timeout(1500)
            S = "window.__capSession"
            auto = await page.evaluate("() => { const s=window.__capSession, sp=s.project.spreads[0]; return window.Layout.layoutSpread(sp, s.project.size, id => s.arOf(id)).placed.map(p => [p.item.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.w.toFixed(2), +p.h.toFixed(2)]); }")
            # 1) entrata: pulsante e tasto P
            check(await page.locator('.tool.pro-tool').count()==1, 'nel pannello a sinistra c’è il pulsante "Professionale"')
            await page.click('.tool.pro-tool'); await page.wait_for_selector('.probox')
            nph = await page.locator('.pro-ph').count(); check(nph==4, 'si apre l’area di lavoro con le 4 foto nella stessa disposizione')
            check(await page.locator('.pro-ruler').count()==2, 'righelli in cm visibili')
            await page.screenshot(path=OUT+'/01-entrata.png')
            sp = await page.locator('.pro-spread').bounding_box()
            size = await page.evaluate("() => window.__capSession.project.size")
            k = sp['width'] / size['w']   # px per cm
            async def rect(i): return await page.locator('.pro-ph').nth(i).bounding_box()
            # 2) sposto la prima foto liberamente (sovrapposta alla seconda): le altre restano ferme
            MOV = (await page.evaluate("() => [...document.querySelectorAll('.pro-ph')].map(e => e.dataset.id)"))[0]
            r0 = await rect(0); r1b = await rect(1)
            await page.mouse.move(r0['x']+r0['width']/2, r0['y']+r0['height']/2); await page.mouse.down()
            await page.mouse.move(r0['x']+r0['width']/2+90, r0['y']+r0['height']/2+40, steps=10)
            await page.wait_for_timeout(150)
            lab = await page.locator('.pro-label').text_content() if await page.locator('.pro-label').count() else ''
            check('X ' in lab and 'cm' in lab, 'durante lo spostamento si vede la posizione in cm (%s)' % lab)
            await page.screenshot(path=OUT+'/02-sposta.png')
            await page.mouse.up(); await page.wait_for_timeout(200)
            r0b = await rect(0); r1a = await rect(1)
            check(abs((r0b['x']-r0['x'])-90) < 9 and r1a == r1b, 'la foto si sposta dove la metti (anche sopra un’altra), le altre restano ferme')
            # porto la foto spostata in primo piano (Maiusc + Avanti) cosi' non e' coperta
            await page.locator('.pro-bar >> text=▲ Avanti').click(modifiers=['Shift']); await page.wait_for_timeout(150)
            ids0 = await page.evaluate("() => [...document.querySelectorAll('.pro-ph')].map(e => e.dataset.id)")
            check(ids0[-1] == MOV, 'Maiusc + Avanti: la foto selezionata va in primo piano')
            async def rid(i): return await page.locator('.pro-ph[data-id="%s"]' % i).bounding_box()
            # 3) calamita: avvicino il bordo sinistro della foto al bordo sinistro di un'altra (a 4 px): si aggancia a un bordo
            others = [i for i in ids0 if i != MOV]
            r0 = await rid(MOV); r2 = await rid(others[-1])
            tx = r2['x'] + 4 - r0['x']; ty = (r2['y'] + r2['height'] + 40) - r0['y']
            await page.mouse.move(r0['x']+r0['width']/2, r0['y']+r0['height']/2); await page.mouse.down()
            await page.mouse.move(r0['x']+r0['width']/2+tx, r0['y']+r0['height']/2+ty, steps=10); await page.wait_for_timeout(120)
            gv = await page.locator('.pro-guide.v').count()
            await page.mouse.up(); await page.wait_for_timeout(150)
            r0c = await rid(MOV)
            edges = []
            for i in others:
                q = await rid(i); edges += [q['x'], q['x']+q['width']]
            edges += [sp['x'], sp['x']+sp['width'], sp['x']+sp['width']/2]
            hit = min(min(abs(r0c['x']-e), abs(r0c['x']+r0c['width']-e)) for e in edges)
            check(abs(r0c['x'] - r2['x']) < 1 and gv >= 1, 'calamita: il bordo si aggancia a quello dell’altra foto, con la linea guida azzurra')
            # con Alt niente aggancio
            r0 = await rid(MOV)
            await page.mouse.move(r0['x']+r0['width']/2, r0['y']+r0['height']/2); await page.mouse.down()
            await page.keyboard.down('Alt'); await page.mouse.move(r0['x']+r0['width']/2+4, r0['y']+r0['height']/2, steps=4); await page.mouse.up(); await page.keyboard.up('Alt')
            r0d = await rid(MOV)
            check(abs((r0d['x']-r0['x'])-4) < 1, 'tenendo Alt la calamita si disattiva (spostamento fine)')
            # 4) ridimensiono dall'angolo: compare la misura, la foto non si deforma
            await page.fill('input[aria-label="Posizione X"]', '4'); await page.keyboard.press('Tab')
            await page.fill('input[aria-label="Posizione Y"]', '4'); await page.keyboard.press('Tab'); await page.wait_for_timeout(150)
            r0d = await rid(MOV)
            se = await page.locator('.ph-h.se').bounding_box()
            await page.mouse.move(se['x']+6, se['y']+6); await page.mouse.down(); await page.mouse.move(se['x']+6-60, se['y']+6-30, steps=8); await page.wait_for_timeout(100)
            lab = await page.locator('.pro-label').text_content()
            check('×' in lab and 'cm' in lab, 'ridimensionando si vedono le misure in cm (%s)' % lab)
            await page.mouse.up(); await page.wait_for_timeout(150)
            r0e = await rid(MOV)
            check(r0e['width'] < r0d['width'] - 40, 'la cornice si rimpicciolisce (resta bianco intorno, nessuna ricomposizione)')
            # 5) posizione precisa dai campi
            await page.fill('input[aria-label="Posizione X"]', '2'); await page.keyboard.press('Tab')
            await page.fill('input[aria-label="Posizione Y"]', '3'); await page.keyboard.press('Tab')
            await page.wait_for_timeout(150)
            r0f = await rid(MOV)
            check(abs((r0f['x']-sp['x'])/k - 2) < 0.05 and abs((r0f['y']-sp['y'])/k - 3) < 0.05, 'i campi X/Y mettono la foto esattamente a 2 × 3 cm')
            # 6) proporzioni 1:1
            await page.click('.pro-bar >> text=Proporzioni ▾'); await page.click('.pmenu >> text=1:1'); await page.wait_for_timeout(150)
            r0g = await rid(MOV)
            check(abs(r0g['width'] - r0g['height']) < 1.5, 'Proporzioni 1:1: la cornice diventa quadrata')
            # 7) livelli: porta in fondo
            await page.locator('.pro-bar >> text=▼ Indietro').click(modifiers=['Shift']); await page.wait_for_timeout(150)
            idx2 = await page.evaluate("() => [...document.querySelectorAll('.pro-ph')].map(e => e.dataset.id)")
            check(idx2[0] == MOV, 'Maiusc + Indietro: la foto va in fondo ai livelli')
            idx = [MOV]
            # 8) mano: sposto la foto dentro la cornice (la cornice resta ferma)
            await page.keyboard.press('h')
            crop0 = await page.evaluate("() => document.querySelector('.pro-ph.sel img, .pro-ph img').style.transform")
            sel_id = idx[0]
            ph0 = page.locator('.pro-ph[data-id="%s"]' % sel_id); bb = await ph0.bounding_box()
            await page.mouse.move(bb['x']+bb['width']/2, bb['y']+bb['height']/2); await page.mouse.down(); await page.mouse.move(bb['x']+bb['width']/2-40, bb['y']+bb['height']/2, steps=6); await page.mouse.up()
            bb2 = await ph0.bounding_box()
            t2 = await ph0.locator('img').evaluate("e => e.style.transform")
            check(bb2 == bb and t2 != crop0, 'strumento Mano: la foto scorre dentro la cornice, la cornice resta ferma')
            await page.keyboard.press('v')
            # 9) annulla / ripeti interni
            await page.keyboard.press('Meta+z'); await page.wait_for_timeout(100)
            t3 = await ph0.locator('img').evaluate("e => e.style.transform")
            check(t3 != t2, '⌘Z annulla l’ultimo passaggio dentro la modalità professionale')
            await page.keyboard.press('Meta+Shift+z'); await page.wait_for_timeout(100)
            await page.screenshot(path=OUT+'/03-prima-conferma.png')
            pro_rects = await page.evaluate("() => { const s=document.querySelector('.pro-spread').getBoundingClientRect(); return [...document.querySelectorAll('.pro-ph')].map(e => { const r=e.getBoundingClientRect(); return [e.dataset.id, (r.x-s.x)/s.width, (r.y-s.y)/s.height, r.width/s.width, r.height/s.height]; }); }")
            # 10) Conferma: la tavola resta così nell'editor e nel file
            await page.click('.pro-bar >> text=✓ Conferma'); await page.wait_for_timeout(1500)
            check(await page.locator('.probox').count()==0, 'Conferma chiude la modalità professionale')
            check(await page.locator('.counter >> text=pro').count()==1, 'il contatore delle combinazioni dice "pro"')
            ed = await page.evaluate("() => { const s=document.querySelector('.stage .spread').getBoundingClientRect(); return [...document.querySelectorAll('.stage .spread > .ph')].map(e => { const r=e.getBoundingClientRect(); return [(r.x-s.x)/s.width, (r.y-s.y)/s.height, r.width/s.width, r.height/s.height]; }); }")
            same = all(any(abs(a[0]-q[1])<0.004 and abs(a[1]-q[2])<0.004 and abs(a[2]-q[3])<0.004 for q in pro_rects) for a in ed)
            check(same and len(ed)==4, 'nell’impaginatore la tavola è identica a quella confermata')
            album = json.loads(base64.b64decode(await page.evaluate("window.__readFile(['Matrimonio Test','Matrimonio Test.album'])")))
            check(album['spreads'][0].get('free') and len(album['spreads'][0]['free']['rects'])==4, 'posizioni libere salvate nel progetto')
            await page.screenshot(path=OUT+'/04-editor.png')
            # 11) esportazione uguale
            await page.click('.topbar >> text=Esporta'); await page.click('.seg.what >> text=Solo tavole (JPG)')
            await page.fill('.modal input[placeholder^="Tutte"]', '1')
            await page.click('.modal-foot >> text=Esporta'); await page.wait_for_selector('.okmsg', timeout=180000)
            im = Image.open(io.BytesIO(base64.b64decode(await page.evaluate("window.__readFile(['Matrimonio Test','Tavole stampa','tavola-01.jpg'])"))))
            await page.click('.modal-foot >> text=Chiudi')
            # angolo in alto a sinistra della foto in primo piano: deve essere foto (non bianco) appena dentro, bianco appena fuori se libero
            top = pro_rects[-1]
            x0 = int(top[1]*im.width); y0 = int(top[2]*im.height); w = int(top[3]*im.width); h = int(top[4]*im.height)
            inside = mean(im, (x0+int(w*.3), y0+int(h*.3), x0+int(w*.7), y0+int(h*.7)))
            scr = Image.open(io.BytesIO(await page.screenshot(clip=await page.locator('.stage .spread').bounding_box())))
            sx0 = int(top[1]*scr.width); sy0 = int(top[2]*scr.height); sw = int(top[3]*scr.width); sh = int(top[4]*scr.height)
            inside_s = mean(scr, (sx0+int(sw*.3), sy0+int(sh*.3), sx0+int(sw*.7), sy0+int(sh*.7)))
            check(all(abs(a-b) < 14 for a, b in zip(inside, inside_s)), 'esportazione: la foto in primo piano è nella stessa posizione (colore %s vs schermo %s)' % (inside, inside_s))
            # 12) in automatico resta com'è... finché non la modifico
            await page.keyboard.press('ArrowRight'); await page.wait_for_timeout(300); await page.keyboard.press('ArrowLeft'); await page.wait_for_timeout(500)
            check(await page.locator('.counter >> text=pro').count()==1, 'cambiando tavola e tornando, resta in modalità professionale')
            await page.click('.tool >> text=B/N') if await page.locator('.tool >> text=B/N').count() else None
            await page.wait_for_timeout(300)
            check(await page.locator('.counter >> text=pro').count()==1, 'il bianco e nero non la ricompone')
            await page.keyboard.press('Meta+z'); await page.wait_for_timeout(300)
            await page.keyboard.press('ArrowDown'); await page.wait_for_timeout(600)
            check(await page.locator('.counter >> text=pro').count()==0, 'cambiando combinazione (↓) torna automatica')
            await page.keyboard.press('Meta+z'); await page.wait_for_timeout(600)
            check(await page.locator('.counter >> text=pro').count()==1, '⌘Z riporta la tavola professionale')
            # 13) Annulla non salva
            await page.keyboard.press('p'); await page.wait_for_selector('.probox')
            r = await rect(1)
            await page.mouse.move(r['x']+r['width']/2, r['y']+r['height']/2); await page.mouse.down(); await page.mouse.move(r['x']+r['width']/2+120, r['y']+r['height']/2+60, steps=6); await page.mouse.up()
            await page.click('.pro-bar >> text=✕ Annulla'); await page.wait_for_timeout(500)
            ed2 = await page.evaluate("() => { const s=document.querySelector('.stage .spread').getBoundingClientRect(); return [...document.querySelectorAll('.stage .spread > .ph')].map(e => { const r=e.getBoundingClientRect(); return [(r.x-s.x)/s.width, (r.y-s.y)/s.height, r.width/s.width, r.height/s.height]; }); }")
            check(await page.locator('.probox').count()==0 and all(abs(a-b)<0.002 for x, y in zip(ed, ed2) for a, b in zip(x, y)), '"Annulla" esce senza cambiare la tavola')
            # 14) stessa spaziatura (indicatore rosa)
            await page.keyboard.press('n'); await page.wait_for_timeout(300)
            for i in range(3): await page.locator('.tile:not(.used)').first.dblclick(); await page.wait_for_timeout(400)
            await page.keyboard.press('p'); await page.wait_for_selector('.probox'); await page.wait_for_timeout(300)
            # porto tre foto in fila con spazi: imposto via campi
            ids = await page.evaluate("() => [...document.querySelectorAll('.pro-ph')].map(e => e.dataset.id)")
            for i, (x, y) in enumerate([(2, 4), (14, 4), (40, 4)]):
                await page.locator('.pro-ph').nth(i).click(); await page.wait_for_timeout(80)
                await page.fill('input[aria-label="Posizione L"]', '10'); await page.keyboard.press('Tab')
                await page.fill('input[aria-label="Posizione A"]', '8'); await page.keyboard.press('Tab')
                await page.fill('input[aria-label="Posizione X"]', str(x)); await page.keyboard.press('Tab')
                await page.fill('input[aria-label="Posizione Y"]', str(y)); await page.keyboard.press('Tab')
            await page.wait_for_timeout(200)
            # spazio fra 1a e 2a = 2 cm; trascino la 3a vicino a 2 cm dalla 2a (a 27,4 invece di 26)
            sp = await page.locator('.pro-spread').bounding_box(); k = sp['width'] / size['w']
            r3_ = await rect(2)
            await page.mouse.move(r3_['x']+r3_['width']/2, r3_['y']+r3_['height']/2); await page.mouse.down()
            await page.mouse.move(r3_['x']+r3_['width']/2 - (40-26.15)*k, r3_['y']+r3_['height']/2 + 0.2*k, steps=12); await page.wait_for_timeout(150)
            neq = await page.locator('.pro-eq').count()
            await page.screenshot(path=OUT+'/05-spaziatura.png')
            await page.mouse.up(); await page.wait_for_timeout(150)
            r3b = await rect(2)
            xcm = (r3b['x']-sp['x'])/k
            check(neq >= 2 and abs(xcm-26) < 0.05, 'stessa spaziatura: si aggancia a 2 cm come fra le altre, con gli indicatori rosa (x = %.2f cm)' % xcm)
            await page.click('.pro-bar >> text=✓ Conferma'); await page.wait_for_timeout(800)
            await b.close()
    finally: srv.terminate()
    print('RISULTATO:', len(ok), 'ok,', len(errors), 'problemi'); [print('  ', e) for e in errors]
asyncio.run(main())
