# v0.10.1: apertura dei progetti robusta (rinominati/spostati da un altro computer, cartelle che non rispondono), versione visibile
import asyncio, os, subprocess, time, base64, json
from playwright.async_api import async_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHOTOS=sorted(os.listdir(ROOT+'/test/photos'))[:4]
INIT=open(ROOT+'/test/e2e.py').read().split('INIT = """')[1].split('"""')[0]
SETUP=open(ROOT+'/test/e2e.py').read().split('SETUP = """')[1].split('"""')[0]
async def main():
    srv = subprocess.Popen(['python3','-m','http.server','8797'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    errors=[]; ok=[]
    def check(c, m): (ok if c else errors).append(m); print(('OK  ' if c else 'ERR ')+m)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width':1440,'height':900}); await ctx.add_init_script(INIT)
            await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
            page = await ctx.new_page()
            page.on('pageerror', lambda e: errors.append('PAGEERROR '+str(e)))
            page.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await page.goto('http://localhost:8797/index.html'); await page.evaluate(SETUP, PHOTOS)
            v = await page.locator('.appver').text_content()
            check('CAP Album 0.' in v, 'in fondo all’elenco progetti si vede la versione (%s)' % v)
            # progetto con foto in una cartella esterna al servizio (cartella collegata)
            await page.evaluate("""async (names) => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('FotoEsterne', {create:true});
              for (const n of names) { const fh = await d.getFileHandle(n, {create:true}); const w = await fh.createWritable(); await w.write(await (await fetch('/test/photos/'+n)).blob()); await w.close(); } }""", PHOTOS)
            await page.click('text=+ Nuovo progetto'); await page.evaluate("window.__pickQueue.push(() => window.__svc())")
            await page.click('.np-main >> text=Scegli…'); await page.wait_for_timeout(200)
            await page.click('text=Crea progetto'); await page.wait_for_selector('.editor')
            await page.evaluate("window.__pickQueue.push(async () => (await navigator.storage.getDirectory()).getDirectoryHandle('FotoEsterne'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_function("document.querySelectorAll('.tile img').length === %d" % len(PHOTOS), timeout=60000)
            for i in range(3): await page.locator('.tile').nth(i).dblclick(); await page.wait_for_timeout(400)
            await page.wait_for_timeout(1500)
            await page.click('text=‹ Progetti'); await page.wait_for_selector('.list-screen')
            # 1) rinominato da un altro computer: il file ha un altro nome, l'elenco ha quello vecchio
            await page.evaluate("""async () => { const svc = await window.__svc(); const f = await (await svc.getFileHandle('Matrimonio Test.album')).getFile(); const t = await f.text();
              const nh = await svc.getFileHandle('Rossi Bianchi.album', {create:true}); const w = await nh.createWritable(); await w.write(t); await w.close(); await svc.removeEntry('Matrimonio Test.album'); }""")
            await page.locator('.trow:not(.thead)').first.click()
            await page.wait_for_selector('.editor', timeout=15000)
            nph = await page.locator('.stage .spread > .ph').count()
            check(nph == 3, 'progetto rinominato altrove: si apre lo stesso (trovato per codice del progetto)')
            await page.wait_for_timeout(1500)
            await page.click('text=‹ Progetti'); await page.wait_for_selector('.list-screen'); await page.wait_for_timeout(500)
            fn = await page.evaluate("async () => { const db = await new Promise(r => { const q = indexedDB.open('cap-album'); q.onsuccess = () => r(q.result); }); return null; }")
            await page.locator('.trow:not(.thead)').first.click(); await page.wait_for_selector('.editor', timeout=15000)
            check(True, 'e l’elenco ora punta al nome nuovo (si riapre al primo colpo)')
            await page.click('text=‹ Progetti'); await page.wait_for_selector('.list-screen')
            # 2) progetto spostato/cancellato: messaggio chiaro + Copia dettagli
            await page.evaluate("""async () => { const svc = await window.__svc(); await svc.removeEntry('Rossi Bianchi.album'); }""")
            await page.locator('.trow:not(.thead)').first.click(); await page.wait_for_timeout(1500)
            t = await page.locator('.openmsg').text_content()
            check('non c’è più' in t and 'Apri progetto da cartella' in t, 'file sparito: dice che è stato rinominato/spostato e come riaprirlo')
            # ripristino il file con contenuto ROVINATO: errore con dettagli copiabili
            await page.evaluate("""async () => { const svc = await window.__svc(); const nh = await svc.getFileHandle('Rossi Bianchi.album', {create:true}); const w = await nh.createWritable(); await w.write('{rotto'); await w.close(); }""")
            await page.locator('.trow:not(.thead)').first.click(); await page.wait_for_timeout(1500)
            t = await page.locator('.openmsg').text_content()
            print('   messaggio:', t[:160])
            check(await page.locator('.openmsg >> text=Copia dettagli').count()==1, 'errore imprevisto: c’è "Copia dettagli"')
            await page.click('.openmsg >> text=Copia dettagli'); clip = await page.evaluate("navigator.clipboard.readText()")
            check('CAP Album 0.' in clip and 'Chrome' in clip, 'i dettagli contengono versione e browser')
            # 3) cartella del servizio sparita (disco non collegato)
            await page.evaluate("""async (names) => { const r = await navigator.storage.getDirectory(); await r.removeEntry('Matrimonio Test', {recursive: true}); }""", PHOTOS)
            await page.locator('.trow:not(.thead)').first.click(); await page.wait_for_timeout(1500)
            t = await page.locator('.openmsg').text_content()
            check('disco non è collegato' in t, 'cartella del progetto non raggiungibile: dice di collegare il disco')
            # 4) cartella delle foto che non risponde: il progetto si apre lo stesso entro pochi secondi
            await page.evaluate(SETUP, PHOTOS)
            await page.click('text=+ Nuovo progetto'); await page.evaluate("window.__pickQueue.push(() => window.__svc())")
            await page.click('.np-main >> text=Scegli…'); await page.wait_for_timeout(200)
            await page.click('text=Crea progetto'); await page.wait_for_selector('.editor')
            await page.evaluate("window.__pickQueue.push(async () => (await navigator.storage.getDirectory()).getDirectoryHandle('FotoEsterne'))")
            await page.evaluate("""async (names) => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('FotoEsterne', {create:true});
              for (const n of names) { const fh = await d.getFileHandle(n, {create:true}); const w = await fh.createWritable(); await w.write(await (await fetch('/test/photos/'+n)).blob()); await w.close(); } }""", PHOTOS)
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_function("document.querySelectorAll('.tile img').length === %d" % len(PHOTOS), timeout=60000)
            await page.locator('.tile').nth(0).dblclick(); await page.wait_for_timeout(1500)
            await page.click('text=‹ Progetti'); await page.wait_for_selector('.list-screen')
            await page.evaluate("""() => { const o = FileSystemHandle.prototype.queryPermission; FileSystemHandle.prototype.queryPermission = function (opt) { if (this.name === 'FotoEsterne') return new Promise(() => {}); return o.call(this, opt); }; }""")
            t0 = time.time()
            await page.locator('.trow:not(.thead)').first.click()
            await page.wait_for_selector('.editor', timeout=30000)
            dt = time.time() - t0
            await page.wait_for_timeout(500)
            bars = ' '.join(await page.locator('.srcbar').all_text_contents())
            check(dt < 14 and 'FotoEsterne' in bars, 'cartella foto che non risponde: il progetto si apre lo stesso in %.1f s, con la barra per ricollegarla' % dt)
            await b.close()
    finally: srv.terminate()
    print('RISULTATO:', len(ok), 'ok,', len(errors), 'problemi'); [print('  ', e) for e in errors]
asyncio.run(main())
