# v0.8.1: importazione robusta (file rovinati, altri formati, disco in sola lettura, errori spiegati) + browser non adatti
import asyncio, os, subprocess, time, base64, json
from playwright.async_api import async_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(os.environ.get('TMPDIR','/tmp'),'e2e21'); os.makedirs(OUT, exist_ok=True)
PHOTOS=sorted(os.listdir(ROOT+'/test/photos'))[:6]
INIT=open(ROOT+'/test/e2e.py').read().split('INIT = """')[1].split('"""')[0]
SETUP=open(ROOT+'/test/e2e.py').read().split('SETUP = """')[1].split('"""')[0]
async def main():
    srv = subprocess.Popen(['python3','-m','http.server','8791'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    errors=[]; ok=[]
    def check(c, m): (ok if c else errors).append(m); print(('OK  ' if c else 'ERR ')+m)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(); ctx = await b.new_context(viewport={'width':1280,'height':800}); await ctx.add_init_script(INIT)
            await ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
            page = await ctx.new_page()
            page.on('pageerror', lambda e: errors.append('PAGEERROR '+str(e)))
            await page.goto('http://localhost:8791/index.html'); await page.evaluate(SETUP, PHOTOS)
            # cartella "Marco": 3 JPEG buoni, 1 JPEG rovinato, 1 HEIC rinominato .jpg, 2 PNG, 1 HEIC, 1 CR3, una sottocartella con 1 JPEG
            await page.evaluate("""async (names) => { const svc = await window.__svc(); const d = await svc.getDirectoryHandle('Marco', {create:true});
              async function put(dir, n, data) { const fh = await dir.getFileHandle(n, {create:true}); const w = await fh.createWritable(); await w.write(data); await w.close(); }
              for (const n of names) await put(d, 'M_' + n, await (await fetch('/test/photos/'+n)).blob());
              await put(d, 'rovinata.jpg', new Uint8Array([255,216,255,224,1,2,3,4,5,6,7,8,9]));
              await put(d, 'iphone.jpg', new TextEncoder().encode('....ftypheic........'));
              await put(d, 'a.png', 'x'); await put(d, 'b.PNG', 'x'); await put(d, 'IMG_1.HEIC', 'x'); await put(d, 'raw.CR3', 'x');
              const sub = await d.getDirectoryHandle('Sotto', {create:true}); await put(sub, 'S_' + names[0], await (await fetch('/test/photos/'+names[0])).blob()); }""", PHOTOS[:3])
            await page.click('text=+ Nuovo progetto'); await page.evaluate("window.__pickQueue.push(() => window.__svc())")
            await page.click('.np-main >> text=Scegli…'); await page.wait_for_timeout(200)
            await page.click('text=Crea progetto'); await page.wait_for_selector('.editor')

            # 1) cartella con file problematici: importa i buoni, spiega il resto
            await page.evaluate("window.__pickQueue.push(async () => (await window.__svc()).getDirectoryHandle('Marco'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_selector('.impreport', timeout=60000)
            await page.wait_for_timeout(500)
            nt = await page.locator('.tile img').count()
            check(nt == 4, 'importate le 4 foto buone (anche dalla sottocartella), nonostante i file rovinati (%d)' % nt)
            rep = await page.locator('.impreport').text_content()
            print('   messaggio:', rep[:400])
            check('4 foto importate' in rep, 'il messaggio dice quante foto sono entrate')
            check('rovinata.jpg' in rep and 'danneggiato' in rep and 'iphone.jpg' in rep and 'HEIC' in rep and 'a.png' in rep and 'non riconosciuto' in rep, 'spiega quali foto non sono entrate e perché (file rovinati, finti PNG/HEIC)')
            check('1 CR3' in rep and 'RAW' in rep, 'avvisa che nella cartella ci sono RAW non importabili')
            await page.screenshot(path=OUT+'/01-esito.png')
            await page.wait_for_timeout(3500)
            check(await page.locator('.impreport').count()==1, 'il messaggio resta finché non lo chiudi (non sparisce dopo 2 secondi)')
            await page.click('.impreport >> text=Copia dettagli'); await page.wait_for_timeout(300)
            clip = await page.evaluate("navigator.clipboard.readText()")
            check('CAP Album 0.' in clip and 'Chrome' in clip and 'rovinata.jpg' in clip, '"Copia dettagli" copia versione, browser e file con errore')
            await page.click('.impreport .icon-btn'); await page.wait_for_timeout(200)
            check(await page.locator('.impreport').count()==0, 'la × chiude il messaggio')

            # 2) cache non scrivibile (disco in sola lettura): l'importazione riesce lo stesso
            await page.evaluate("""() => { const orig = FileSystemDirectoryHandle.prototype.getFileHandle;
              FileSystemDirectoryHandle.prototype.getFileHandle = function (n, o) { if (o && o.create && /^[thp]_/.test(n)) return Promise.reject(new DOMException('ro', 'NoModificationAllowedError')); return orig.call(this, n, o); }; }""")
            await page.evaluate("""async (n) => { const svc = await window.__svc(); const d = await svc.getDirectoryHandle('Altre', {create:true});
              for (const x of n) { const fh = await d.getFileHandle('A_' + x, {create:true}); const w = await fh.createWritable(); await w.write(await (await fetch('/test/photos/'+x)).blob()); await w.close(); } }""", PHOTOS[3:6])
            await page.evaluate("window.__pickQueue.push(async () => (await window.__svc()).getDirectoryHandle('Altre'))")
            await page.click('.photos-bar >> text=Importa cartella')
            await page.wait_for_function("document.querySelectorAll('.tile img').length === 7", timeout=60000)
            await page.wait_for_selector('.impreport', timeout=5000)
            rep = await page.locator('.impreport').text_content()
            check('non è scrivibile' in rep and 'non importat' not in rep, 'cache in sola lettura: foto importate lo stesso, con una nota')
            await page.click('.impreport .icon-btn')

            # 3) errore della cartella scelta: spiegato in italiano e persistente
            await page.evaluate("window.__pickQueue.push(() => { throw new DOMException('blocked', 'SecurityError'); })")
            await page.click('.photos-bar >> text=Importa cartella'); await page.wait_for_selector('.impreport', timeout=5000)
            rep = await page.locator('.impreport').text_content()
            check('Importazione non riuscita' in rep and 'iCloud' in rep, 'cartella vietata da Chrome: spiega il motivo (%s)' % rep[:120])
            await page.screenshot(path=OUT+'/02-errore.png')
            await page.evaluate("window.__pickQueue.push(() => { throw new DOMException('no', 'NotAllowedError'); })")
            await page.click('.photos-bar >> text=Importa cartella'); await page.wait_for_timeout(400)
            rep = await page.locator('.impreport').text_content()
            check('permesso' in rep, 'permesso negato: spiega cosa rispondere a Chrome')
            await page.evaluate("window.__pickQueue.push(() => { throw new DOMException('abort', 'AbortError'); })")
            await page.click('.impreport .icon-btn'); await page.click('.photos-bar >> text=Importa cartella'); await page.wait_for_timeout(400)
            check(await page.locator('.impreport').count()==0, 'annullando la scelta della cartella nessun messaggio di errore')

            # 4) browser non adatti: messaggio specifico
            for ua, word, label in [
                ('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', 'Safari', 'Safari'),
                ('Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:128.0) Gecko/20100101 Firefox/128.0', 'Firefox', 'Firefox'),
                ('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 'iPad', 'iPad')]:
                c2 = await b.new_context(user_agent=ua); await c2.add_init_script("delete window.showDirectoryPicker; window.showDirectoryPicker = undefined;")
                p2 = await c2.new_page(); await p2.goto('http://localhost:8791/index.html'); await p2.wait_for_selector('.unsupported')
                t = await p2.locator('.unsupported').text_content()
                check(word in t and 'giuseppecappellino.github.io' in t, '%s: messaggio specifico con l’indirizzo giusto' % label)
                if label == 'Safari': await p2.screenshot(path=OUT+'/03-safari.png')
                await c2.close()
            c3 = await b.new_context(); await c3.add_init_script("window.showDirectoryPicker = undefined; Object.defineProperty(navigator, 'brave', {value: {isBrave: () => Promise.resolve(true)}});")
            p3 = await c3.new_page(); await p3.goto('http://localhost:8791/index.html'); await p3.wait_for_selector('.unsupported')
            check('brave://flags' in await p3.locator('.unsupported').text_content(), 'Brave: spiega come attivare l’accesso alle cartelle')
            await c3.close()
            await b.close()
    finally: srv.terminate()
    print('RISULTATO:', len(ok), 'ok,', len(errors), 'problemi'); [print('  ', e) for e in errors]
asyncio.run(main())
