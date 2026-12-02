/*
 * Sessione di lavoro su un progetto aperto: dati, salvataggio automatico,
 * annulla/ripeti, cartelle delle foto, miniature e anteprime.
 */
(function (root) {
  'use strict';
  var Store = root.Store, Layout = root.Layout;
  var SKIP_DIRS = { 'Tavole stampa': 1 };

  function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function newSpread(style) {
    return { id: uid(), eng: 4, items: [], split: false, s: clone(style), sL: clone(style), sR: clone(style), combo: 0, comboL: 0, comboR: 0 };
  }

  function newProject(o) {
    var style = { gap: o.gap, margin: o.margin, border: o.border, borderColor: '#ffffff', mode: 'fit', align: 'center' };
    var size = o.measure === 'single' ? { w: o.inputW * 2, h: o.inputH } : { w: o.inputW, h: o.inputH };
    var spreads = [];
    for (var i = 0; i < o.sheets; i++) spreads.push(newSpread(style));
    return {
      format: 'impaginatore-album', version: 2, id: uid(), name: o.name,
      measure: o.measure, inputW: o.inputW, inputH: o.inputH, size: size,
      style: style, safety: { enabled: !!o.safetyOn, show: !!o.safetyOn, top: o.safety.top, bottom: o.safety.bottom, left: o.safety.left, right: o.safety.right },
      useChapters: !!o.useChapters, chapters: [], sources: [], photos: [], spreads: spreads,
      createdAt: Date.now(), updatedAt: Date.now()
    };
  }

  // Aggiorna progetti creati con versioni precedenti.
  function migrate(p) {
    p.sources = p.sources || [];
    p.chapters = p.chapters || [];
    p.spreads.forEach(function (sp) {
      sp.items.forEach(function (it) { if (!it.id) it.id = uid(); });
      if (!sp.sL) sp.sL = clone(sp.s);
      if (!sp.sR) sp.sR = clone(sp.s);
    });
    p.version = 2;
    return p;
  }

  // Cambia il formato del progetto. o = { measure, inputW, inputH, reflow, scaleStyle }
  //  reflow false: ogni tavola tiene la sua disposizione, che si adatta alle nuove proporzioni
  //  reflow true:  tutte le tavole si rimpaginano da capo per il nuovo formato (impaginazione automatica)
  // Testi: posizione e larghezza in proporzione, corpo scalato con la scala media del formato.
  // Spacco, margini e bordi: restano in cm, oppure in proporzione con scaleStyle.
  function resizeProject(p, o) {
    var old = p.size;
    var size = o.measure === 'single' ? { w: o.inputW * 2, h: o.inputH } : { w: o.inputW, h: o.inputH };
    var sx = size.w / old.w, sy = size.h / old.h, k = Math.sqrt(sx * sy);   // scala media (per area): non rimpicciolisce troppo se cambiano le proporzioni
    function r2(v) { return Math.round(v * 100) / 100; }
    function scaleSt(st) {
      if (!st || !o.scaleStyle) return;
      ['gap', 'margin', 'fmargin', 'border'].forEach(function (f) { if (st[f]) st[f] = r2(st[f] * k); });
    }
    p.measure = o.measure; p.inputW = o.inputW; p.inputH = o.inputH; p.size = size;
    if (o.scaleStyle) scaleSt(p.style);
    p.spreads.forEach(function (sp) {
      if (o.scaleStyle) { scaleSt(sp.s); scaleSt(sp.sL); scaleSt(sp.sR); }
      if (o.reflow) {
        delete sp.tree; delete sp.treeL; delete sp.treeR;
        sp.combo = 0; sp.comboL = 0; sp.comboR = 0; sp.eng = 4;
      }
      (sp.texts || []).forEach(function (t) {
        t.x = r2(t.x * sx); t.y = r2(t.y * sy); t.w = r2((t.w || 10) * sx);
        t.size = Math.max(4, Math.round((t.size || 24) * k * 2) / 2);
      });
    });
    p.updatedAt = Date.now();
    return p;
  }

  function sizeLabel(p) {
    var f = function (n) { return String(Math.round(n * 100) / 100).replace('.', ','); };
    return f(p.inputW) + ' × ' + f(p.inputH) + ' cm';
  }

  function Session(service, fileName, project, entryId) {
    this.service = service; this.fileName = fileName; this.project = migrate(project); this.entryId = entryId || project.id;
    this.thumbs = {}; this.thumbsHi = {}; this.previews = {}; this.pending = {}; this.hiQueue = []; this.hiBusy = 0; this.hiFail = {};
    this.undoStack = []; this.redoStack = [];
    this.listeners = []; this.version = 0;
    this.saveState = 'saved'; this.saveTimer = null; this.saving = null;
    this.progress = null;
    this.srcHandles = {}; this.srcState = {}; this.roots = [];
    this.byId = {};
    var self = this;
    this.project.photos.forEach(function (ph) { self.byId[ph.id] = ph; });
  }
  var S = Session.prototype;

  S.on = function (fn) { var l = this.listeners; l.push(fn); return function () { var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }; };
  S.notify = function () { this.version++; var v = this.version; this.listeners.slice().forEach(function (f) { f(v); }); };
  // notifica al prossimo fotogramma (per trascinamenti e cursori fluidi)
  S.notifySoon = function () {
    var self = this;
    if (this._raf) return;
    this._raf = requestAnimationFrame(function () { self._raf = null; self.notify(); });
  };

  S.snapshot = function () {
    var p = this.project;
    // capitoli per foto (per id): l'annulla resta corretto anche dopo aver tolto foto dalla libreria
    var pc = {}; p.photos.forEach(function (x) { if (x.chapter) pc[x.id] = x.chapter; });
    return JSON.stringify({ spreads: p.spreads, chapters: p.chapters, pc: pc, safety: p.safety, fmt: { measure: p.measure, inputW: p.inputW, inputH: p.inputH, size: p.size, style: p.style } });
  };
  S.restore = function (snap) {
    var d = JSON.parse(snap), p = this.project;
    p.spreads = d.spreads; p.chapters = d.chapters; p.safety = d.safety;
    if (d.fmt) { p.measure = d.fmt.measure; p.inputW = d.fmt.inputW; p.inputH = d.fmt.inputH; p.size = d.fmt.size; p.style = d.fmt.style; }
    var arr = Array.isArray(d.pc);
    p.photos.forEach(function (x, i) { x.chapter = (arr ? d.pc[i] : d.pc[x.id]) || null; });
  };
  S.commit = function (fn, opts) {
    if (!(opts && opts.noUndo)) this.pushUndo();
    fn(this.project);
    this.changed();
  };
  S.pushUndo = function () {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  };
  S.undo = function () { if (!this.undoStack.length) return false; this.redoStack.push(this.snapshot()); this.restore(this.undoStack.pop()); this.changed(); return true; };
  S.redo = function () { if (!this.redoStack.length) return false; this.undoStack.push(this.snapshot()); this.restore(this.redoStack.pop()); this.changed(); return true; };

  S.changed = function () {
    this.project.updatedAt = Date.now();
    this.saveState = 'dirty';
    this.notify();
    var self = this;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(function () { self.save(); }, 700);
  };

  // I salvataggi vengono messi in fila: mai due scritture insieme sullo stesso file.
  S.save = function () {
    var self = this;
    clearTimeout(this.saveTimer);
    var run = function () {
      self.saveState = 'saving'; self.notify();
      var json = JSON.stringify(self.project, null, 1);
      return Store.writeFile(self.service, self.fileName, json).then(function () {
        if (self.saveState === 'saving') self.saveState = 'saved';
        return self.updateEntry();
      }).catch(function (e) { console.error(e); self.saveState = 'error'; self.saveError = e; })
        .then(function () { self.notify(); });
    };
    this.saving = (this.saving || Promise.resolve()).then(run, run);
    return this.saving;
  };

  S.updateEntry = function () {
    var p = this.project, self = this;
    var entry = {
      id: this.entryId, name: p.name, fileName: this.fileName, handle: this.service, folderName: this.service.name,
      summary: { size: sizeLabel(p), measure: p.measure, sheets: p.spreads.length, photos: p.photos.length },
      updatedAt: p.updatedAt || Date.now()
    };
    var roots = this.roots, i = 0;
    function next() {
      if (i >= roots.length) return null;
      var r = roots[i++];
      return r.handle.resolve(self.service).then(function (rel) { if (!rel) return next(); entry.rootId = r.id; entry.rootName = r.name; entry.rel = rel; }, next);
    }
    return Promise.resolve(next()).then(function () { return Store.Projects.put(entry); });
  };

  // Cambia il nome del progetto e rinomina il file .album nella cartella del servizio.
  S.rename = function (name) {
    var self = this, old = this.fileName, nf = Store.projectFileName(name);
    var exists = nf.toLowerCase() === old.toLowerCase() ? Promise.resolve(false)
      : this.service.getFileHandle(nf).then(function () { return true; }, function () { return false; });
    return exists.then(function (ex) {
      if (ex) throw new Error('Nella cartella «' + self.service.name + '» c’è già un progetto chiamato «' + name + '».');
      self.project.name = name; self.fileName = nf;
      return self.save();
    }).then(function () {
      if (self.saveState === 'error') throw new Error('Salvataggio non riuscito');
      if (nf !== old) return self.service.removeEntry(old).catch(function () { });
    });
  };
  S.arOf = function (pid) { var ph = this.byId[pid]; return ph && ph.ar; };

  S.usedCount = function () {
    var used = {};
    this.project.spreads.forEach(function (sp) { sp.items.forEach(function (it) { used[it.pid] = (used[it.pid] || 0) + 1; }); });
    return used;
  };

  // ---------- cartelle delle foto ----------
  function srcKey(self, id) { return 'src:' + self.project.id + ':' + id; }

  // Cerca una cartella foto dentro gli archivi collegati (stesso percorso relativo).
  S.findInRoots = function (src) {
    var self = this;
    if (!src.rel) return Promise.resolve(null);
    var roots = this.roots.slice().sort(function (a, b) { return (b.name === src.root ? 1 : 0) - (a.name === src.root ? 1 : 0); });
    var i = 0;
    function next() {
      if (i >= roots.length) return null;
      var r = roots[i++];
      return Store.dirAt(r.handle, src.rel, false).then(function (d) { return d; }, next);
    }
    return Promise.resolve(next());
  };
  // Ricorda dove si trova la cartella rispetto a un archivio, cosi' un altro Mac la ritrova.
  S.tagRoot = function (src, dir) {
    var roots = this.roots, i = 0;
    function next() {
      if (i >= roots.length) return false;
      var r = roots[i++];
      return r.handle.resolve(dir).then(function (rel) {
        if (!rel) return next();
        var changed = src.root !== r.name || JSON.stringify(src.rel) !== JSON.stringify(rel);
        src.root = r.name; src.rel = rel;
        return changed;
      }, next);
    }
    return Promise.resolve(next());
  };
  // tempo massimo per una cartella che non risponde (disco in standby, di rete): poi si va avanti
  function capTime(pr, ms) {
    return new Promise(function (res) { var t = setTimeout(res, ms); Promise.resolve(pr).then(function () { clearTimeout(t); res(); }, function () { clearTimeout(t); res(); }); });
  }
  S.loadSources = function () {
    var self = this, dirty = false;
    return Promise.all(this.project.sources.map(function (src) {
      return capTime(Store.KV.get(srcKey(self, src.id)).catch(function () { return null; }).then(function (h) {
        var viaHandle = h ? Store.permission(h, false).then(function (ok) { return ok ? h : null; }, function () { return null; }) : Promise.resolve(null);
        return viaHandle.then(function (okHandle) {
          if (okHandle) {
            self.srcHandles[src.id] = okHandle; self.srcState[src.id] = 'ok';
            return self.tagRoot(src, okHandle).then(function (ch) { if (ch) dirty = true; });
          }
          return self.findInRoots(src).then(function (d) {
            if (d) {
              self.srcHandles[src.id] = d; self.srcState[src.id] = 'ok';
              return Store.KV.set(srcKey(self, src.id), d).catch(function () { });
            }
            if (h) { self.srcHandles[src.id] = h; self.srcState[src.id] = 'locked'; }
            else self.srcState[src.id] = 'missing';
          });
        });
      }).catch(function () { self.srcState[src.id] = 'missing'; }), 8000).then(function () {
        // non ha risposto in tempo: si segnala, e si puo' ricollegare dalla barra
        if (!self.srcState[src.id]) self.srcState[src.id] = self.srcHandles[src.id] ? 'locked' : 'missing';
      });
    })).then(function () { return capTime(self.verifySources(), 8000); }).then(function () { if (dirty) self.changed(); else self.notify(); });
  };
  S.problemSources = function () {
    var self = this;
    return this.project.sources.filter(function (s) { return self.srcState[s.id] && self.srcState[s.id] !== 'ok'; });
  };
  S.unlockSource = function (src) {
    var self = this, h = this.srcHandles[src.id];
    if (!h) return Promise.resolve(false);
    return Store.permission(h, true).then(function (ok) { self.srcState[src.id] = ok ? 'ok' : 'locked'; self.previews = {}; self.notify(); return ok; });
  };
  S.relinkSource = function (src, dir) {
    var self = this;
    this.srcHandles[src.id] = dir; this.srcState[src.id] = 'ok';
    src.name = dir.name;
    return Store.KV.set(srcKey(this, src.id), dir).then(function () { return self.tagRoot(src, dir); }).then(function () { self.changed(); });
  };
  S.dirOf = function (srcId) {
    if (!srcId || srcId === 'svc') return Promise.resolve(this.service);
    var h = this.srcHandles[srcId];
    if (!h || this.srcState[srcId] !== 'ok') {
      var src = this.project.sources.filter(function (s) { return s.id === srcId; })[0];
      var e = new Error('Cartella delle foto non raggiungibile: «' + (src ? src.name : '?') + '». Riattivala dal pulsante in alto.');
      e.code = 'source'; return Promise.reject(e);
    }
    return Promise.resolve(h);
  };
  S.originalFileOf = function (ph) {
    return this.dirOf(ph.src).then(function (d) { return Store.fileAt(d, ph.path); });
  };
  // La foto come va usata: la versione con gli oggetti rimossi, se c'e', altrimenti l'originale.
  S.fileOf = function (ph) {
    var self = this;
    if (ph.erase && ph.erase.file) {
      return Store.dirAt(this.service, ['.impaginatore', 'erase'], false).then(function (d) { return Store.fileAt(d, ph.erase.file); })
        .catch(function () { console.warn('Versione ritoccata non trovata, uso l’originale', ph.path); return self.originalFileOf(ph); });
    }
    return this.originalFileOf(ph);
  };
  // Toglie foto dal progetto (i file sul disco restano). Le tavole vanno gia' ripulite da chi chiama.
  S.removePhotos = function (ids) {
    var self = this, set = {}; ids.forEach(function (id) { set[id] = 1; });
    this.project.photos = this.project.photos.filter(function (ph) { return !set[ph.id]; });
    ids.forEach(function (id) {
      [self.thumbs, self.thumbsHi, self.previews].forEach(function (m) { if (m[id]) { try { URL.revokeObjectURL(m[id]); } catch (e) { } delete m[id]; } });
      delete self.byId[id]; delete self.pending[id];
    });
    this.undoStack = []; this.redoStack = [];
    this.thumbsVersion = (this.thumbsVersion || 0) + 1;
    this.changed();
  };
  S.refreshPhoto = function (ph) {
    [this.thumbs, this.thumbsHi, this.previews].forEach(function (m) { if (m[ph.id]) { try { URL.revokeObjectURL(m[ph.id]); } catch (e) { } delete m[ph.id]; } });
    delete this.pending[ph.id];
    return this.loadThumbs();
  };
  // Rimozione oggetti: elabora tutti i tratti a partire dall'originale e salva il risultato
  // nella cartella nascosta del servizio. Con zero tratti torna all'originale.
  S.setErase = function (ph, strokes, onStatus) {
    var self = this;
    if (!strokes.length) { ph.erase = null; self.changed(); return self.refreshPhoto(ph); }
    return this.originalFileOf(ph).then(function (f) { return root.Eraser.process(f, strokes, onStatus); }).then(function (blob) {
      var k = root.Eraser.strokesKey(strokes);
      var name = 'e_' + Store.photoKey(Object.assign({}, ph, { erase: null })) + '_' + k + '.jpg';
      return Store.dirAt(self.service, ['.impaginatore', 'erase'], true).then(function (d) { return Store.writeFile(d, name, blob); }).then(function () {
        ph.erase = { k: k, file: name, strokes: strokes };
        self.changed();
        return self.refreshPhoto(ph);
      });
    });
  };

  // ---------- miniature ----------
  S.loadThumbs = function () {
    var self = this, photos = this.project.photos.filter(function (ph) { return !self.thumbs[ph.id]; });
    if (!photos.length) return Promise.resolve();
    return Store.cacheDir(this.service).then(function (cache) {
      var batch = 0, fails = [];
      self.progress = { label: 'Caricamento miniature', done: 0, total: photos.length }; self.notify();
      return Store.pool(photos, 6, function (ph) {
        return Store.thumbFor(self.service, cache, ph, function () { return self.fileOf(ph); }).then(function (blob) {
          self.thumbs[ph.id] = URL.createObjectURL(blob);
        });
      }, function (done, total) {
        self.progress = { label: 'Caricamento miniature', done: done, total: total };
        if (++batch % 25 === 0 || done === total) self.notify();
      }, fails).then(function () {
        fails.forEach(function (f) { self.noteReadFail(f.item, f.error); });
        self.progress = null; self.thumbsVersion = (self.thumbsVersion || 0) + 1; self.notify();
        self.warmPreviews();
      });
    });
  };

  S.needPreview = function (pid) {
    if (this.previews[pid] || this.pending[pid]) return;
    var self = this, ph = this.byId[pid];
    if (!ph) return;
    this.pending[pid] = true;
    Store.previewFor(this.service, ph, function () { return self.fileOf(ph); }).then(function (blob) {
      self.previews[pid] = URL.createObjectURL(blob); self.notifySoon();
    }).catch(function (e) { console.warn('Anteprima non creata', ph.path, e && e.message); self.noteReadFail(ph, e); })
      .then(function () { setTimeout(function () { delete self.pending[pid]; }, 5000); });
  };

  // Miniature grandi della libreria: coda con 2 lavori alla volta, l'ultima foto richiesta passa avanti
  S.needThumbHi = function (pid) {
    if (this.thumbsHi[pid] || this.hiFail[pid] || this.hiQueue.indexOf(pid) >= 0) return;
    this.hiQueue.push(pid); this._hiPump();
  };
  S.dropThumbHi = function (pid) { var i = this.hiQueue.indexOf(pid); if (i >= 0) this.hiQueue.splice(i, 1); };
  S._hiPump = function () {
    var self = this;
    while (this.hiBusy < 2 && this.hiQueue.length) {
      var pid = this.hiQueue.shift(), ph = this.byId[pid];
      if (!ph || this.thumbsHi[pid]) continue;
      this.hiBusy++;
      (function (pid, ph) {
        Store.thumbHiFor(self.service, ph, function () { return self.fileOf(ph); }).then(function (blob) {
          self.thumbsHi[pid] = URL.createObjectURL(blob);
          self.thumbsVersion = (self.thumbsVersion || 0) + 1; self.notifySoon();
        }).catch(function (e) { self.hiFail[pid] = 1; console.warn('Miniatura grande non creata', ph.path, e && e.message); self.noteReadFail(ph, e); })
          .then(function () { self.hiBusy--; self._hiPump(); });
      })(pid, ph);
    }
  };

  // In sottofondo prepara le anteprime nitide (1800 px) delle foto gia' in tavola e le salva nella cache
  // del servizio: aprendo il progetto da un altro computer le tavole sono subito nitide, anche prima che
  // la cartella delle foto sia ricollegata. Una foto alla volta, senza disturbare il lavoro.
  S.warmPreviews = function () {
    var self = this;
    if (this.warming) return;
    var used = {}; this.project.spreads.forEach(function (sp) { sp.items.forEach(function (it) { used[it.pid] = 1; }); });
    var ids = Object.keys(used).filter(function (id) { return self.byId[id] && !self.previews[id]; });
    if (!ids.length) return;
    this.warming = true;
    var i = 0;
    (function next() {
      if (self.closed || i >= ids.length) { self.warming = false; return; }
      var pid = ids[i++], ph = self.byId[pid];
      if (!ph || self.previews[pid] || self.pending[pid] || (self.readFails && self.readFails[pid])) return next();
      Store.previewFor(self.service, ph, function () { return self.fileOf(ph); }).then(function (blob) {
        if (!self.previews[pid]) { self.previews[pid] = URL.createObjectURL(blob); self.notifySoon(); }
      }, function () { /* chi la mostra la segnalera' */ }).then(function () { setTimeout(next, 150); });
    })();
  };

  // Foto di cui non si riesce a leggere l'originale: in tavola e in esportazione resterebbero sgranate
  // (si vede solo la miniatura salvata nella cache), quindi lo si dice chiaramente.
  S.noteReadFail = function (ph, e) {
    if (!ph || (e && e.code === 'source')) return;   // cartella non collegata: c'e' gia' la barra apposita
    if (!this.readFails) this.readFails = {};
    if (this.readFails[ph.id]) return;
    this.readFails[ph.id] = { name: ph.path, why: Store.explain(e), err: e && e.name };
    this.notifySoon();
  };
  S.retryReads = function () {
    var self = this, ids = Object.keys(this.readFails || {});
    this.readFails = {};
    ids.forEach(function (id) { delete self.pending[id]; delete self.hiFail[id]; });
    this.notify();
    this.warmPreviews();
  };
  // Controllo che una cartella foto collegata contenga davvero le foto del progetto
  // (su un altro computer potrebbe essere stata collegata una cartella con lo stesso nome ma diversa).
  S.verifySources = function () {
    var self = this;
    return Promise.all(this.project.sources.map(function (src) {
      if (self.srcState[src.id] !== 'ok') return null;
      var sample = self.project.photos.filter(function (ph) { return ph.src === src.id; }).slice(0, 4);
      if (!sample.length) return null;
      return Promise.all(sample.map(function (ph) {
        return Store.fileAt(self.srcHandles[src.id], ph.path).then(function () { return 1; }, function (e) { return e && e.name === 'NotFoundError' ? 0 : 1; });
      })).then(function (r) {
        if (r.reduce(function (a, b) { return a + b; }, 0) === 0) self.srcState[src.id] = 'wrong';
      });
    })).then(function () { self.notify(); });
  };

  S.imageUrl = function (pid) { return this.previews[pid] || this.thumbs[pid] || ''; };

  // ---------- import da qualsiasi cartella ----------
  // Cerca a quale cartella nota appartiene dir: servizio o una cartella gia' collegata.
  S.locate = function (dir) {
    var self = this;
    return this.service.resolve(dir).then(function (rel) {
      if (rel) return { src: 'svc', rel: rel };
      var srcs = self.project.sources.filter(function (s) { return self.srcHandles[s.id] && self.srcState[s.id] === 'ok'; });
      var i = 0;
      function next() {
        if (i >= srcs.length) return null;
        var s = srcs[i++];
        return self.srcHandles[s.id].resolve(dir).then(function (r) { return r ? { src: s.id, rel: r } : next(); }, next);
      }
      return next();
    });
  };

  // Trova la cartella nel progetto (servizio o cartella gia' collegata) o la aggiunge come nuova cartella foto.
  S.locateOrAdd = function (dir) {
    var self = this, p = this.project;
    return this.locate(dir).then(function (loc) {
      if (loc) return loc;
      var src = { id: uid(), name: dir.name };
      p.sources.push(src);
      self.srcHandles[src.id] = dir; self.srcState[src.id] = 'ok';
      return Store.KV.set(srcKey(self, src.id), dir).then(function () { return self.tagRoot(src, dir); }).then(function () { return { src: src.id, rel: [] }; });
    });
  };

  // Importa una cartella intera (con le sottocartelle).
  S.importFolder = function (dir) {
    var self = this;
    return this.locateOrAdd(dir).then(function (loc) {
      var prefix = loc.rel.length ? loc.rel.join('/') + '/' : '';
      return Store.scanJpegs(dir, prefix).then(function (files) {
        var other = files.other, skipped = files.skippedDirs;
        if (loc.src === 'svc') files = files.filter(function (f) { return !SKIP_DIRS[f.path.split('/')[0]]; });
        return self.addFiles(loc.src, files).then(function (r) { r.other = other; r.skippedDirs = skipped; return r; });
      });
    });
  };

  // Cartella che contiene il file, cercata fra servizio, cartelle del progetto e archivi collegati.
  S.parentOf = function (fh) {
    var self = this, cands = [this.service];
    this.project.sources.forEach(function (s) { if (self.srcHandles[s.id] && self.srcState[s.id] === 'ok') cands.push(self.srcHandles[s.id]); });
    (this.roots || []).forEach(function (r) { if (r.handle) cands.push(r.handle); });
    var i = 0;
    function next() {
      if (i >= cands.length) return null;
      var c = cands[i++];
      return Promise.resolve(c.resolve(fh)).then(function (rel) {
        if (!rel || !rel.length) return next();
        return Store.dirAt(c, rel.slice(0, -1), false);
      }, next);
    }
    return Promise.resolve(next());
  };

  // Importa solo i file scelti. dirFor(fh) viene chiamata per i file che non stanno in nessuna
  // cartella nota: deve restituire la cartella che li contiene (scelta dall'utente).
  S.importFiles = function (handles, dirFor) {
    var self = this, groups = [], orphans = [];
    function group(dir, fh) {
      var g = groups.filter(function (x) { return x.dir === dir; })[0];
      if (!g) { g = { dir: dir, files: [] }; groups.push(g); }
      g.files.push(fh);
    }
    return handles.reduce(function (pr, fh) {
      return pr.then(function () { return self.parentOf(fh).then(function (d) { if (d) group(d, fh); else orphans.push(fh); }); });
    }, Promise.resolve()).then(function () {
      if (!orphans.length) return;
      return Promise.resolve(dirFor(orphans[0], orphans.length)).then(function (dir) {
        if (!dir) { var e = new Error('cartella non confermata'); e.name = 'AbortError'; throw e; }
        return orphans.reduce(function (pr, fh) {
          return pr.then(function () {
            return dir.resolve(fh).then(function (rel) {
              if (!rel || !rel.length) { var e = new Error('la cartella «' + dir.name + '» non contiene «' + fh.name + '»'); e.code = 'wrongdir'; throw e; }
              return Store.dirAt(dir, rel.slice(0, -1), false).then(function (d) { group(d, fh); });
            });
          });
        }, Promise.resolve());
      });
    }).then(function () {
      var total = { added: 0, found: 0, ids: [], failed: [] };
      return groups.reduce(function (pr, g) {
        return pr.then(function () {
          return self.locateOrAdd(g.dir).then(function (loc) {
            var prefix = loc.rel.length ? loc.rel.join('/') + '/' : '';
            return self.addFiles(loc.src, g.files.map(function (fh) { return { path: prefix + fh.name, handle: fh }; }));
          }).then(function (r) { total.added += r.added; total.found += r.found; total.ids = total.ids.concat(r.ids || []); total.failed = total.failed.concat(r.failed || []); });
        });
      }, Promise.resolve()).then(function () { return total; });
    });
  };

  // Aggiunge al progetto i file non ancora presenti, creando le miniature.
  S.addFiles = function (srcId, files) {
    var self = this, p = this.project;
    var known = {}; p.photos.forEach(function (ph) { known[(ph.src || 'svc') + '|' + ph.path] = 1; });
    var fresh = files.filter(function (f) { return !known[srcId + '|' + f.path]; });
    if (!fresh.length) { self.changed(); return Promise.resolve({ added: 0, found: files.length, ids: [], failed: [] }); }
    return Store.cacheDir(self.service).then(function (cache) {
      var added = [], n = 0, fails = [];
      self.progress = { label: 'Importazione foto', done: 0, total: fresh.length }; self.notify();
      return Store.pool(fresh, 3, function (f) {
        return f.handle.getFile().then(function (file) {
          var ph = { id: 'p' + Store.hash(srcId + f.path) + uid().slice(0, 3), src: srcId, path: f.path, name: f.handle.name, size: file.size, lastModified: file.lastModified, chapter: null };
          return Store.thumbFor(self.service, cache, ph, file).then(function (blob) {
            self.thumbs[ph.id] = URL.createObjectURL(blob);
            added.push(ph);
          });
        });
      }, function (done, total) {
        self.progress = { label: 'Importazione foto', done: done, total: total };
        if (++n % 10 === 0 || done === total) self.notify();
      }, fails).then(function () {
        added.forEach(function (ph) { p.photos.push(ph); self.byId[ph.id] = ph; });
        p.photos.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }) || a.path.localeCompare(b.path); });
        self.progress = null;
        self.thumbsVersion = (self.thumbsVersion || 0) + 1;
        self.changed();
        return { added: added.length, found: files.length, ids: added.map(function (ph) { return ph.id; }),
          failed: fails.map(function (f) { return { path: f.item.path, why: Store.explain(f.error), name: f.error && f.error.name }; }),
          cacheReadOnly: cache.readOnly || !!Store.cacheProblem() };
      });
    }, function (e) { self.progress = null; self.notify(); throw e; });
  };

  root.Session = Session;
  root.SessionUtil = { newProject: newProject, resizeProject: resizeProject, newSpread: newSpread, sizeLabel: sizeLabel, uid: uid, clone: clone, migrate: migrate };
})(this);
