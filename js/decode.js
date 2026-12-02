/*
 * Lettura delle immagini in tutti i formati usati per gli album.
 * Il formato si riconosce dal contenuto del file (non dall'estensione): un HEIC rinominato .jpg funziona lo stesso.
 *  - JPEG, PNG, WebP, AVIF, GIF, BMP: li decodifica Chrome
 *  - TIFF: UTIF.js (MIT), caricato solo quando serve
 *  - HEIC/HEIF (iPhone, alcune fotocamere): libheif (LGPL-3.0, WebAssembly), caricato solo quando serve
 * Tutte le funzioni restituiscono un ImageBitmap gia' dritto (orientamento EXIF/HEIF applicato).
 */
(function (root) {
  'use strict';

  // estensioni importabili e quelle riconosciute ma non gestite (per avvisare)
  var EXT = /\.(jpe?g|png|webp|avif|gif|bmp|tiff?|hei[cf]|hif)$/i;
  var UNSUPPORTED = /\.(cr2|cr3|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|srw|dng|3fr|iiq|x3f|psd|psb)$/i;
  var PICK_TYPES = [{ description: 'Immagini', accept: {
    'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'], 'image/avif': ['.avif'],
    'image/tiff': ['.tif', '.tiff'], 'image/heic': ['.heic', '.heif', '.hif'], 'image/gif': ['.gif'], 'image/bmp': ['.bmp'] } }];

  function stripExt(name) { return String(name || '').replace(EXT, ''); }

  // ---------- riconoscimento dal contenuto ----------
  function ascii(b, o, n) { var s = ''; for (var i = 0; i < n; i++) s += String.fromCharCode(b[o + i] || 0); return s; }
  function kindOf(b) {
    if (b.length < 12) return 'unknown';
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
    if (ascii(b, 0, 4) === 'GIF8') return 'gif';
    if (b[0] === 0x42 && b[1] === 0x4D) return 'bmp';
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
    if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2A && b[3] === 0) || (b[0] === 0x4D && b[1] === 0x4D && b[2] === 0 && b[3] === 0x2A)) {
      // molti RAW (NEF, ARW, DNG, CR2) sono TIFF: si riconoscono dall'estensione prima di arrivare qui
      return 'tiff';
    }
    if (ascii(b, 0, 4) === '8BPS') return 'psd';
    if (ascii(b, 4, 4) === 'ftyp') {
      var size = (b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]) >>> 0, brands = [];
      for (var o = 8; o + 4 <= Math.min(size, b.length); o += 4) if (o !== 12) brands.push(ascii(b, o, 4));
      if (brands.indexOf('avif') >= 0 || brands.indexOf('avis') >= 0) return 'avif';
      if (brands.some(function (x) { return /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1|mif2)$/.test(x); })) return 'heic';
      if (brands.indexOf('crx ') >= 0) return 'raw';
    }
    return 'unknown';
  }
  function head(file) { return file.slice(0, 4096).arrayBuffer().then(function (buf) { return new Uint8Array(buf); }); }

  function formatError(msg) { var e = new Error(msg); e.name = 'FormatError'; return e; }

  // ---------- librerie caricate solo se servono ----------
  function libUrl(p) { return new URL(p, document.baseURI).href; }
  var scripts = {};
  function loadScript(p) {
    if (scripts[p]) return scripts[p];
    scripts[p] = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = libUrl(p);
      s.onload = function () { res(); };
      s.onerror = function () { delete scripts[p]; rej(formatError('Non riesco a caricare il lettore per questo formato (serve internet la prima volta).')); };
      document.head.appendChild(s);
    });
    return scripts[p];
  }
  var heifLib = null;
  function heif() {
    if (heifLib) return heifLib;
    // questa build vuole il file .wasm gia' scaricato (wasmBinary)
    heifLib = Promise.all([loadScript('lib/heif/libheif.js'), fetch(libUrl('lib/heif/libheif.wasm')).then(function (r) {
      if (!r.ok) throw formatError('Non riesco a scaricare il lettore HEIC (serve internet la prima volta).');
      return r.arrayBuffer();
    })]).then(function (r) {
      return new Promise(function (res, rej) {
        var t = setTimeout(function () { rej(formatError('Il lettore HEIC non si avvia.')); }, 30000);
        var m;
        try {
          m = root.libheif({
            wasmBinary: r[1],
            onRuntimeInitialized: function () { clearTimeout(t); setTimeout(function () { res(m); }, 0); },
            onAbort: function (why) { clearTimeout(t); rej(formatError('Il lettore HEIC si è fermato: ' + why)); }
          });
        } catch (e) { clearTimeout(t); rej(formatError('Il lettore HEIC non si avvia: ' + (e && e.message || e))); }
      });
    });
    heifLib.catch(function () { heifLib = null; });
    return heifLib;
  }
  function decodeHeic(file) {
    return Promise.all([heif(), file.arrayBuffer()]).then(function (r) {
      try { return decodeHeicWith(r[0], r[1]); } catch (e) { throw e instanceof Error ? e : formatError('Il file HEIC non si decodifica: ' + e); }
    });
  }
  function decodeHeicWith(lib, buf) {
    return (function (r) {
      var dec = new lib.HeifDecoder(), images = dec.decode(new Uint8Array(r[1]));
      if (!images || !images.length) throw formatError('File HEIC senza immagini leggibili.');
      var im = images.filter(function (x) { try { return x.is_primary && x.is_primary(); } catch (e) { return false; } })[0] || images[0];   // in questa build is_primary puo' mancare: la prima e' la principale
      var w = im.get_width(), h = im.get_height();
      var data = new Uint8ClampedArray(w * h * 4);
      return new Promise(function (res, rej) {
        im.display({ data: data, width: w, height: h }, function (out) {
          images.forEach(function (x) { try { x.free(); } catch (e) { } });
          if (!out) rej(formatError('Il file HEIC non si decodifica (danneggiato o variante non supportata).'));
          else res(new ImageData(data, w, h));
        });
      });
    })([lib, buf]);
  }
  function decodeTiff(file) {
    return Promise.all([loadScript('lib/utif/pako_inflate.min.js').then(function () { return loadScript('lib/utif/UTIF.js'); }), file.arrayBuffer()]).then(function (r) {
      var buf = r[1], UTIF = root.UTIF, ifds = UTIF.decode(buf);
      // la pagina piu' grande (alcuni TIFF hanno anche una miniatura)
      var best = null;
      ifds.forEach(function (ifd) {
        var w = ifd.t256 && ifd.t256[0], h = ifd.t257 && ifd.t257[0];
        if (w && h && (!best || w * h > best.w * best.h)) best = { ifd: ifd, w: w, h: h };
      });
      if (!best) throw formatError('TIFF senza immagini leggibili.');
      UTIF.decodeImage(buf, best.ifd, ifds);
      var rgba = UTIF.toRGBA8(best.ifd);
      if (!rgba || rgba.length < best.w * best.h * 4) throw formatError('TIFF in un formato interno non supportato.');
      return new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, best.w * best.h * 4), best.w, best.h);
    });
  }

  // ---------- decodifica ----------
  // opts: le opzioni di createImageBitmap (resizeWidth, resizeHeight, resizeQuality)
  function decode(file, opts) {
    var name = file && file.name || '';
    if (UNSUPPORTED.test(name)) return Promise.reject(formatError(/\.ps[db]$/i.test(name)
      ? 'PSD di Photoshop: salvalo in JPEG o TIFF per usarlo.' : 'File RAW: esportalo in JPEG (es. da Lightroom) per usarlo.'));
    return head(file).then(function (b) {
      var k = kindOf(b);
      if (k === 'heic') return decodeHeic(file).then(function (img) { return opts ? createImageBitmap(img, opts) : createImageBitmap(img); });
      if (k === 'tiff') return decodeTiff(file).then(function (img) { return opts ? createImageBitmap(img, opts) : createImageBitmap(img); });
      if (k === 'psd') throw formatError('PSD di Photoshop: salvalo in JPEG o TIFF per usarlo.');
      if (k === 'raw') throw formatError('File RAW: esportalo in JPEG (es. da Lightroom) per usarlo.');
      if (k === 'unknown' && b.length && b.every(function (x) { return x === 0; }))
        throw formatError('Il file è vuoto (solo zeri): copia non riuscita o file non ancora scaricato dal cloud.');
      return (opts ? createImageBitmap(file, opts) : createImageBitmap(file)).catch(function (e) {
        if (k === 'unknown') throw formatError('Formato non riconosciuto (il contenuto non è un’immagine).');
        throw e;
      });
    });
  }
  // Dimensioni senza decodificare tutto (solo JPEG: per gli altri null)
  function jpegDims(b) {
    var pos = 2;
    while (pos + 9 < b.length) {
      if (b[pos] !== 0xFF) return null;
      var m = b[pos + 1], len = (b[pos + 2] << 8) | b[pos + 3];
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: (b[pos + 5] << 8) | b[pos + 6], w: (b[pos + 7] << 8) | b[pos + 8] };
      pos += 2 + len;
    }
    return null;
  }
  function dims(file) {
    return file.slice(0, 524288).arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf);
      return kindOf(b) === 'jpeg' ? jpegDims(b) : null;
    });
  }

  root.ImageDecode = { EXT: EXT, UNSUPPORTED: UNSUPPORTED, PICK_TYPES: PICK_TYPES, stripExt: stripExt, kindOf: kindOf, decode: decode, dims: dims };
})(this);
