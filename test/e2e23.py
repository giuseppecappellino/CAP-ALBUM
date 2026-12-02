# v0.9.0: tutti i formati immagine (PNG, WebP, AVIF, TIFF, HEIC anche rinominato .jpg), permessi del Mac spiegati,
# errori di salvataggio spiegati, cartella sbagliata e foto non leggibili segnalate (niente piu' foto sgranate in silenzio)
import asyncio, os, subprocess, time, base64, io
from playwright.async_api import async_playwright
from PIL import Image, ImageStat
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(os.environ.get('TMPDIR','/tmp'),'e2e23'); os.makedirs(OUT, exist_ok=True)
PHOTOS=sorted(os.listdir(ROOT+'/test/photos'))[:4]
FORMATS=sorted(os.listdir(ROOT+'/test/formats'))
INIT=open(ROOT+'/test/e2e.py').read().split('INIT = """')[1].split('"""')[0]
SETUP=open(ROOT+'/test/e2e.py').read().split('SETUP = """')[1].split('"""')[0]
def mean(im, box): return [round(v) for v in ImageStat.Stat(im.crop(box).convert('RGB')).mean]
async def main():
    srv = subprocess.Popen(['python3','-m','http.server','8793'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    errors=[]; ok=[]
    def check(c, m): (ok if c else errors).append(m); print(('OK  ' if c else 'ERR ')+m)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width':1440,'height':900}); await ctx.add_init_script(INIT)
            page = await ctx.new_page()
            page.on('pageerror', lambda e: errors.append('PAGEERROR '+str(e)))
            await page.goto('http://localhost:8793/index.html'); await page.evaluate(SETUP, PHOTOS)
            await page.evaluate("""async (names) => { const svc = await window.__svc(); const d = await svc.getDirectoryHandle('Formati', {create:true});
              for (const n of names) { const fh = await d.getFileHandle(n, {create:true}); const w = await fh.createWritable(); await w.write(await (await fetch('/test/formats/'+n)).blob()); await w.close(); } }""", FORMATS)
            await page.click('text=+ Nuovo progetto'); await page.evaluate("window.__pickQueue.push(() => window.__svc())")
            await page.click('.np-main >> text=Scegli…'); await page.wait_for_timeout(200)
            await page.click('text=Crea progetto'); await page.wait_for_selector('.editor')
            # 1) importazione di tutti i formati
            t0 = time.time()
            await page.evaluate("window.__pickQueue.push(async () => (await window.__svc()).getDirectoryHandle('Formati'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_selector('.impreport', timeout=120000); await page.wait_for_timeout(800)
            print('   importazione %.1f s' % (time.time()-t0))
            names = await page.evaluate("() => window.__capSession.project.photos.map(p => p.name + ':' + p.ar.toFixed(2))")
            print('   importate:', names)
            got = {n.split(':')[0] for n in names}
            want = {'F_png.png','F_webp.webp','F_avif.avif','F_tiff_lzw.tif','F_tiff_zip.tiff','F_heic.heic','F_finto.jpg'}
            check(want <= got, 'importati PNG, WebP, AVIF, TIFF (LZW e ZIP), HEIC e un HEIC rinominato .jpg (%d)' % len(got & want))
            check(any(n.startswith('F_heic.heic:0.67') for n in names), 'HEIC verticale riconosciuto come verticale')
            rep = await page.locator('.impreport').text_content()
            check('1 CR3' in rep and '1 PSD' in rep and 'RAW' in rep, 'RAW e PSD segnalati come non importabili')
            await page.screenshot(path=OUT+'/01-formati.png')
            await page.click('.impreport .icon-btn')
            # miniature: il quadrato rosso e' in alto a sinistra in tutte
            tiles = await page.evaluate("""async () => { const out = {}; for (const t of document.querySelectorAll('.tile')) { const im = t.querySelector('img'); const nm = t.textContent.trim();
              if (!im) { out[nm] = null; continue; } await im.decode().catch(()=>{}); const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
              const p = x.getImageData(Math.round(c.width*0.04), Math.round(c.width*0.04), 1, 1).data; out[nm] = [p[0], p[1], p[2], c.width, c.height]; } return out; }""")
            print('   miniature:', tiles)
            check(all(v and v[0] > 170 and v[1] < 90 for v in tiles.values()), 'tutte le miniature corrette e dritte')
            # 2) in tavola e in esportazione
            for i in range(7): await page.locator('.tile').nth(i).dblclick(); await page.wait_for_timeout(500)
            await page.wait_for_timeout(2500)
            rects = await page.evaluate("() => { const s=window.__capSession; const sp=s.project.spreads[0]; const L=window.Layout.layoutSpread(sp, s.project.size, pid => s.arOf(pid)); return L.placed.map(x => ({name: s.byId[x.item.pid].name, x:x.x, y:x.y, w:x.w, h:x.h})); }")
            size = await page.evaluate("() => window.__capSession.project.size")
            prev = await page.evaluate("() => Object.keys(window.__capSession.previews).length")
            check(prev >= 7, 'anteprime nitide create anche per i formati nuovi (%d)' % prev)
            await page.click('.topbar >> text=Esporta'); await page.click('.seg.what >> text=Solo tavole (JPG)')
            await page.fill('.modal input[placeholder^="Tutte"]', '1')
            await page.click('.modal-foot >> text=Esporta'); await page.wait_for_selector('.okmsg, .modal .error', timeout=180000)
            im = Image.open(io.BytesIO(base64.b64decode(await page.evaluate("window.__readFile(['Matrimonio Test','Tavole stampa','tavola-01.jpg'])"))))
            k = im.width / size['w']; good = True
            for r in rects:
                x0, y0, w, h = r['x']*k, r['y']*k, r['w']*k, r['h']*k
                tl = mean(im, (int(x0+w*0.02), int(y0+h*0.02), int(x0+w*0.08), int(y0+h*0.06)))
                if not (tl[0] > 170 and tl[1] < 90): good = False; print('    ERR', r['name'], tl)
            check(good, 'esportazione: tutti i formati compaiono corretti nella tavola JPG')
            im.resize((im.width//6, im.height//6)).save(OUT+'/02-tavola.jpg')
            await page.click('.modal-foot >> text=Chiudi')
            # 3) il Mac non lascia leggere il disco (permessi): spiegazione con la strada nelle Impostazioni
            await page.evaluate("""async (names) => { const svc = await window.__svc(); const d = await svc.getDirectoryHandle('SSD Marco', {create:true});
              for (const n of names) { const fh = await d.getFileHandle('MAR' + n, {create:true}); const w = await fh.createWritable(); await w.write(await (await fetch('/test/photos/'+n)).blob()); await w.close(); }
              const os = File.prototype.slice; File.prototype.slice = function () { const r = os.apply(this, arguments); if (this.name.startsWith('MAR')) r.__deny = true; return r; };
              const oa = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function () { if (this.__deny || (this.name && this.name.startsWith('MAR'))) return Promise.reject(new DOMException('The requested file could not be read', 'NotReadableError')); return oa.call(this); }; }""", PHOTOS[:3])
            await page.evaluate("window.__pickQueue.push(async () => (await window.__svc()).getDirectoryHandle('SSD Marco'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_selector('.impreport', timeout=60000)
            rep = await page.locator('.impreport').text_content()
            check('3 foto non importate' in rep and 'Volumi rimovibili' in rep and 'Privacy' in rep, 'disco non leggibile per i permessi del Mac: lo dice e spiega dove attivarli')
            await page.screenshot(path=OUT+'/03-permessi.png')
            await page.click('.impreport .icon-btn')
            # 4) salvataggio impossibile: spiegato subito
            await page.evaluate("""() => { const oc = FileSystemFileHandle.prototype.createWritable; window.__ocw = oc;
              FileSystemFileHandle.prototype.createWritable = function () { if (this.name.endsWith('.album')) return Promise.reject(new DOMException('no', 'NoModificationAllowedError')); return oc.apply(this, arguments); }; }""")
            await page.keyboard.press('n'); await page.wait_for_timeout(2500)
            check(await page.locator('.topbar >> text=perché?').count()==1, 'errore di salvataggio: accanto c’è "perché?"')
            rep = await page.locator('.impreport').text_content() if await page.locator('.impreport').count() else ''
            check('non si salva' in rep and 'Volumi rimovibili' in rep and 'non chiuderla' in rep, 'il motivo compare da solo, con la soluzione')
            await page.screenshot(path=OUT+'/04-salvataggio.png')
            await page.evaluate("() => { FileSystemFileHandle.prototype.createWritable = window.__ocw; }")
            await page.click('.impreport .icon-btn'); await page.keyboard.press('Meta+z'); await page.wait_for_timeout(2500)
            check(await page.locator('.topbar >> text=perché?').count()==0, 'quando il disco torna scrivibile l’errore sparisce')
            # 5) altro computer: cartella foto collegata ma sbagliata -> avviso (prima: foto sgranate senza avviso)
            await page.evaluate("""async (names) => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('Esterno', {create:true}); await r.getDirectoryHandle('Altra', {create:true});
              for (const n of names) { const fh = await d.getFileHandle('E_' + n, {create:true}); const w = await fh.createWritable(); await w.write(await (await fetch('/test/photos/'+n)).blob()); await w.close(); } }""", PHOTOS[:2])
            await page.evaluate("window.__pickQueue.push(async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Esterno'))")
            await page.click('.photos-bar >> text=Importa cartella'); await page.wait_for_timeout(2500)
            if await page.locator('.impreport').count(): await page.click('.impreport .icon-btn')
            await page.evaluate("""async () => { const s = window.__capSession; const src = s.project.sources.filter(x => x.name === 'Esterno')[0];
              s.srcHandles[src.id] = await (await navigator.storage.getDirectory()).getDirectoryHandle('Altra'); await s.verifySources(); }""")
            await page.wait_for_timeout(400)
            txt = ' '.join(await page.locator('.srcbar').all_text_contents())
            check('le foto del progetto non ci sono' in txt and 'Ricollega' in txt, 'cartella foto sbagliata: avviso con "Ricollega…"')
            await page.evaluate("""async () => { const s = window.__capSession; const src = s.project.sources.filter(x => x.name === 'Esterno')[0];
              s.srcHandles[src.id] = await (await navigator.storage.getDirectory()).getDirectoryHandle('Esterno'); s.srcState[src.id] = 'ok'; s.notify(); }""")
            # 5b) le anteprime delle foto in tavola vengono preparate da sole nella cache (per l'altro computer)
            await page.wait_for_timeout(3000)
            np_ = await page.evaluate("async () => { const c = await (await (await window.__svc()).getDirectoryHandle('.impaginatore')).getDirectoryHandle('cache'); let n = 0; for await (const [k] of c.entries()) if (k.startsWith('p_')) n++; return n; }")
            check(np_ >= 7, 'anteprime nitide delle foto in tavola salvate nella cartella del servizio (%d): su un altro computer la tavola è subito nitida' % np_)
            # 6) originali non leggibili (es. permessi su un altro Mac): banner invece di foto sgranate in silenzio
            for _ in range(4): await page.keyboard.press('ArrowLeft'); await page.wait_for_timeout(150)
            await page.evaluate("""async () => { const s = window.__capSession; s.__fo = s.fileOf; s.fileOf = (ph) => Promise.reject(new DOMException('x', 'NotReadableError'));
              for (const k of Object.keys(s.previews)) { URL.revokeObjectURL(s.previews[k]); delete s.previews[k]; }
              const c = await (await (await window.__svc()).getDirectoryHandle('.impaginatore')).getDirectoryHandle('cache'); const del = []; for await (const [n] of c.entries()) if (n.startsWith('p_')) del.push(n); for (const n of del) await c.removeEntry(n);
              s.pending = {}; s.notify(); }""")
            await page.wait_for_timeout(2500)
            bars = await page.locator('.srcbar').all_text_contents()
            print('   barre:', [x[:110] for x in bars])
            check(any('non si leggono dal disco' in x and 'sgranata' in x for x in bars), 'foto non leggibili: barra che lo dice (sgranate, non esportabili) con il motivo')
            await page.screenshot(path=OUT+'/05-non-leggibili.png')
            await page.evaluate("() => { const s = window.__capSession; s.fileOf = s.__fo; }")
            await page.click('.srcbar >> text=Riprova'); await page.wait_for_timeout(3000)
            bars = await page.locator('.srcbar').all_text_contents()
            check(not any('non si leggono' in x for x in bars), '"Riprova": risolto il problema, la barra sparisce e le anteprime tornano')
            await b.close()
    finally: srv.terminate()
    print('RISULTATO:', len(ok), 'ok,', len(errors), 'problemi'); [print('  ', e) for e in errors]
asyncio.run(main())
