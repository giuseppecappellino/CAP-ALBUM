/* Interfaccia dell'impaginatore (Preact + htm, senza compilazione). v0.2 */
(function (root) {
  'use strict';
  var P = root.htmPreact, html = P.html, render = P.render, Component = P.Component;
  var useState = P.useState, useEffect = P.useEffect, useRef = P.useRef;
  var Store = root.Store, Layout = root.Layout, Exporter = root.Exporter, Session = root.Session, U = root.SessionUtil;
  var Eraser = root.Eraser, TextLayer = root.TextLayer;
  var O = Layout.ops;

  var CHAPTER_COLORS = ['#7aa7e0', '#c98bd6', '#6fc2a8', '#e07a6b', '#d9c35c', '#8fb3a0', '#b59ad9', '#e0935f'];
  var ALIGNS = [['center', 'Centro'], ['top', 'Alto'], ['bottom', 'Basso'], ['left', 'Sinistra'], ['right', 'Destra']];
  var TREE_FIELD = { S: 'tree', L: 'treeL', R: 'treeR' };
  var COMBO_FIELD = { S: 'combo', L: 'comboL', R: 'comboR' };
  var STYLE_FIELD = { S: 's', L: 'sL', R: 'sR' };

  function num(v) { var n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; }
  function fmt(n) { return String(Math.round(n * 100) / 100).replace('.', ','); }
  function cls() { return Array.prototype.filter.call(arguments, Boolean).join(' '); }

  // Stato del trascinamento (i dati di dataTransfer non sono leggibili durante dragover)
  var drag = null;

  function useSession(session) {
    var st = useState(0);
    useEffect(function () { return session ? session.on(function (v) { st[1](v); }) : undefined; }, [session]);
    return session;
  }

  // ---------- operazioni sulla tavola (usate sia per l'anteprima sia per il rilascio) ----------
  // Modalita' professionale: una tavola con posizioni libere resta com'e' finche' non la si modifica
  // in modalita' automatica (trascinare foto, combinazioni, spacco/margine, mescola, dividi...): allora si ricompone.
  function clearFree(sp) { if (sp && sp.free) delete sp.free; }
  function regionOf(sp, item) { return sp.split ? (item.side === 'R' ? 'R' : 'L') : 'S'; }
  function itemsOf(sp, key) { return sp.items.filter(function (it) { return regionOf(sp, it) === key; }); }
  function currentTree(sp, key, size, arOf) {
    var lay = Layout.layoutSpread(sp, size, arOf);
    var r = lay.regions.filter(function (x) { return x.key === key; })[0];
    return r && r.tree ? O.clone(r.tree) : null;
  }
  function materialize(sp, key, size, arOf) {
    clearFree(sp);
    var f = TREE_FIELD[key];
    var items = itemsOf(sp, key);
    if (sp[f] && items.length && O.sameIds(sp[f], items)) return;
    sp[f] = items.length ? currentTree(sp, key, size, arOf) : null;
  }
  // Porta una tavola al motore di impaginazione attuale senza cambiarne l'aspetto: ogni zona ritrova
  // la stessa disposizione nel nuovo elenco di combinazioni; se non c'e', la tiene come disposizione fissa.
  function upgradeEng(sp, size, arOf) {
    if (sp.eng === 4 || !sp.items.length) { sp.eng = 4; return; }
    var keys = sp.split ? ['L', 'R'] : ['S'];
    function sigOf(key) {
      return Layout.layoutSpread(sp, size, arOf).placed.filter(function (r) { return r.region === key; }).map(function (r) {
        return r.item.id + ':' + Math.round(r.x * 4) + ',' + Math.round(r.y * 4) + ',' + Math.round(r.w * 4) + ',' + Math.round(r.h * 4);
      }).sort().join('|');
    }
    var want = {}, trees = {};
    keys.forEach(function (k) { want[k] = sigOf(k); trees[k] = itemsOf(sp, k).length ? currentTree(sp, k, size, arOf) : null; });
    sp.eng = 4;
    keys.forEach(function (k) {
      var tf = TREE_FIELD[k], cf = COMBO_FIELD[k], items = itemsOf(sp, k);
      if (!items.length || (sp[tf] && O.sameIds(sp[tf], items))) return;
      var reg = Layout.layoutSpread(sp, size, arOf).regions.filter(function (r) { return r.key === k; })[0];
      var n = reg ? reg.count : 0, found = -1;
      for (var i = 0; i < n && found < 0; i++) { sp[cf] = i; if (sigOf(k) === want[k]) found = i; }
      if (found < 0) { sp[cf] = 0; sp[tf] = trees[k]; }
    });
  }
  function syncItems(sp) {
    var order = [];
    ['S', 'L', 'R'].forEach(function (k) { if (sp[TREE_FIELD[k]]) O.leafIds(sp[TREE_FIELD[k]], order); });
    var pos = {}; order.forEach(function (id, i) { pos[id] = i; });
    sp.items.sort(function (a, b) {
      var pa = pos[a.id] != null ? pos[a.id] : 1e6, pb = pos[b.id] != null ? pos[b.id] : 1e6;
      return pa - pb;
    });
  }
  // target: {kind:'edge'|'center'|'append', id, dir, side}; payload: drag
  function applyDrop(sp, t, payload, size, arOf) {
    clearFree(sp);
    var tKey = sp.split ? (t.side === 'R' ? 'R' : 'L') : 'S';
    var tf = TREE_FIELD[tKey];
    var touched = [];
    if (payload.kind === 'photos') {
      var fresh = payload.pids.map(function (pid, i) {
        var it = { id: payload.ids && payload.ids[i] ? payload.ids[i] : U.uid(), pid: pid, crop: null, bw: false };
        if (sp.split) it.side = tKey;
        return it;
      });
      var ids = fresh.map(function (x) { return x.id; });
      if (t.kind === 'center') {
        var target = sp.items.filter(function (x) { return x.id === t.id; })[0];
        materialize(sp, tKey, size, arOf);
        target.pid = fresh[0].pid; target.crop = null; target.bw = false; target.adj = null; delete target.fh; delete target.fv; touched.push(target.id);
        if (fresh.length > 1) {
          var rest = fresh.slice(1);
          rest.forEach(function (x) { sp.items.push(x); });
          sp[tf] = O.insertAt(sp[tf], t.id, 'right', rest.map(function (x) { return x.id; }));
          touched = touched.concat(rest.map(function (x) { return x.id; }));
        }
      } else if (t.kind === 'edge') {
        materialize(sp, tKey, size, arOf);
        fresh.forEach(function (x) { sp.items.push(x); });
        sp[tf] = O.insertAt(sp[tf], t.id, t.dir, ids);
        touched = ids;
      } else {
        // aggiunta (doppio clic o rilascio in uno spazio vuoto): la tavola si ricompone
        // con la combinazione migliore, foto intere e ordinate
        fresh.forEach(function (x) { sp.items.push(x); });
        upgradeEng(sp, size, arOf);
        sp[tf] = null; sp[COMBO_FIELD[tKey]] = 0;
        touched = ids;
      }
    } else if (payload.kind === 'item') {
      var mv = sp.items.filter(function (x) { return x.id === payload.id; })[0];
      if (!mv || t.id === mv.id) return [];
      var sKey = regionOf(sp, mv), sf = TREE_FIELD[sKey];
      materialize(sp, sKey, size, arOf);
      if (tKey !== sKey) materialize(sp, tKey, size, arOf);
      if (t.kind === 'center') {
        var other = sp.items.filter(function (x) { return x.id === t.id; })[0];
        if (sKey === tKey) sp[sf] = O.swapLeaves(sp[sf], mv.id, other.id);
        else {
          sp[sf] = O.replaceLeaf(sp[sf], mv.id, other.id);
          sp[tf] = O.replaceLeaf(sp[tf], other.id, mv.id);
          var s1 = mv.side; mv.side = other.side; other.side = s1;
        }
        touched = [mv.id, other.id];
      } else {
        sp[sf] = O.removeLeaf(sp[sf], mv.id);
        if (sp.split) mv.side = tKey;
        if (t.kind === 'edge') sp[tf] = O.insertAt(sKey === tKey ? sp[sf] : sp[tf], t.id, t.dir, [mv.id]);
        else sp[tf] = O.appendLeaves(sKey === tKey ? sp[sf] : sp[tf], [mv.id]);
        touched = [mv.id];
      }
    }
    syncItems(sp);
    return touched;
  }
  function remapTree(t, map) {
    if (!t) return t;
    if (t.t === 'leaf') return Object.assign({}, t, { id: map[t.id] || t.id });
    return Object.assign({}, t, { c: t.c.map(function (c) { return remapTree(c, map); }) });
  }
  function removeItem(sp, id, size, arOf) {
    var it = sp.items.filter(function (x) { return x.id === id; })[0];
    if (!it) return;
    clearFree(sp);
    var key = regionOf(sp, it), f = TREE_FIELD[key];
    var custom = sp[f] && O.sameIds(sp[f], itemsOf(sp, key));
    sp.items = sp.items.filter(function (x) { return x.id !== id; });
    if (custom) sp[f] = O.removeLeaf(sp[f], id);
  }

  // ======================================================================
  // Vista di una tavola (editor, striscia, combinazioni)
  // ======================================================================
  // Filtri SVG per le regolazioni, uno per combinazione di valori, in un unico <svg> nascosto
  var adjDefs = null, adjMade = {};
  function adjFilter(a) {
    var id = 'adj_' + [a.l || 0, a.t || 0, a.n || 0, a.c || 0].map(function (v) { return String(Math.round(v)).replace('-', 'm'); }).join('_');
    if (adjMade[id]) return id;
    if (!adjDefs) {
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
      svg.style.position = 'absolute';
      adjDefs = document.createElementNS('http://www.w3.org/2000/svg', 'defs'); svg.appendChild(adjDefs); document.body.appendChild(svg);
    }
    var T = Exporter.adjTable(a), NS = 'http://www.w3.org/2000/svg';
    var f = document.createElementNS(NS, 'filter'); f.setAttribute('id', id); f.setAttribute('color-interpolation-filters', 'sRGB');
    var ct = document.createElementNS(NS, 'feComponentTransfer');
    ['R', 'G', 'B'].forEach(function (c, k) {
      var fn = document.createElementNS(NS, 'feFunc' + c);
      fn.setAttribute('type', 'table'); fn.setAttribute('tableValues', T[k].map(function (v) { return v.toFixed(4); }).join(' '));
      ct.appendChild(fn);
    });
    f.appendChild(ct); adjDefs.appendChild(f); adjMade[id] = 1;
    return id;
  }

  function photoImg(session, ph, item, cw, ch, hires, extraStyle) {
    if (!ph || !ph.w) return null;
    if (hires) session.needPreview(ph.id);
    var url = hires ? session.imageUrl(ph.id) : (session.thumbs[ph.id] || '');
    if (!url) return null;
    var t = Exporter.cropTransform(ph.w, ph.h, cw, ch, item.crop);
    var fl = [];
    if (Exporter.hasAdj(item.adj)) fl.push('url(#' + adjFilter(item.adj) + ')');
    if (item.bw) fl.push('grayscale(1)');
    var st = { width: (ph.w * t.s) + 'px', height: (ph.h * t.s) + 'px', transform: Exporter.cssTransform(t, cw, ch, item, ph.w, ph.h), filter: fl.length ? fl.join(' ') : 'none' };
    if (extraStyle) Object.assign(st, extraStyle);
    return html`<img src=${url} draggable=${false} style=${st} />`;
  }

  // Un testo nella tavola: disegnato su canvas con la stessa funzione dell'esportazione
  function TextBox(props) {
    var t = props.t, scale = props.scale, cv = useRef(null), ta = useRef(null);
    var fv = useState(0), setFv = fv[1];
    useEffect(function () {
      var alive = true;
      TextLayer.loadFace(TextLayer.fontOf(t), !!t.bold, !!t.italic).then(function () { if (alive) setFv(function (v) { return v + 1; }); });
      return function () { alive = false; };
    }, [t.font, t.bold, t.italic]);
    var L = TextLayer.measure(t, scale);
    useEffect(function () {
      var c = cv.current; if (!c) return;
      var dpr = root.devicePixelRatio || 1;
      c.width = Math.max(1, Math.ceil(L.w * dpr)); c.height = Math.max(1, Math.ceil(L.h * dpr));
      var x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, L.w, L.h);
      TextLayer.draw(x, t, scale, 0, 0);
    });
    useEffect(function () { if (props.editing && ta.current) { ta.current.focus(); if (props.selectAll) ta.current.select(); } }, [props.editing]);
    var box = { left: t.x * scale + 'px', top: t.y * scale + 'px', width: L.w + 'px', height: L.h + 'px' };
    if (props.editing) {
      var st = { font: TextLayer.cssFont(t, L.px), letterSpacing: ((t.ls || 0) / 1000 * L.px) + 'px', lineHeight: L.lineH + 'px', textAlign: t.align || 'center',
        color: t.color || '#222', textTransform: t.caps ? 'uppercase' : 'none', width: L.w + 'px', height: (L.h + L.lineH) + 'px' };
      return html`<div class="txt editing" style=${Object.assign({}, box, { height: 'auto' })} onPointerDown=${function (e) { e.stopPropagation(); }} onClick=${function (e) { e.stopPropagation(); }}>
        <textarea ref=${ta} style=${st} value=${t.text} spellcheck=${false} placeholder="Scrivi qui…"
          onInput=${function (e) { props.onText(e.target.value); }}
          onKeyDown=${function (e) { if (e.key === 'Escape') { e.preventDefault(); e.target.blur(); } e.stopPropagation(); }}
          onBlur=${props.onEndEdit}></textarea>
      </div>`;
    }
    return html`<div class=${cls('txt', props.selected && 'sel', props.interactive && 'live')} style=${box}
      onPointerDown=${props.onDown ? function (e) { props.onDown(t, e); } : null}
      onClick=${props.interactive ? function (e) { e.stopPropagation(); } : null}
      onDblClick=${props.onEdit ? function (e) { e.stopPropagation(); props.onEdit(t); } : null}>
      <canvas ref=${cv} style=${{ width: L.w + 'px', height: L.h + 'px' }}></canvas>
      ${props.selected ? html`<i class="th l" onPointerDown=${function (e) { props.onResize(t, 'l', e); }}></i><i class="th r" onPointerDown=${function (e) { props.onResize(t, 'r', e); }}></i>` : null}
    </div>`;
  }

  function SpreadView(props) {
    var session = props.session, p = session.project, spread = props.spread, scale = props.scale;
    var size = p.size;
    var sp = props.comboOverride ? Object.assign({}, spread, props.comboOverride) : spread;
    var lay = props.lay || Layout.layoutSpread(sp, size, function (pid) { return session.arOf(pid); });
    var W = size.w * scale, H = size.h * scale;
    var hl = props.highlight || [];

    function styleOf(item) { return sp[STYLE_FIELD[regionOf(sp, item)]] || sp.s; }

    var items = lay.placed.map(function (pl) {
      var it = pl.item, ph = session.byId[it.pid];
      var cw = pl.w * scale, ch = pl.h * scale;
      var s = styleOf(it);
      var b = s.border > 0 ? Math.max(1, s.border * scale) : 0;
      var selected = props.selectedIds ? props.selectedIds.indexOf(it.id) >= 0 : props.selectedId === it.id;
      return html`<div class=${cls('ph', selected && 'sel', hl.indexOf(it.id) >= 0 && 'incoming')} key=${it.id}
        style=${{ left: pl.x * scale + 'px', top: pl.y * scale + 'px', width: cw + 'px', height: ch + 'px' }}
        draggable=${!!(props.interactive && !props.cropId)}
        onDragStart=${props.interactive ? function (e) { drag = { kind: 'item', id: it.id }; e.dataTransfer.setData('text/plain', 'item'); e.dataTransfer.effectAllowed = 'move'; if (props.onDragStartItem) props.onDragStartItem(it); } : null}
        onDragEnd=${props.interactive ? function () { drag = null; if (props.onDragEnd) props.onDragEnd(); } : null}
        onClick=${props.onItemClick ? function (e) { e.stopPropagation(); props.onItemClick(it, e); } : null}
        onDblClick=${props.onItemDbl ? function (e) { e.stopPropagation(); props.onItemDbl(it); } : null}>
        ${photoImg(session, ph, it, cw, ch, props.hires)}
        ${b ? html`<div class="border" style=${{ borderWidth: b + 'px', borderColor: s.borderColor }}></div>` : null}
        ${hl.indexOf(it.id) >= 0 ? html`<div class="mark inc"></div>` : selected ? html`<div class="mark sel"></div>` : null}
      </div>`;
    });

    var guides = null;
    if (props.guides && p.safety && p.safety.enabled) {
      // Un solo contorno sulla tavola intera: al centro (piega) non c'e' taglio
      var sf = p.safety;
      guides = html`<div class="guide" key="g" style=${{ left: sf.left * scale + 'px', top: sf.top * scale + 'px', width: (size.w - sf.left - sf.right) * scale + 'px', height: (size.h - sf.top - sf.bottom) * scale + 'px' }}></div>`;
    }

    var dividers = null;
    if (props.onDividerDown && !props.cropId) {
      dividers = lay.dividers.map(function (d, i) {
        var hz = d.axis === 'h', T = 12;
        var st = hz
          ? { left: (d.x + d.w / 2) * scale - T / 2 + 'px', top: d.y * scale + 'px', width: T + 'px', height: d.h * scale + 'px' }
          : { left: d.x * scale + 'px', top: (d.y + d.h / 2) * scale - T / 2 + 'px', width: d.w * scale + 'px', height: T + 'px' };
        return html`<div class=${cls('divider', hz ? 'dh' : 'dv')} key=${'d' + i} style=${st}
          title="Trascina per cambiare le proporzioni · doppio clic per ripristinare"
          onPointerDown=${function (e) { props.onDividerDown(d, e); }}
          onDblClick=${function (e) { e.stopPropagation(); if (props.onDividerReset) props.onDividerReset(d); }}><i></i></div>`;
      });
    }

    var crop = null;
    if (props.cropId) {
      var pc = lay.placed.filter(function (x) { return x.item.id === props.cropId; })[0];
      if (pc) {
        var cph = session.byId[pc.item.pid], ccw = pc.w * scale, cch = pc.h * scale;
        var box = { left: pc.x * scale + 'px', top: pc.y * scale + 'px', width: ccw + 'px', height: cch + 'px' };
        var cr = props.cropRect || { x: 0, y: 0, w: ccw, h: cch };
        var ox = pc.x * scale, oy = pc.y * scale;
        var rectStyle = { left: (ox + cr.x) + 'px', top: (oy + cr.y) + 'px', width: cr.w + 'px', height: cr.h + 'px' };
        var corners = [['nw', 0, 0], ['ne', 1, 0], ['sw', 0, 1], ['se', 1, 1]];
        crop = html`<div class=${cls('crop-layer', props.cropRect && 'resizing')} onClick=${function (e) { if (props.cropRect) e.stopPropagation(); }}>
          <div class="crop-dim"></div>
          <div class="crop-ghost" style=${box}>${photoImg(session, cph, pc.item, ccw, cch, true)}</div>
          <div class="crop-cell" style=${box} onPointerDown=${props.onCropDown} onWheel=${props.onCropWheel} onClick=${function (e) { e.stopPropagation(); }}>
            ${photoImg(session, cph, pc.item, ccw, cch, true)}
          </div>
          <div class="crop-rect" style=${rectStyle}><div class="thirds"><i></i><i></i><i></i><i></i></div></div>
          ${corners.map(function (c) {
            return html`<div class=${'crop-handle ' + c[0]} key=${c[0]} title="Trascina per ritagliare"
              style=${{ left: (ox + cr.x + c[1] * cr.w) + 'px', top: (oy + cr.y + c[2] * cr.h) + 'px' }}
              onPointerDown=${function (e) { props.onCropCorner(c[0], e); }} onClick=${function (e) { e.stopPropagation(); }}></div>`;
          })}
          ${(lay.free ? [] : [['n', .5, 0], ['s', .5, 1], ['w', 0, .5], ['e', 1, .5]]).map(function (c) {
            return html`<div class=${'crop-side ' + c[0]} key=${c[0]} title="Trascina per tagliare da questo lato"
              style=${{ left: (ox + cr.x + c[1] * cr.w) + 'px', top: (oy + cr.y + c[2] * cr.h) + 'px' }}
              onPointerDown=${function (e) { props.onCropSide(c[0], e); }} onClick=${function (e) { e.stopPropagation(); }}></div>`;
          })}
        </div>`;
      }
    }

    return html`<div class=${cls('spread', props.className, props.live && 'live')} style=${{ width: W + 'px', height: H + 'px' }}
      onDragOver=${props.onDragOver} onDragLeave=${props.onDragLeave} onDrop=${props.onDrop} onClick=${props.onBgClick}>
      ${items}
      <div class="fold" style=${{ left: (W / 2) + 'px' }}></div>
      ${guides}${dividers}
      ${(sp.texts || []).map(function (t) {
        return html`<${TextBox} key=${t.id} t=${t} scale=${scale} interactive=${!!props.onTextDown}
          selected=${props.textSel === t.id} editing=${props.textEdit === t.id} selectAll=${props.textSelectAll}
          onDown=${props.onTextDown} onEdit=${props.onTextEdit} onResize=${props.onTextResize}
          onText=${props.onTextInput} onEndEdit=${props.onTextEndEdit} />`;
      })}
      ${crop}
      ${!spread.items.length && !(sp.texts && sp.texts.length) && props.emptyText ? html`<div class="empty">${props.emptyText}</div>` : null}
    </div>`;
  }

  // ======================================================================
  // Elenco progetti
  // ======================================================================
  // Archivi collegati con accesso gia' concesso (senza chiedere permessi).
  function activeRoots() {
    return Store.Roots.list().then(function (l) {
      return Promise.all(l.map(function (r) {
        return Store.permission(r.handle, false).then(function (ok) { return ok ? r : null; }, function () { return null; });
      })).then(function (x) { return x.filter(Boolean); });
    }).catch(function () { return []; });
  }
  // Versione del programma in uso (dal ?v= degli script): si vede in fondo all'elenco progetti
  function appVersion() { var s = document.querySelector('script[src*="js/app.js"]'); return ((/v=([\d.]+)/.exec(s ? s.src : '') || [])[1]) || '?'; }
  // Promessa con tempo massimo: un disco o una cartella che non risponde non deve bloccare l'apertura
  function withTimeout(pr, ms, val) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { res(val); }, ms);
      Promise.resolve(pr).then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }
  // Cerca in una cartella il .album con lo stesso codice di progetto (rinominato da un altro computer)
  function findProjectById(dir, id) {
    return Store.findAlbumFiles(dir).then(function (names) {
      var i = 0;
      function next() {
        if (i >= names.length) return null;
        var n = names[i++];
        return readProject(dir, n).then(function (p) { return p.id === id ? n : next(); }, next);
      }
      return next();
    });
  }
  function readProject(dir, fileName) {
    return Store.readText(dir, fileName).then(function (txt) {
      var proj;
      try { proj = JSON.parse(txt); } catch (e) { throw new Error('Il file «' + fileName + '» non è un progetto leggibile.'); }
      if (!proj || !proj.spreads || !proj.photos) throw new Error('Il file «' + fileName + '» non è un progetto dell’impaginatore.');
      return proj;
    });
  }
  function openSession(dir, fileName, entryId) {
    return readProject(dir, fileName).then(function (proj) {
      var sess = new Session(dir, fileName, proj, entryId || proj.id);
      // archivi e cartelle foto: al massimo qualche secondo, poi il progetto si apre comunque
      // (le cartelle non raggiunte compaiono nella barra arancione "da ricollegare")
      return withTimeout(activeRoots(), 6000, []).then(function (roots) { sess.roots = roots; return withTimeout(sess.loadSources(), 15000, null); })
        .then(function () { return withTimeout(sess.updateEntry(), 5000, null).catch(function () { }); }).then(function () { return sess; });
    });
  }
  // Cerca i progetti dentro un archivio e li mette in elenco.
  function scanRoot(rootEntry, onProgress) {
    return Store.scanAlbums(rootEntry.handle, 6, onProgress).then(function (found) {
      var jobs = [];
      found.forEach(function (f) { f.files.forEach(function (name) { jobs.push({ dir: f.dir, rel: f.rel, name: name }); }); });
      var n = 0;
      return Store.pool(jobs, 4, function (j) {
        return readProject(j.dir, j.name).then(function (proj) {
          n++;
          return Store.Projects.put({
            id: proj.id, name: proj.name, fileName: j.name, handle: j.dir, folderName: j.dir.name,
            rootId: rootEntry.id, rootName: rootEntry.name, rel: j.rel,
            summary: { size: U.sizeLabel(proj), measure: proj.measure, sheets: proj.spreads.length, photos: proj.photos.length },
            updatedAt: proj.updatedAt || 0
          });
        });
      }).then(function () { return n; });
    });
  }

  function ProjectList(props) {
    var s = useState([]), list = s[0], setList = s[1];
    var st = useState({}), status = st[0], setStatus = st[1];
    var m = useState(''), msg = m[0], setMsg = m[1];
    var q = useState(''), query = q[0], setQuery = q[1];
    var ch = useState(null), chooser = ch[0], setChooser = ch[1];
    var rt = useState([]), roots = rt[0], setRoots = rt[1];
    var rs = useState({}), rootState = rs[0], setRootState = rs[1];
    function setRS(id, v) { setRootState(function (o) { var n = Object.assign({}, o); n[id] = v; return n; }); }

    function scan(r) {
      setRS(r.id, 'scan');
      return scanRoot(r, function () { }).then(function (n) { setRS(r.id, 'ok'); refresh(); return n; })
        .catch(function () { setRS(r.id, 'missing'); });
    }
    function loadRoots(andScan) {
      Store.Roots.list().then(function (l) {
        setRoots(l);
        l.forEach(function (r) {
          Store.permission(r.handle, false).then(function (ok) {
            if (!ok) { setRS(r.id, 'locked'); return; }
            if (andScan) return scan(r);
            setRS(r.id, 'ok');
          }).catch(function () { setRS(r.id, 'missing'); });
        });
      });
    }
    useEffect(function () { loadRoots(true); }, []);
    function linkRoot() {
      setMsg('');
      Store.pickDirectory({ id: 'archivio' }).then(function (dir) {
        return Store.Roots.list().then(function (l) {
          var i = 0;
          function same() {
            if (i >= l.length) return null;
            var r = l[i++];
            return r.handle.isSameEntry ? r.handle.isSameEntry(dir).then(function (y) { return y ? r : same(); }, same) : same();
          }
          return Promise.resolve(same()).then(function (ex) {
            var r = ex || { id: U.uid(), name: dir.name, handle: dir };
            if (!ex) l.push(r);
            return Store.Roots.save(l).then(function () { setRoots(l.slice()); return scan(r); }).then(function (n) {
              setMsg('Archivio «' + r.name + '» collegato: ' + (n || 0) + (n === 1 ? ' progetto trovato.' : ' progetti trovati.'));
            });
          });
        });
      }).catch(function (e) { if (e && e.name !== 'AbortError') setMsg('Impossibile collegare: ' + e.message); });
    }
    function rootClick(r) {
      var st0 = rootState[r.id];
      if (st0 === 'locked' || st0 === 'missing') {
        Store.permission(r.handle, true).then(function (ok) { if (ok) scan(r); else setRS(r.id, 'locked'); }).catch(function () { setRS(r.id, 'missing'); });
      } else scan(r);
    }
    function unlinkRoot(r, ev) {
      ev.stopPropagation();
      if (!root.confirm('Scollegare l’archivio «' + r.name + '»? I progetti restano sul disco.')) return;
      Store.Roots.list().then(function (l) { l = l.filter(function (x) { return x.id !== r.id; }); return Store.Roots.save(l).then(function () { setRoots(l); }); });
    }

    function refresh() {
      Store.Projects.list().then(function (l) {
        setList(l);
        l.forEach(function (e) {
          Store.permission(e.handle, false).then(function (ok) {
            if (!ok) return 'locked';
            return e.handle.getFileHandle(e.fileName).then(function () { return 'ok'; }, function () { return 'missing'; });
          }).catch(function () { return 'missing'; }).then(function (v) {
            setStatus(function (o) { var n = Object.assign({}, o); n[e.id] = v; return n; });
          });
        });
      });
    }
    useEffect(refresh, []);

    var od = useState(null), openDetail = od[0], setOpenDetail = od[1];   // dettagli tecnici dell'ultimo errore di apertura
    var op = useState(null), opening = op[0], setOpening = op[1];
    function fail(text, err) {
      setOpening(null); setMsg(text);
      setOpenDetail(err ? (err.name || '') + ': ' + (err.message || err) + (err.stack ? '\n' + String(err.stack).split('\n').slice(0, 5).join('\n') : '') : null);
      if (err) console.error(err);
    }
    function openEntry(e) {
      if (opening) return;
      setMsg(''); setOpenDetail(null); setOpening(e.id);
      Store.permission(e.handle, true).then(function (ok) {
        if (!ok) { fail('Permesso negato per la cartella «' + e.folderName + '». Riprova e alla domanda di Chrome scegli «Consenti».'); return; }
        // la cartella c'e'? (se il disco non e' collegato o la cartella e' stata spostata, qui fallisce)
        return withTimeout(Store.findAlbumFiles(e.handle), 10000, 'timeout').then(function (names) {
          if (names === 'timeout') throw Object.assign(new Error('La cartella «' + e.folderName + '» non risponde (disco lento, di rete o in standby).'), { name: 'TimeoutError' });
          if (names.indexOf(e.fileName) >= 0) return e.fileName;
          // il file non c'e' piu' con quel nome: rinominato da un altro computer? si cerca per codice del progetto
          return findProjectById(e.handle, e.id).then(function (n) {
            if (n) return n;
            var err = new Error('Nella cartella «' + e.folderName + '» non c’è più «' + e.fileName + '»: il progetto è stato rinominato, spostato o cancellato. Usa «Apri progetto da cartella…» e scegli la cartella dove si trova ora.');
            err.name = 'ProjectMoved'; throw err;
          });
        }, function (err) {
          setStatus(function (o) { var n = Object.assign({}, o); n[e.id] = 'missing'; return n; });
          var e2 = new Error('Non trovo la cartella «' + e.folderName + '»: il disco non è collegato oppure la cartella è stata spostata o rinominata. Collega il disco, oppure usa «Apri progetto da cartella…».');
          e2.name = 'FolderMissing'; e2.cause = err; throw e2;
        }).then(function (name) {
          if (!name) return;
          return openSession(e.handle, name, e.id).then(function (sess) {
            setOpening(null);
            if (name !== e.fileName) Store.Projects.put(Object.assign({}, e, { fileName: name })).catch(function () { });
            props.onOpen(sess);
          });
        });
      }).catch(function (err) {
        fail(err && (err.name === 'ProjectMoved' || err.name === 'FolderMissing' || err.name === 'TimeoutError') ? err.message
          : 'Il progetto «' + e.name + '» non si apre: ' + (err && err.name && err.name !== 'Error' ? Store.explain(err) : (err && err.message || err)), err);
      });
    }
    function copyOpenDetail() {
      var txt = ['CAP Album ' + appVersion(), navigator.userAgent, '', msg, '', openDetail || ''].join('\n');
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { }, function () { root.prompt('Copia questo testo', txt); }); else root.prompt('Copia questo testo', txt);
    }

    function openFolder() {
      setMsg('');
      Store.pickDirectory({ id: 'progetti' }).then(function (dir) {
        return Store.findAlbumFiles(dir).then(function (names) {
          if (!names.length) { setMsg('In «' + dir.name + '» non c’è nessun progetto (.album).'); return; }
          names.sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); });
          if (names.length > 1) { setChooser({ dir: dir, names: names }); return; }
          return openFromFolder(dir, names[0]);
        });
      }).catch(function (e) { if (e && e.name !== 'AbortError') setMsg('Impossibile aprire: ' + e.message); });
    }
    function openFromFolder(dir, name) {
      setChooser(null);
      return Store.Projects.list().then(function (l) {
        var ex = l.filter(function (e) { return e.fileName === name && e.folderName === dir.name; })[0];
        return openSession(dir, name, ex && ex.id).then(props.onOpen);
      }).catch(function (e) { setMsg(e.message); });
    }

    // Duplica: copia del file .album nella stessa cartella, con un nuovo nome.
    // Le cartelle delle foto restano collegate (stesse foto, nessuna copia dei JPEG).
    function duplicateEntry(e, ev) {
      ev.stopPropagation();
      setMsg('');
      var name = root.prompt('Nome della copia', e.name + ' - copia');
      if (!name || !name.trim()) return;
      name = name.trim();
      var fileName = Store.projectFileName(name);
      Store.permission(e.handle, true).then(function (ok) {
        if (!ok) throw new Error('Permesso negato per la cartella «' + e.folderName + '».');
        return e.handle.getFileHandle(fileName).then(function () { return true; }, function () { return false; });
      }).then(function (exists) {
        if (exists) throw new Error('Nella cartella «' + e.folderName + '» c’è già un progetto chiamato «' + name + '». Scegli un altro nome.');
        return readProject(e.handle, e.fileName);
      }).then(function (proj) {
        var oldId = proj.id, now = Date.now();
        proj.id = U.uid(); proj.name = name; proj.createdAt = now; proj.updatedAt = now;
        return Store.writeFile(e.handle, fileName, JSON.stringify(proj, null, 1)).then(function () {
          // le cartelle foto gia' autorizzate valgono anche per la copia
          return Promise.all((proj.sources || []).map(function (src) {
            return Store.KV.get('src:' + oldId + ':' + src.id).then(function (h) { if (h) return Store.KV.set('src:' + proj.id + ':' + src.id, h); }).catch(function () { });
          }));
        }).then(function () {
          var entry = Object.assign({}, e, { id: proj.id, name: name, fileName: fileName, updatedAt: now,
            summary: { size: U.sizeLabel(proj), measure: proj.measure, sheets: proj.spreads.length, photos: proj.photos.length } });
          return Store.Projects.put(entry);
        }).then(function () {
          refresh();
          setMsg('Creata la copia «' + name + '» nella cartella «' + e.folderName + '».');
        });
      }).catch(function (err) { setMsg(err.message); });
    }

    // Ridimensiona: apre il dialogo con il progetto letto dal file
    var rz = useState(null), resizing = rz[0], setResizing = rz[1];
    function resizeEntry(e, ev) {
      ev.stopPropagation(); setMsg('');
      Store.permission(e.handle, true).then(function (ok) {
        if (!ok) throw new Error('Permesso negato per la cartella «' + e.folderName + '».');
        return readProject(e.handle, e.fileName);
      }).then(function (proj) { setResizing({ e: e, proj: U.migrate(proj) }); }).catch(function (err) { setMsg(err.message); });
    }
    function applyResize(o) {
      var e = resizing.e, proj = resizing.proj, oldId = proj.id;
      var fileName = o.copy ? Store.projectFileName(o.name) : e.fileName;
      return (o.copy ? e.handle.getFileHandle(fileName).then(function () { return true; }, function () { return false; }) : Promise.resolve(false)).then(function (exists) {
        if (exists) throw new Error('Nella cartella «' + e.folderName + '» c’è già un progetto chiamato «' + o.name + '». Scegli un altro nome.');
        U.resizeProject(proj, o);
        if (o.copy) { proj.id = U.uid(); proj.name = o.name; proj.createdAt = Date.now(); }
        return Store.writeFile(e.handle, fileName, JSON.stringify(proj, null, 1));
      }).then(function () {
        return o.copy ? Promise.all((proj.sources || []).map(function (src) {
          return Store.KV.get('src:' + oldId + ':' + src.id).then(function (h) { if (h) return Store.KV.set('src:' + proj.id + ':' + src.id, h); }).catch(function () { });
        })) : null;
      }).then(function () {
        var entry = Object.assign({}, e, { id: proj.id, name: proj.name, fileName: fileName, updatedAt: proj.updatedAt,
          summary: { size: U.sizeLabel(proj), measure: proj.measure, sheets: proj.spreads.length, photos: proj.photos.length } });
        return Store.Projects.put(entry);
      }).then(function () {
        setResizing(null); refresh();
        setMsg(o.copy ? 'Creata la copia «' + proj.name + '» in formato ' + U.sizeLabel(proj) + '.' : '«' + proj.name + '» ora è in formato ' + U.sizeLabel(proj) + '.');
      });
    }

    // Rinomina: cambia il nome nel progetto e il nome del file .album
    function renameEntry(e, ev) {
      ev.stopPropagation();
      setMsg('');
      var name = root.prompt('Nuovo nome del progetto', e.name);
      if (!name || !name.trim() || name.trim() === e.name) return;
      name = name.trim();
      var nf = Store.projectFileName(name);
      Store.permission(e.handle, true).then(function (ok) {
        if (!ok) throw new Error('Permesso negato per la cartella «' + e.folderName + '».');
        if (nf.toLowerCase() === e.fileName.toLowerCase()) return false;
        return e.handle.getFileHandle(nf).then(function () { return true; }, function () { return false; });
      }).then(function (exists) {
        if (exists) throw new Error('Nella cartella «' + e.folderName + '» c’è già un progetto chiamato «' + name + '».');
        return readProject(e.handle, e.fileName);
      }).then(function (proj) {
        proj.name = name; proj.updatedAt = Date.now();
        return Store.writeFile(e.handle, nf, JSON.stringify(proj, null, 1)).then(function () {
          if (nf !== e.fileName) return e.handle.removeEntry(e.fileName).catch(function () { });
        }).then(function () {
          return Store.Projects.put(Object.assign({}, e, { name: name, fileName: nf, updatedAt: proj.updatedAt }));
        });
      }).then(function () { refresh(); setMsg('Progetto rinominato in «' + name + '».'); })
        .catch(function (err) { setMsg(err.message); });
    }

    function removeEntry(e, ev) {
      ev.stopPropagation();
      if (!root.confirm('Togliere «' + e.name + '» dall’elenco? Il file del progetto e le foto restano dove sono.')) return;
      Store.Projects.remove(e.id).then(refresh);
    }

    var shown = list.filter(function (e) { return !query || e.name.toLowerCase().indexOf(query.toLowerCase()) >= 0; });

    return html`<div class="list-screen">
      <div class="titlebar">CAP Album</div>
      <div class="list-body">
        <div class="list-head">
          <h1>Progetti</h1>
          <input class="search" type="search" placeholder="Cerca progetto" aria-label="Cerca progetto" value=${query} onInput=${function (e) { setQuery(e.target.value); }} />
          <button class="btn" onClick=${openFolder}>Apri progetto da cartella…</button>
          <button class="btn primary" onClick=${props.onNew}>+ Nuovo progetto</button>
        </div>
        <div class="roots">
          <span class="muted small">Archivi collegati</span>
          ${roots.map(function (r) {
            var v = rootState[r.id] || '';
            var label = v === 'locked' ? ' · clic per riattivare' : v === 'missing' ? ' · non collegato' : v.indexOf('scan') === 0 ? ' · ricerca progetti…' : '';
            return html`<span class=${cls('rootchip', v === 'ok' && 'ok', (v === 'locked' || v === 'missing') && 'off')} key=${r.id} role="button" tabindex="0" title="Clic per cercare di nuovo i progetti" onClick=${function () { rootClick(r); }}>
              <i></i>${r.name}${label}
              <button class="x" aria-label="Scollega archivio" title="Scollega" onClick=${function (ev) { unlinkRoot(r, ev); }}>×</button>
            </span>`;
          })}
          ${!roots.length ? html`<span class="muted small">nessuno — collega il disco dei lavori per ritrovare i progetti su ogni Mac</span>` : null}
          <button class="btn small" onClick=${linkRoot}>+ Collega archivio…</button>
        </div>
        ${opening ? html`<div class="notice">Apertura del progetto…</div>` : null}
        ${msg ? html`<div class="notice openmsg"><span>${msg}</span>${openDetail ? html`<button class="btn small" onClick=${copyOpenDetail} title="Copia i dettagli tecnici per mandarli a chi ti aiuta">Copia dettagli</button>` : null}</div>` : null}
        <div class="table">
          <div class="trow thead"><div>Nome</div><div>Formato</div><div>Fogli</div><div>Foto</div><div>Cartella</div><div>Modificato</div><div></div></div>
          ${shown.map(function (e) {
            var stt = status[e.id];
            return html`<div class=${cls('trow', stt === 'missing' && 'off')} key=${e.id} onClick=${function () { openEntry(e); }} role="button" tabindex="0">
              <div><strong>${e.name}</strong>
                ${stt === 'missing' ? html`<span class="warn">Non disponibile · disco non collegato</span>` : null}
                ${stt === 'locked' ? html`<span class="muted small">Clic per riattivare l’accesso</span>` : null}
              </div>
              <div>${e.summary.size}<span class="muted small">${e.summary.measure === 'single' ? 'Pagina singola' : 'Tavola doppia'}</span></div>
              <div>${e.summary.sheets}</div>
              <div>${e.summary.photos}</div>
              <div class="muted mono">${e.folderName}</div>
              <div class="muted">${new Date(e.updatedAt).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
              <div class="rowbtns"><button class="icon-btn rsz" aria-label="Ridimensiona progetto" title="Ridimensiona: cambia formato e rimpagina" onClick=${function (ev) { resizeEntry(e, ev); }}><i></i></button><button class="icon-btn ren" aria-label="Rinomina progetto" title="Rinomina progetto" onClick=${function (ev) { renameEntry(e, ev); }}>✎</button><button class="icon-btn dup" aria-label="Duplica progetto" title="Duplica progetto" onClick=${function (ev) { duplicateEntry(e, ev); }}><i></i></button><button class="icon-btn" aria-label="Togli dall'elenco" title="Togli dall'elenco" onClick=${function (ev) { removeEntry(e, ev); }}>×</button></div>
            </div>`;
          })}
          ${!shown.length ? html`<div class="trow empty-row"><div>Nessun progetto. Crea il primo con «Nuovo progetto» o apri una cartella che ne contiene uno.</div></div>` : null}
        </div>
        <p class="muted small">Ogni progetto è un file .album nella cartella del servizio. Questo elenco ricorda solo dove si trovano: clic su una riga per riaprirlo.</p>
      </div>
      <div class="appver muted small" title="Versione del programma in uso">CAP Album ${appVersion()}</div>
      ${resizing ? html`<${ResizeDialog} proj=${resizing.proj} allowCopy=${true} onApply=${applyResize} onCancel=${function () { setResizing(null); }} />` : null}
      ${chooser ? html`<div class="modal-bg" onClick=${function () { setChooser(null); }}>
        <div class="modal" onClick=${function (e) { e.stopPropagation(); }}>
          <div class="modal-head col"><h2>Quale progetto apro?</h2><span class="muted small">In «${chooser.dir.name}» ci sono ${chooser.names.length} progetti</span></div>
          <div class="modal-sec">
            ${chooser.names.map(function (n) { return html`<button class="btn listbtn" key=${n} onClick=${function () { openFromFolder(chooser.dir, n); }}>${n.replace(/\.album$/i, '')}</button>`; })}
          </div>
          <div class="modal-foot"><span class="grow"></span><button class="btn" onClick=${function () { setChooser(null); }}>Annulla</button></div>
        </div>
      </div>` : null}
    </div>`;
  }

  // ======================================================================
  // Nuovo progetto
  // ======================================================================
  function loadFormats() { try { return JSON.parse(localStorage.getItem('impaginatore.formats') || '[]'); } catch (e) { return []; } }
  function saveFormats(l) { try { localStorage.setItem('impaginatore.formats', JSON.stringify(l.slice(0, 12))); } catch (e) { /* niente */ } }

  function NewProject(props) {
    var init = { name: '', measure: 'single', inputW: '40,5', inputH: '30,5', sheets: '10', gap: '0,5', margin: '1', border: '0', safetyOn: false, sTop: '0,5', sBottom: '0,5', sLeft: '0,5', sRight: '0,5', useChapters: false };
    var fs = useState(init), f = fs[0], setF = fs[1];
    var ds = useState(null), dir = ds[0], setDir = ds[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var fm = useState(loadFormats), formats = fm[0], setFormats = fm[1];
    var tab = useState('recent'), tabV = tab[0], setTab = tab[1];

    function set(k, v) { setF(function (o) { var n = Object.assign({}, o); n[k] = v; return n; }); }
    var w = num(f.inputW), h = num(f.inputH);
    var spreadW = f.measure === 'single' ? w * 2 : w;
    var px = Exporter.cmToPx(spreadW, 300) + ' × ' + Exporter.cmToPx(h, 300) + ' px';

    function switchMeasure(m) {
      if (m === f.measure) return;
      var cw = num(f.inputW);
      setF(function (o) { return Object.assign({}, o, { measure: m, inputW: cw > 0 ? fmt(m === 'double' ? cw * 2 : cw / 2) : o.inputW }); });
    }
    function pickDir() {
      Store.pickDirectory({ id: 'servizi' }).then(function (d) {
        setDir(d);
        if (!f.name) set('name', d.name);
      }).catch(function () { });
    }
    function applyFormat(x) {
      setF(function (o) { return Object.assign({}, o, { measure: x.measure, inputW: fmt(x.w), inputH: fmt(x.h), sheets: String(x.sheets) }); });
    }
    function rememberFormat(fav) {
      var x = { measure: f.measure, w: w, h: h, sheets: parseInt(f.sheets, 10) || 10, fav: !!fav };
      var l = formats.filter(function (y) { return !(y.measure === x.measure && y.w === x.w && y.h === x.h); });
      var old = formats.filter(function (y) { return y.measure === x.measure && y.w === x.w && y.h === x.h; })[0];
      if (old && old.fav) x.fav = true;
      l.unshift(x); setFormats(l); saveFormats(l);
    }

    function create() {
      setErr('');
      var sheets = parseInt(f.sheets, 10);
      if (!f.name.trim()) return setErr('Scrivi il nome del progetto.');
      if (!dir) return setErr('Scegli la cartella del servizio.');
      if (!(w > 0 && h > 0)) return setErr('Controlla le misure.');
      if (!(sheets >= 1 && sheets <= 200)) return setErr('Il numero di fogli deve essere tra 1 e 200.');
      var fileName = Store.projectFileName(f.name.trim());
      dir.getFileHandle(fileName).then(function () { throw new Error('esiste'); }, function () { }).then(function () {
        var proj = U.newProject({
          name: f.name.trim(), measure: f.measure, inputW: w, inputH: h, sheets: sheets,
          gap: num(f.gap), margin: num(f.margin), border: num(f.border),
          safetyOn: f.safetyOn, safety: { top: num(f.sTop), bottom: num(f.sBottom), left: num(f.sLeft), right: num(f.sRight) },
          useChapters: f.useChapters
        });
        rememberFormat(false);
        var sess = new Session(dir, fileName, proj, proj.id);
        return activeRoots().then(function (roots) { sess.roots = roots; return sess.save(); }).then(function () { props.onCreated(sess); });
      }).catch(function (e) {
        if (e.message === 'esiste') setErr('In questa cartella c’è già un progetto con questo nome.');
        else setErr('Impossibile creare il progetto: ' + e.message);
      });
    }

    function field(label, key, unit, extra) {
      return html`<label class="field">${label}
        <span class="inp"><input type="text" inputmode="decimal" value=${f[key]} onInput=${function (e) { set(key, e.target.value); }} ...${extra || {}} />${unit ? html`<em>${unit}</em>` : null}</span>
      </label>`;
    }

    var shownFormats = formats.filter(function (x) { return tabV === 'recent' || x.fav; });

    return html`<div class="modal-bg">
      <div class="modal wide">
        <div class="modal-head"><h2>Nuovo progetto</h2><span class="muted small">300 dpi · sRGB</span></div>
        <div class="np-body">
          <div class="np-side">
            <div class="seg small-seg">
              <button class=${tabV === 'recent' ? 'on' : ''} onClick=${function () { setTab('recent'); }}>Recenti</button>
              <button class=${tabV === 'fav' ? 'on' : ''} onClick=${function () { setTab('fav'); }}>Preferiti</button>
            </div>
            ${shownFormats.map(function (x, i) {
              return html`<button class="preset" key=${i} onClick=${function () { applyFormat(x); }}>
                <span class="pv" style=${{ width: Math.min(40, 24 * (x.measure === 'single' ? x.w * 2 : x.w) / x.h / 2) + 'px' }}></span>
                <span><strong>${fmt(x.w)} × ${fmt(x.h)} cm</strong><span class="muted small">${x.measure === 'single' ? 'Pagina singola' : 'Tavola doppia'} · ${x.sheets} fogli${x.fav ? ' · ★' : ''}</span></span>
              </button>`;
            })}
            ${!shownFormats.length ? html`<p class="muted small">${tabV === 'recent' ? 'I formati usati compariranno qui.' : 'Nessun formato preferito.'}</p>` : null}
          </div>
          <div class="np-main">
            <label class="field">Nome progetto
              <span class="inp"><input type="text" value=${f.name} onInput=${function (e) { set('name', e.target.value); }} placeholder="Es. Matrimonio Nicola e Josella" /></span>
            </label>
            <div class="field">Cartella del servizio
              <div class="row">
                <div class="inp grow mono">${dir ? dir.name : 'Nessuna cartella scelta'}</div>
                <button class="btn" onClick=${pickDir}>Scegli…</button>
              </div>
              <span class="muted small">Il file del progetto viene salvato qui, accanto alle foto.</span>
            </div>
            <div class="row between">
              <span class="muted">Misura</span>
              <div class="seg" role="group" aria-label="Tipo di misura">
                <button class=${f.measure === 'single' ? 'on' : ''} onClick=${function () { switchMeasure('single'); }}>Pagina singola</button>
                <button class=${f.measure === 'double' ? 'on' : ''} onClick=${function () { switchMeasure('double'); }}>Tavola doppia</button>
              </div>
            </div>
            <div class="grid3">
              ${field(f.measure === 'single' ? 'Larghezza pagina' : 'Larghezza tavola', 'inputW', 'cm')}
              ${field('Altezza', 'inputH', 'cm')}
              ${field('Fogli', 'sheets', '')}
            </div>
            <div class="result">Tavola esportata: <strong>${fmt(spreadW)} × ${fmt(h)} cm</strong> · ${px}</div>
            <span class="muted small">L’abbondanza è già compresa nelle misure.</span>
            <div class="grid3">
              ${field('Spacco iniziale', 'gap', 'cm')}
              ${field('Margine iniziale', 'margin', 'cm')}
              ${field('Bordi iniziali', 'border', 'cm')}
            </div>
            <div class="sep"></div>
            <label class="check"><input type="checkbox" checked=${f.safetyOn} onChange=${function (e) { set('safetyOn', e.target.checked); }} /> Margini di sicurezza <span class="muted small">sul contorno esterno della tavola (non al centro), linee da mostrare a richiesta</span></label>
            ${f.safetyOn ? html`<div class="grid4">${field('Sopra', 'sTop', 'cm')}${field('Sotto', 'sBottom', 'cm')}${field('Sinistra', 'sLeft', 'cm')}${field('Destra', 'sRight', 'cm')}</div>` : null}
            <label class="check"><input type="checkbox" checked=${f.useChapters} onChange=${function (e) { set('useChapters', e.target.checked); }} /> Usa capitoli <span class="muted small">per i matrimoni</span></label>
            ${err ? html`<div class="error">${err}</div>` : null}
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn ghost" onClick=${function () { rememberFormat(true); }}>Salva formato nei preferiti</button>
          <span class="grow"></span>
          <button class="btn" onClick=${props.onCancel}>Annulla</button>
          <button class="btn primary" onClick=${create}>Crea progetto</button>
        </div>
      </div>
    </div>`;
  }


  // ======================================================================
  // Ridimensiona progetto (nuovo formato, stesse foto e tavole)
  // ======================================================================
  function ResizeDialog(props) {
    var pr = props.proj;
    var fs = useState({ measure: pr.measure, inputW: fmt(pr.inputW), inputH: fmt(pr.inputH), reflow: false, scaleStyle: false,
      copy: !!props.allowCopy, name: '' }), f = fs[0], setF = fs[1];
    var es = useState(''), err = es[0], setErr = es[1];
    var formats = useState(loadFormats)[0];
    function set(k, v) { setF(function (o) { var n = Object.assign({}, o); n[k] = v; return n; }); }
    var w = num(f.inputW), h = num(f.inputH);
    var oldW = pr.size.w, oldH = pr.size.h;
    var newW = f.measure === 'single' ? w * 2 : w, newH = h;
    var sizeTxt = fmt(w) + '×' + fmt(h);
    var defName = pr.name + ' ' + sizeTxt;
    var arOld = oldW / oldH, arNew = newW > 0 && newH > 0 ? newW / newH : arOld;
    var arDiff = Math.abs(arNew / arOld - 1);
    function switchMeasure(m) {
      if (m === f.measure) return;
      var cw = num(f.inputW);
      setF(function (o) { return Object.assign({}, o, { measure: m, inputW: cw > 0 ? fmt(m === 'double' ? cw * 2 : cw / 2) : o.inputW }); });
    }
    function apply() {
      setErr('');
      if (!(w > 0 && h > 0)) return setErr('Controlla le misure.');
      if (newW === oldW && newH === oldH && f.measure === pr.measure) return setErr('È già in questo formato.');
      var name = (f.name || defName).trim();
      Promise.resolve(props.onApply({ measure: f.measure, inputW: w, inputH: h, reflow: f.reflow, scaleStyle: f.scaleStyle, copy: f.copy, name: name }))
        .catch(function (e) { setErr(e.message); });
    }
    // anteprima: vecchio e nuovo formato alla stessa scala
    var S = 150 / Math.max(oldW, newW || oldW, 1);
    function box(W, H, cls2, label) {
      return html`<div class=${'rzbox ' + cls2} style=${{ width: W * S + 'px', height: H * S + 'px' }}><i style=${{ left: W * S / 2 + 'px' }}></i><span>${label}</span></div>`;
    }
    return html`<div class="modal-bg" onClick=${props.onCancel}>
      <div class="modal resize" onClick=${function (e) { e.stopPropagation(); }}>
        <div class="modal-head col"><h2>Ridimensiona progetto</h2><span class="muted small">${pr.name} · ora ${U.sizeLabel(pr)} ${pr.measure === 'single' ? 'pagina singola' : 'tavola doppia'}</span></div>
        <div class="modal-sec">
          ${formats.length ? html`<div class="rzpresets">${formats.slice(0, 8).map(function (x, i) {
            return html`<button class="chip" key=${i} onClick=${function () { setF(function (o) { return Object.assign({}, o, { measure: x.measure, inputW: fmt(x.w), inputH: fmt(x.h) }); }); }}>${fmt(x.w)}×${fmt(x.h)}${x.measure === 'double' ? ' doppia' : ''}${x.fav ? ' ★' : ''}</button>`;
          })}</div>` : null}
          <div class="row between">
            <span class="muted">Misura</span>
            <div class="seg" role="group" aria-label="Tipo di misura">
              <button class=${f.measure === 'single' ? 'on' : ''} onClick=${function () { switchMeasure('single'); }}>Pagina singola</button>
              <button class=${f.measure === 'double' ? 'on' : ''} onClick=${function () { switchMeasure('double'); }}>Tavola doppia</button>
            </div>
          </div>
          <div class="grid3">
            <label class="field">${f.measure === 'single' ? 'Larghezza pagina' : 'Larghezza tavola'}<span class="inp"><input type="text" inputmode="decimal" aria-label="Nuova larghezza" value=${f.inputW} onInput=${function (e) { set('inputW', e.target.value); }} /><em>cm</em></span></label>
            <label class="field">Altezza<span class="inp"><input type="text" inputmode="decimal" aria-label="Nuova altezza" value=${f.inputH} onInput=${function (e) { set('inputH', e.target.value); }} /><em>cm</em></span></label>
            <div class="field">Tavola<div class="result">${fmt(newW)} × ${fmt(newH)} cm</div></div>
          </div>
          <div class="rzprev">${box(oldW, oldH, 'old', 'ora')}${newW > 0 && newH > 0 ? box(newW, newH, 'new', 'nuovo') : null}</div>
          ${arDiff > 0.03 ? html`<div class="notice small">Le proporzioni cambiano (${fmt(arOld)} → ${fmt(arNew)}): le foto si ridispongono, nessuna viene tagliata.</div>` : html`<div class="muted small">Stesse proporzioni: le tavole restano identiche, solo più ${newW > oldW ? 'grandi' : 'piccole'}.</div>`}
          <div class="sep"></div>
          <div class="seg what" role="group" aria-label="Impaginazione">
            <button class=${!f.reflow ? 'on' : ''} onClick=${function () { set('reflow', false); }}>Mantieni impaginazione</button>
            <button class=${f.reflow ? 'on' : ''} onClick=${function () { set('reflow', true); }}>Rimpagina tutto</button>
          </div>
          <span class="muted small">${f.reflow ? 'Ogni tavola viene ricomposta da capo con l’impaginazione automatica per il nuovo formato (stesse foto, stesse tavole). Le modifiche fatte a mano ai bordi tra le foto si perdono.'
            : 'Ogni tavola tiene la sua disposizione e le sue proporzioni fra le foto, adattata al nuovo formato. Poi puoi ritoccare con ↑ ↓ o il doppio clic.'}</span>
          <label class="check"><input type="checkbox" checked=${f.scaleStyle} onChange=${function (e) { set('scaleStyle', e.target.checked); }} /> Scala anche spacco, margini e bordi <span class="muted small">altrimenti restano in cm come sono</span></label>
          <span class="muted small">I testi si spostano e si ridimensionano in proporzione. I margini di sicurezza non cambiano.</span>
          ${props.allowCopy ? html`<div class="sep"></div>
            <label class="check"><input type="checkbox" checked=${f.copy} onChange=${function (e) { set('copy', e.target.checked); }} /> Crea una copia <span class="muted small">l’originale resta com’è (consigliato)</span></label>
            ${f.copy ? html`<label class="field">Nome della copia<span class="inp"><input type="text" aria-label="Nome della copia" value=${f.name} placeholder=${defName} onInput=${function (e) { set('name', e.target.value); }} /></span></label>` : null}`
            : html`<span class="muted small">Si annulla con ⌘Z.</span>`}
          ${err ? html`<div class="error">${err}</div>` : null}
        </div>
        <div class="modal-foot"><span class="grow"></span>
          <button class="btn" onClick=${props.onCancel}>Annulla</button>
          <button class="btn primary" onClick=${apply}>${props.allowCopy && f.copy ? 'Crea copia ridimensionata' : 'Ridimensiona'}</button>
        </div>
      </div>
    </div>`;
  }

  // ======================================================================
  // Esporta
  // ======================================================================

  // Tavole appena esportate, viste dentro il programma (Chrome non puo' aprire il Finder)
  function ExportViewer(props) {
    var ts = useState({}), thumbs = ts[0], setThumbs = ts[1];
    var bg = useState(null), big = bg[0], setBig = bg[1];          // { i, url }
    useEffect(function () {
      var alive = true, made = [];
      Store.pool(props.names, 2, function (name) {
        return props.dir.getFileHandle(name).then(function (fh) { return fh.getFile(); })
          .then(function (f) { return createImageBitmap(f, { resizeWidth: 520, resizeQuality: 'high' }); })
          .then(function (bmp) {
            var c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
            return c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
          }).then(function (b) {
            var u = URL.createObjectURL(b); made.push(u);
            if (alive) setThumbs(function (o) { var n = Object.assign({}, o); n[name] = u; return n; });
          });
      });
      return function () { alive = false; made.forEach(function (u) { URL.revokeObjectURL(u); }); };
    }, []);
    function open(i) {
      var name = props.names[i]; if (!name) return;
      props.dir.getFileHandle(name).then(function (fh) { return fh.getFile(); }).then(function (f) {
        setBig(function (old) { if (old) URL.revokeObjectURL(old.url); return { i: i, url: URL.createObjectURL(f) }; });
      });
    }
    useEffect(function () {
      function k(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (big) { URL.revokeObjectURL(big.url); setBig(null); } else props.onClose(); }
        else if (big && e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); open(Math.min(props.names.length - 1, big.i + 1)); }
        else if (big && e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); open(Math.max(0, big.i - 1)); }
      }
      root.addEventListener('keydown', k, true);
      return function () { root.removeEventListener('keydown', k, true); };
    });
    useEffect(function () { return function () { if (big) URL.revokeObjectURL(big.url); }; }, []);
    return html`<div class="expview">
      <div class="erase-top"><strong>Tavole esportate</strong><span class="muted small">${props.path} · ${props.names.length} file</span><span class="grow"></span>
        <button class="btn small" onClick=${props.onClose}>Chiudi</button></div>
      ${big ? html`<div class="expbig" onClick=${function () { URL.revokeObjectURL(big.url); setBig(null); }}>
          <img src=${big.url} alt=${props.names[big.i]} onClick=${function (e) { e.stopPropagation(); }} />
          <div class="look-bar" onClick=${function (e) { e.stopPropagation(); }}>
            <button class="icon-btn" disabled=${big.i <= 0} onClick=${function () { open(big.i - 1); }}>‹</button>
            <span class="look-name">${props.names[big.i]}</span><span class="muted small">${big.i + 1} di ${props.names.length}</span>
            <button class="icon-btn" disabled=${big.i >= props.names.length - 1} onClick=${function () { open(big.i + 1); }}>›</button>
            <button class="icon-btn" onClick=${function () { URL.revokeObjectURL(big.url); setBig(null); }}>×</button>
          </div>
        </div>`
      : html`<div class="expgrid">${props.names.map(function (n, i) {
          return html`<button key=${n} class="exptile" onClick=${function () { open(i); }}>
            ${thumbs[n] ? html`<img src=${thumbs[n]} alt=${n} />` : html`<span class="ph-wait"></span>`}<span>${n}</span></button>`;
        })}</div>`}
    </div>`;
  }

  function ExportDialog(props) {
    var session = props.session, p = session.project;
    var os = useState(function () {
      var pq = 'media', what = 'both';
      try { pq = localStorage.getItem('impaginatore.provino') || 'media'; what = localStorage.getItem('impaginatore.esporta') || 'both'; } catch (e) { }
      return { jpg: what !== 'pdf', pdf: what !== 'jpg', prefix: 'tavola-', range: '', quality: 100, pdfq: PROOF[pq] ? pq : 'media' };
    }), o = os[0], setO = os[1];
    var ds = useState(null), dir = ds[0], setDir = ds[1];
    var rs = useState(null), run = rs[0], setRun = rs[1];
    var vw = useState(false), viewing = vw[0], setViewing = vw[1];
    var jobRef = useRef(null);
    // se una foto ci mette troppo lo diciamo (prima sembrava bloccato)
    var sl = useState(0), slow = sl[0], setSlow = sl[1];
    useEffect(function () {
      var t = setInterval(function () { var j = jobRef.current; setSlow(j && !j.stop ? Math.floor((Date.now() - j.since) / 1000) : 0); }, 1000);
      return function () { clearInterval(t); if (jobRef.current) { jobRef.current.stop = true; if (jobRef.current.abort) jobRef.current.abort(); } };
    }, []);
    // percorso leggibile della cartella: dall'archivio collegato (es. STORAGE) o dalla cartella del servizio
    function folderPath(dir) {
      var roots = (session.roots || []).slice(), i = 0;
      function next() {
        if (i >= roots.length) return session.service.resolve(dir).then(function (rel) { return rel ? [session.service.name].concat(rel) : [dir.name]; });
        var r = roots[i++];
        return r.handle.resolve(dir).then(function (rel) { return rel ? [r.name].concat(rel) : next(); }, next);
      }
      return Promise.resolve(next()).then(function (parts) { return parts.join(' › '); }, function () { return dir.name; });
    }
    function openPdf() {
      var w = root.open('', '_blank');     // aperta subito, al clic, cosi' Chrome non la blocca
      session.service.getFileHandle(run.pdfName).then(function (fh) { return fh.getFile(); }).then(function (f) {
        var u = URL.createObjectURL(new Blob([f], { type: 'application/pdf' }));
        if (w && !w.closed) w.location.href = u; else root.open(u, '_blank');
        setTimeout(function () { URL.revokeObjectURL(u); }, 120000);
      }).catch(function () { if (w) w.close(); setRun(Object.assign({}, run, { error: 'Provino non trovato' })); });
    }
    function set(k, v) { setO(function (x) { var n = Object.assign({}, x); n[k] = v; return n; }); }
    function setWhat(w) {
      setO(function (x) { return Object.assign({}, x, { jpg: w !== 'pdf', pdf: w !== 'jpg' }); });
      setRun(null);
      try { localStorage.setItem('impaginatore.esporta', w); } catch (e) { }
    }

    function parseRange(txt, n) {
      if (!txt.trim()) return Array.from({ length: n }, function (_, i) { return i; });
      var out = [];
      txt.split(',').forEach(function (part) {
        var m = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/);
        if (!m) return;
        var a = parseInt(m[1], 10), b = m[2] ? parseInt(m[2], 10) : a;
        for (var i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 1 && i <= n && out.indexOf(i - 1) < 0) out.push(i - 1);
      });
      return out.sort(function (a, b) { return a - b; });
    }

    function styleOfFor(spread) {
      return function (item) { return !spread.split ? spread.s : (item.side === 'R' ? spread.sR : spread.sL); };
    }

    function go() {
      var list = parseRange(o.range, p.spreads.length);
      if (!list.length) { setRun({ error: 'Nessuna tavola nell’intervallo indicato.' }); return; }
      var digits = Math.max(2, String(p.spreads.length).length);
      var target = !o.jpg ? Promise.resolve(null) : dir ? Promise.resolve(dir) : Store.dirAt(session.service, ['Tavole stampa'], true);
      var steps = (o.jpg ? list.length : 0) + (o.pdf ? p.spreads.length : 0), step = 0;
      setRun({ step: 0, steps: steps, label: 'Preparazione…' });
      // stato del lavoro in corso: interrompibile, con la foto su cui sta lavorando e un controllo dei tempi
      var job = { stop: false, label: '', photo: '', since: Date.now() };
      // "Interrompi" chiude subito anche se una foto non risponde (disco scollegato, file in iCloud)
      var stopped = new Promise(function (res, rej) { job.abort = function () { var e = new Error('Esportazione interrotta.'); e.name = 'AbortError'; rej(e); }; });
      jobRef.current = job;
      function check() { if (job.stop) { var e = new Error('Esportazione interrotta.'); e.name = 'AbortError'; throw e; } }
      function show(label) { check(); job.label = label; job.since = Date.now(); setRun({ step: step, steps: steps, label: label, photo: job.photo }); }
      function onPhoto(k, n, pid) {
        check();
        var ph = session.byId[pid]; job.photo = (ph ? ph.name : '') + ' (' + (k + 1) + ' di ' + n + ')'; job.since = Date.now();
        setRun({ step: step, steps: steps, label: job.label, photo: job.photo });
      }
      function withTimeout(pr, ms, what) {
        return new Promise(function (res, rej) {
          var t = setTimeout(function () { rej(new Error('«' + what + '» non risponde da ' + Math.round(ms / 1000) + ' secondi (disco lento o scollegato, file in iCloud non scaricato?)')); }, ms);
          pr.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
        });
      }
      function bitmapOf(pid, need) {
        var ph = session.byId[pid];
        return withTimeout(session.fileOf(ph).then(function (f) {
          return Exporter.decodeFor(f, need && Object.assign({ ar: session.arOf(pid) }, need));
        }), 180000, ph.name).catch(function (e) {
          if (e && e.name === 'AbortError') throw e;
          var e2 = new Error('foto «' + ph.name + '»: ' + Store.explain(e)); e2.name = e.name; throw e2;
        });
      }
      function release(pid, bmp) { bmp.close(); }
      function free(cv) { try { cv.width = 1; cv.height = 1; } catch (e) { } }   // libera subito la memoria della tavola
      var arOf = function (pid) { return session.arOf(pid); };
      var chain = target.then(function (outDir) {
        var c = Promise.resolve();
        if (o.jpg) list.forEach(function (i) {
          c = c.then(function () {
            show('Tavola ' + (i + 1) + ' di ' + p.spreads.length + ' (JPG)');
            var sp = p.spreads[i];
            return Exporter.renderSpread({ spread: sp, size: p.size, dpi: 300, arOf: arOf, getBitmap: bitmapOf, release: release, styleOf: styleOfFor(sp), onPhoto: onPhoto })
              .then(function (cv) { job.photo = 'salvataggio del JPG'; setRun({ step: step, steps: steps, label: job.label, photo: job.photo }); return Exporter.canvasToJpeg(cv, o.quality / 100, 300).then(function (b) { free(cv); return b; }); })
              .then(function (blob) { return Store.writeFile(outDir, o.prefix + String(i + 1).padStart(digits, '0') + '.jpg', blob); })
              .then(function () { step++; job.photo = ''; }, function (e) { if (!e || e.name === 'AbortError') throw e; var e2 = new Error('tavola ' + (i + 1) + ', ' + (e instanceof DOMException ? Store.explain(e) : e.message)); e2.name = e.name; throw e2; });
          });
        });
        if (o.pdf) {
          var pages = [];
          p.spreads.forEach(function (sp, i) {
            c = c.then(function () {
              show('Provino: tavola ' + (i + 1) + ' di ' + p.spreads.length);
              var thumbBmp = function (pid) {
                var url = session.previews[pid] || session.thumbs[pid];
                var ph = session.byId[pid];
                var src = session.previews[pid] ? fetch(url).then(function (r) { return r.blob(); }) : Store.previewFor(session.service, ph, function () { return session.fileOf(ph); }).catch(function () { return fetch(session.thumbs[pid]).then(function (r) { return r.blob(); }); });
                return src.then(function (b) { return createImageBitmap(b); });
              };
              var pq = PROOF[o.pdfq] || PROOF.media;
              return Exporter.renderSpread({ spread: sp, size: p.size, dpi: pq.dpi, arOf: arOf, getBitmap: pq.orig ? bitmapOf : thumbBmp, release: release, styleOf: styleOfFor(sp), onPhoto: onPhoto })
                .then(function (cv) { return cv.convertToBlob({ type: 'image/jpeg', quality: pq.q }).then(function (b) { free(cv); return b; }); })
                .then(function (b) { return b.arrayBuffer(); })
                .then(function (buf) { pages.push({ jpeg: new Uint8Array(buf), wPt: p.size.w / 2.54 * 72, hPt: p.size.h / 2.54 * 72 }); step++; });
            });
          });
          c = c.then(function () {
            return Store.writeFile(session.service, p.name.replace(/[\/\\:*?"<>|]/g, '-') + ' - provino.pdf', Exporter.buildPdf(pages));
          });
        }
        return c.then(function () { return outDir; });
      });
      var names = list.map(function (i) { return o.prefix + String(i + 1).padStart(digits, '0') + '.jpg'; });
      var pdfName = p.name.replace(/[\/\\:*?"<>|]/g, '-') + ' - provino.pdf';
      Promise.race([chain, stopped]).then(function (outDir) {
        return Promise.all([o.jpg ? folderPath(outDir) : null, o.pdf ? folderPath(session.service) : null]).then(function (paths) { return { outDir: outDir, paths: paths }; });
      }).then(function (res) {
        var outDir = res.outDir;
        setRun({ done: true, outDir: o.jpg ? outDir : null, names: o.jpg ? names : null, pdfName: o.pdf ? pdfName : null, jpgPath: res.paths[0], pdfPath: res.paths[1], msg: (o.jpg ? list.length + ' tavole JPG in «' + outDir.name + '»' : '') + (o.jpg && o.pdf ? ' · ' : '') + (o.pdf ? 'provino PDF in «' + session.service.name + '»' : '') });
      }).catch(function (e) {
        console.error(e);
        if (e && e.name === 'AbortError') setRun({ error: 'Esportazione interrotta. I file già salvati restano nella cartella.' });
        else setRun({ error: 'Esportazione interrotta: ' + (e && e.message ? e.message : Store.explain(e)) });
      }).then(function () { if (jobRef.current === job) jobRef.current = null; });
    }
    function stopExport() { var j = jobRef.current; if (j) { j.stop = true; if (j.abort) j.abort(); } }

    function pickOut() {
      Store.pickDirectory({ startIn: session.service }).then(setDir).catch(function () { });
    }

    var busy = run && !run.done && !run.error && run.steps;
    return html`<div class="modal-bg">
      <div class="modal">
        <div class="modal-head col"><h2>Esporta</h2><span class="muted small">${p.name} · ${p.spreads.length} tavole</span></div>
        <div class="modal-sec">
          <div class="seg what" role="group" aria-label="Cosa esportare">${[['both', 'Tavole + provino'], ['jpg', 'Solo tavole (JPG)'], ['pdf', 'Solo provino (PDF)']].map(function (w) {
            var on = w[0] === 'both' ? o.jpg && o.pdf : w[0] === 'jpg' ? o.jpg && !o.pdf : !o.jpg && o.pdf;
            return html`<button key=${w[0]} class=${on ? 'on' : ''} onClick=${function () { setWhat(w[0]); }}>${w[1]}</button>`;
          })}</div>
        </div>
        ${o.jpg ? html`<div class="modal-sec">
          <strong>Tavole per la stampa (JPG)</strong>
          <div class="field">Cartella
            <div class="row"><div class="inp grow mono">${dir ? dir.name : session.service.name + ' / Tavole stampa'}</div><button class="btn" onClick=${pickOut}>Scegli…</button></div>
          </div>
          <div class="grid2">
            <label class="field">Nome file<span class="inp"><input type="text" value=${o.prefix} onInput=${function (e) { set('prefix', e.target.value); }} /></span><span class="muted small">${o.prefix}01.jpg, ${o.prefix}02.jpg…</span></label>
            <label class="field">Tavole<span class="inp"><input type="text" value=${o.range} placeholder="Tutte (es. 1-3, 7)" onInput=${function (e) { set('range', e.target.value); }} /></span></label>
          </div>
          <div class="result row">
            <span class="grow">${fmt(p.size.w)} × ${fmt(p.size.h)} cm · ${Exporter.cmToPx(p.size.w, 300)} × ${Exporter.cmToPx(p.size.h, 300)} px · 300 dpi · sRGB</span>
            <label class="row">Qualità <input type="range" min="70" max="100" value=${o.quality} onInput=${function (e) { set('quality', +e.target.value); }} /> ${o.quality}%</label>
          </div>
        </div>` : null}
        ${o.pdf ? html`<div class="modal-sec">
          <strong>Provino per il cliente (PDF)</strong>
          <span class="muted small mono">${p.name} - provino.pdf · nella cartella del servizio</span>
          <div class="row proofq">
            <span class="muted small">Qualità</span>
            <div class="seg">${Object.keys(PROOF).map(function (k) {
              return html`<button key=${k} class=${o.pdfq === k ? 'on' : ''} onClick=${function () { set('pdfq', k); try { localStorage.setItem('impaginatore.provino', k); } catch (e) { } }}>${PROOF[k].label}</button>`;
            })}</div>
            <span class="muted small">${Exporter.cmToPx(p.size.w, PROOF[o.pdfq].dpi)} × ${Exporter.cmToPx(p.size.h, PROOF[o.pdfq].dpi)} px · ${PROOF[o.pdfq].note}</span>
          </div>
          <span class="muted small">Il provino comprende sempre tutte le tavole.</span>
        </div>` : null}
        ${run ? html`<div class="modal-sec">
          ${run.error ? html`<div class="error">${run.error}</div>` : null}
          ${run.done ? html`<div class="okmsg">Fatto: ${run.msg}</div>
            <div class="exported">
              ${run.jpgPath ? html`<div class="exprow"><span class="fold-ic"></span><span class="mono small">${run.jpgPath}</span>
                <button class="btn small primary" onClick=${function () { setViewing(true); }}>Visualizza file</button>
                <button class="btn small" title="Copia il percorso della cartella" onClick=${function () { if (navigator.clipboard) navigator.clipboard.writeText(run.jpgPath.split(' › ').join('/')); }}>Copia percorso</button></div>` : null}
              ${run.pdfPath ? html`<div class="exprow"><span class="fold-ic"></span><span class="mono small">${run.pdfPath} › ${run.pdfName}</span>
                <button class="btn small ${run.jpgPath ? '' : 'primary'}" onClick=${openPdf}>Apri provino</button></div>` : null}
              <span class="muted small">Chrome non può aprire il Finder: le tavole si vedono qui e il percorso ti dice dove trovarle sul disco.</span>
            </div>` : null}
          ${busy ? html`<div class="progress"><div style=${{ width: (run.step / run.steps * 100) + '%' }}></div></div>
            <span class="muted small">${run.label}${run.photo ? ' · ' + run.photo : ''}</span>
            ${slow >= (root.__capSlowAfter || 45) ? html`<span class="slowmsg small">Ci sta mettendo molto (${slow} s su questo passaggio). Con foto molto grandi o un Mac con poca memoria è normale che vada piano; se resta fermo qui, premi «Interrompi» e prova con meno tavole alla volta (campo «Tavole», es. 1-10).</span>` : null}` : null}
        </div>` : null}
        ${viewing && run && run.outDir ? html`<${ExportViewer} dir=${run.outDir} names=${run.names} path=${run.jpgPath} onClose=${function () { setViewing(false); }} />` : null}
        <div class="modal-foot">
          <span class="grow"></span>
          ${busy ? html`<button class="btn" onClick=${stopExport}>Interrompi</button>` : html`<button class="btn" onClick=${props.onClose}>${run && run.done ? 'Chiudi' : 'Annulla'}</button>`}
          ${!(run && run.done) ? html`<button class="btn primary" onClick=${go} disabled=${busy || (!o.jpg && !o.pdf)}>Esporta</button>` : null}
        </div>
      </div>
    </div>`;
  }

  // ======================================================================
  // Combinazioni (griglia di alternative)
  // ======================================================================
  function CombosDialog(props) {
    var session = props.session, spread = props.spread, key = props.regionKey, count = props.count;
    var shown = Math.min(count, 24);
    var field = COMBO_FIELD[key], tf = TREE_FIELD[key];
    var tiles = [];
    for (var i = 0; i < shown; i++) {
      var ov = {}; ov[field] = i; ov[tf] = null;
      tiles.push(html`<button class=${cls('combo-tile', !props.custom && props.index === i && 'on')} key=${i} onClick=${(function (k) { return function () { props.onPick(k); }; })(i)}>
        <${SpreadView} session=${session} spread=${spread} scale=${260 / session.project.size.w} comboOverride=${ov} className="static" />
      </button>`);
    }
    return html`<div class="modal-bg" onClick=${props.onClose}>
      <div class="modal combos" onClick=${function (e) { e.stopPropagation(); }}>
        <div class="modal-head"><h2>Combinazioni</h2><span class="muted small">${count} alternative${key !== 'S' ? (key === 'L' ? ' · pagina sinistra' : ' · pagina destra') : ''}</span></div>
        <div class="combo-grid">${tiles}</div>
        <div class="modal-foot"><span class="grow"></span><button class="btn" onClick=${props.onClose}>Chiudi</button></div>
      </div>
    </div>`;
  }

  // ---------- componenti che si ridisegnano solo quando serve ----------
  function PhotoGrid(props) { Component.call(this, props); }
  PhotoGrid.prototype = Object.create(Component.prototype);
  PhotoGrid.prototype.constructor = PhotoGrid;
  PhotoGrid.prototype.shouldComponentUpdate = function (np) { return np.sig !== this.props.sig || np.hi !== this.props.hi; };
  // Con miniature grandi o schermo Retina le miniature da 360 px non bastano: per le foto visibili
  // si carica una versione da 900 px (salvata nella cache del servizio, la volta dopo e' immediata).
  PhotoGrid.prototype.componentDidMount = function () { this.watch(); };
  PhotoGrid.prototype.componentDidUpdate = function () { this.watch(); };
  PhotoGrid.prototype.componentWillUnmount = function () { if (this.io) this.io.disconnect(); };
  PhotoGrid.prototype.watch = function () {
    var self = this, el = this.base, session = this.props.session;
    if (!el) return;
    if (!this.props.hi) { if (this.io) { this.io.disconnect(); this.io = null; } return; }
    var win = el.ownerDocument.defaultView;
    if (!this.io || this.ioRoot !== el) {
      if (this.io) this.io.disconnect();
      this.ioRoot = el;
      this.io = new win.IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var pid = en.target.getAttribute('data-pid');
          if (en.isIntersecting) session.needThumbHi(pid); else session.dropThumbHi(pid);
        });
      }, { root: el, rootMargin: '300px 0px' });
    }
    var io = this.io;
    el.querySelectorAll('.tile').forEach(function (t) { if (!t._hiObs) { t._hiObs = 1; io.observe(t); } });
  };
  PhotoGrid.prototype.render = function (props) {
    var session = props.session, api = props.api, used = props.used, here = props.here, sel = props.sel, colors = props.chapterColor;
    return html`<div class="grid">
      ${props.photos.map(function (ph, i) {
        var u = used[ph.id];
        return html`<div key=${ph.id} data-pid=${ph.id} class=${cls('tile', sel[ph.id] && 'sel', u && 'used', here[ph.id] && 'here')}
          draggable="true" onDragStart=${function (e) { api.current.tileDragStart(e, ph); }} onDragEnd=${function () { api.current.dragEnd(); }}
          onClick=${function (e) { api.current.tileClick(e, ph, i); }} onDblClick=${function () { api.current.tileDbl(ph); }} title=${ph.path}
          style=${ph.chapter && colors[ph.chapter] ? { boxShadow: 'inset 0 2px 0 ' + colors[ph.chapter] } : null}>
          ${session.thumbs[ph.id] ? html`<img src=${(props.hi && session.thumbsHi[ph.id]) || session.thumbs[ph.id]} draggable=${false} loading="lazy" />` : html`<span class="ph-wait"></span>`}
          <span class="nm">${ImageDecode.stripExt(ph.name)}</span>
          ${u ? html`<span class="badge">${u > 1 ? u : '✓'}</span>` : null}
        </div>`;
      })}
    </div>`;
  };


  // ======================================================================
  // Rimozione oggetti: pennello sulla foto intera + ricostruzione
  // ======================================================================
  function EraseEditor(props) {
    var session = useSession(props.session), ph = props.ph;
    var applied = (ph.erase && ph.erase.strokes) || [];
    var st = useState(function () { return applied.slice(); }), strokes = st[0], setStrokes = st[1];
    var br = useState(function () { var v = 0; try { v = parseInt(localStorage.getItem('impaginatore.pennello'), 10); } catch (e) { } return v >= 6 && v <= 160 ? v : 28; });
    var brush = br[0], setBrushState = br[1];
    function setBrush(v) { setBrushState(v); try { localStorage.setItem('impaginatore.pennello', String(v)); } catch (e) { } }
    var bs = useState(''), busy = bs[0], setBusy = bs[1];
    var er = useState(''), err = er[0], setErr = er[1];
    var cmp = useState(false), compare = cmp[0], setCompare = cmp[1];
    var og = useState(null), origUrl = og[0], setOrigUrl = og[1];
    var ws = useState({ w: root.innerWidth, h: root.innerHeight }), win = ws[0], setWin = ws[1];
    var cv = useRef(null), cur = useRef(null), drawing = useRef(null);
    var nApplied = useRef(applied.length);
    var pending = strokes.slice(nApplied.current);

    useEffect(function () {
      function rs() { setWin({ w: root.innerWidth, h: root.innerHeight }); }
      root.addEventListener('resize', rs);
      session.needPreview(ph.id);
      // anteprima dell'originale per il confronto
      var url = null;
      Store.previewFor(session.service, Object.assign({}, ph, { erase: null }), function () { return session.originalFileOf(ph); })
        .then(function (b) { url = URL.createObjectURL(b); setOrigUrl(url); }).catch(function () { });
      if (Eraser.supported()) Eraser.preload(function () { }).catch(function () { });
      return function () { root.removeEventListener('resize', rs); if (url) URL.revokeObjectURL(url); };
    }, []);

    // misura dell'immagine a schermo
    var availW = win.w - 80, availH = win.h - 150, ar = ph.ar || 1.5;
    var dw = Math.min(availW, availH * ar), dh = dw / ar;
    var src = compare && origUrl ? origUrl : (session.previews[ph.id] || session.thumbs[ph.id]);

    function redraw(mouse) {
      var c = cv.current; if (!c) return;
      var x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
      if (!compare) {
        x.save(); x.globalAlpha = 0.55; x.strokeStyle = '#ff3b30'; x.fillStyle = '#ff3b30'; x.lineCap = 'round'; x.lineJoin = 'round';
        pending.concat(drawing.current ? [drawing.current] : []).forEach(function (s) {
          x.lineWidth = 2 * s.r * dw; x.beginPath();
          s.pts.forEach(function (p, k) { if (k) x.lineTo(p[0] * dw, p[1] * dh); else x.moveTo(p[0] * dw, p[1] * dh); });
          if (s.pts.length === 1) { x.arc(s.pts[0][0] * dw, s.pts[0][1] * dh, s.r * dw, 0, Math.PI * 2); x.fill(); } else x.stroke();
        });
        x.restore();
      }
      var m = mouse || cur.current;
      if (m && !busy) { x.beginPath(); x.arc(m[0], m[1], brush / 2, 0, Math.PI * 2); x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = 1.5; x.stroke(); x.beginPath(); x.arc(m[0], m[1], brush / 2 + 1.5, 0, Math.PI * 2); x.strokeStyle = 'rgba(0,0,0,.5)'; x.lineWidth = 1; x.stroke(); }
    }
    useEffect(function () { redraw(); });

    function pos(e) { var r = cv.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    function down(e) {
      if (busy || compare || e.button !== 0) return;
      e.preventDefault(); cv.current.setPointerCapture(e.pointerId);
      var p = pos(e);
      drawing.current = { r: brush / 2 / dw, pts: [[p[0] / dw, p[1] / dh]] };
      redraw(p);
    }
    function move(e) {
      var p = pos(e); cur.current = p;
      if (drawing.current) {
        var s = drawing.current, last = s.pts[s.pts.length - 1];
        if (Math.hypot(p[0] - last[0] * dw, p[1] - last[1] * dh) > 2) s.pts.push([Math.max(0, Math.min(1, p[0] / dw)), Math.max(0, Math.min(1, p[1] / dh))]);
      }
      redraw(p);
    }
    function up() {
      if (!drawing.current) return;
      var s = drawing.current; drawing.current = null;
      s.pts = s.pts.map(function (p) { return [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5]; });
      s.r = Math.round(s.r * 1e5) / 1e5;
      setStrokes(strokes.concat([s]));
    }
    function undoStroke() { if (pending.length) setStrokes(strokes.slice(0, -1)); }
    function run() {
      if (!pending.length || busy) return;
      if (!Eraser.supported()) { setErr('La rimozione oggetti funziona nell’app installata (o dal sito), non aprendo il file dal disco.'); return; }
      setErr(''); setBusy('Preparazione…');
      session.setErase(ph, strokes, function (m) { setBusy(m); }).then(function () {
        nApplied.current = strokes.length; setBusy('');
      }).catch(function (e) { console.error(e); setBusy(''); setErr('Rimozione non riuscita: ' + (e && e.message ? e.message : e)); });
    }
    function restore() {
      if (busy || !(ph.erase || pending.length)) return;
      if (ph.erase && !root.confirm('Tornare alla foto originale? Le rimozioni fatte su questa foto vengono tolte (in tutto l’album).')) return;
      setBusy('Ripristino…');
      session.setErase(ph, []).then(function () { nApplied.current = 0; setStrokes([]); setBusy(''); });
    }
    useEffect(function () {
      function onKey(e) {
        var mod = e.metaKey || e.ctrlKey;
        if (e.key === 'Escape') { e.preventDefault(); if (!busy) props.onClose(); }
        else if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undoStroke(); }
        else if (e.key === 'Enter') { e.preventDefault(); run(); }
        else if (e.key === '[') setBrush(Math.max(6, brush - 4));
        else if (e.key === ']') setBrush(Math.min(160, brush + 4));
        e.stopPropagation();
      }
      root.addEventListener('keydown', onKey, true);
      return function () { root.removeEventListener('keydown', onKey, true); };
    });

    return html`<div class="erasebox">
      <div class="erase-top">
        <strong>Rimuovi oggetti</strong><span class="muted small">${ph.name} · passa il pennello sull’elemento da togliere, poi «Rimuovi»</span>
        <span class="grow"></span>
        ${ph.erase ? html`<span class="tag">${ph.erase.strokes.length} ${ph.erase.strokes.length === 1 ? 'ritocco applicato' : 'ritocchi applicati'}</span>` : null}
      </div>
      <div class="erase-stage">
        <div class="erase-frame" style=${{ width: dw + 'px', height: dh + 'px' }}>
          ${src ? html`<img src=${src} draggable=${false} alt=${ph.name} />` : html`<span class="ph-wait"></span>`}
          <canvas ref=${cv} width=${Math.round(dw)} height=${Math.round(dh)} class=${cls(busy && 'busy')}
            onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}
            onPointerLeave=${function () { cur.current = null; redraw(); }}></canvas>
          ${busy ? html`<div class="erase-busy"><i></i>${busy}</div>` : null}
          ${compare ? html`<div class="erase-orig">Originale</div>` : null}
        </div>
      </div>
      <div class="erase-bar">
        <label class="adjctl" title="Dimensione del pennello ( [ e ] da tastiera )"><span>Pennello</span>
          <input type="range" min="6" max="160" step="2" value=${brush} aria-label="Dimensione del pennello" onInput=${function (e) { setBrush(+e.target.value); }} /></label>
        <button class="btn small" disabled=${!pending.length || busy} title="Annulla l’ultimo tratto (⌘Z)" onClick=${undoStroke}>Annulla tratto</button>
        <button class="btn primary small" disabled=${!pending.length || busy} title="Rimuovi le zone colorate (Invio)" onClick=${run}>Rimuovi</button>
        <span class="sep"></span>
        <button class="btn small" disabled=${!origUrl || !!busy} title="Tieni premuto per vedere l’originale"
          onPointerDown=${function () { setCompare(true); }} onPointerUp=${function () { setCompare(false); }} onPointerLeave=${function () { setCompare(false); }}>Confronta</button>
        <button class="btn small" disabled=${!!busy || !(ph.erase || pending.length)} onClick=${restore}>Ripristina originale</button>
        <button class="btn small" disabled=${!!busy} onClick=${props.onClose}>Fatto</button>
      </div>
      ${err ? html`<div class="erase-err">${err}</div>` : null}
    </div>`;
  }

  // Qualita' del provino PDF: risoluzione della tavola, compressione e sorgente delle foto
  var PROOF = {
    leggera: { label: 'Leggera', dpi: 60, q: 0.72, orig: false, note: 'file piccolo, poco nitido' },
    media: { label: 'Media', dpi: 110, q: 0.84, orig: false, note: 'nitido a schermo, adatto all’invio' },
    alta: { label: 'Alta', dpi: 160, q: 0.9, orig: true, note: 'molto nitido, file pesante, più lento' }
  };

  // ======================================================================
  // Modalita' professionale: foto posizionate liberamente sulla tavola
  // (come la "modalita' libera" di AlbumTeller). Si lavora su una copia;
  // "Conferma" la salva nella tavola, "Annulla" la butta.
  // ======================================================================
  var PRO_RATIOS = [['Libera', 0], ['Foto', -1], ['1:1', 1], ['3:2', 1.5], ['2:3', 2 / 3], ['4:3', 4 / 3], ['3:4', 0.75], ['4:5', 0.8], ['5:4', 1.25], ['16:9', 16 / 9]];
  function r3(v) { return Math.round(v * 1000) / 1000; }

  function ProEditor(props) {
    var session = props.session, p = session.project, size = p.size, spread = props.spread;
    var arOf = function (pid) { return session.arOf(pid); };
    var W = size.w, H = size.h;
    // stato di lavoro: foto (copia) e cornici in cm, nell'ordine dei livelli
    var init = useRef(null);
    if (!init.current) {
      var lay0 = Layout.layoutSpread(spread, size, arOf);
      init.current = { items: U.clone(spread.items), rects: lay0.placed.map(function (pl) { return { id: pl.item.id, x: r3(pl.x), y: r3(pl.y), w: r3(pl.w), h: r3(pl.h) }; }) };
    }
    var ds = useState(init.current), doc = ds[0], setDoc = ds[1];
    var hs = useState({ undo: [], redo: [] }), hist = hs[0], setHist = hs[1];
    var ss = useState([]), sel = ss[0], setSel = ss[1];
    var ts = useState('select'), tool = ts[0], setTool = ts[1];
    var zs = useState(1), zoom = zs[0], setZoom = zs[1];
    var rs = useState(true), rulers = rs[0], setRulers = rs[1];
    var ms = useState(true), magnet = ms[0], setMagnet = ms[1];
    var gs = useState(null), guides = gs[0], setGuides = gs[1];      // { v: [x], h: [y], eq: [{x,y,w,h}], label }
    var mq = useState(null), marquee = mq[0], setMarquee = mq[1];
    var vs = useState({ w: 1200, h: 700 }), view = vs[0], setView = vs[1];
    var menu = useState(null), openMenu = menu[0], setOpenMenu = menu[1];
    var box = useRef(null), dragRef = useRef(null);
    var dirty = hist.undo.length > 0;

    useEffect(function () {
      function fit() { var b = box.current; if (b) setView({ w: b.clientWidth, h: b.clientHeight }); }
      fit(); root.addEventListener('resize', fit);
      return function () { root.removeEventListener('resize', fit); };
    }, []);
    var fitScale = Math.max(2, Math.min((view.w - 140) / W, (view.h - 140) / H));
    var scale = fitScale * zoom;
    var PAD = 70;

    function itemOf(id) { return doc.items.filter(function (it) { return it.id === id; })[0]; }
    function rectOf(id) { return doc.rects.filter(function (r) { return r.id === id; })[0]; }
    function snapshot() { return U.clone(doc); }
    function change(fn, noHistory) {
      var next = U.clone(doc);
      fn(next);
      if (!noHistory) setHist({ undo: hist.undo.concat([snapshot()]).slice(-80), redo: [] });
      setDoc(next);
    }
    function undo() { if (!hist.undo.length) return; var prev = hist.undo[hist.undo.length - 1]; setHist({ undo: hist.undo.slice(0, -1), redo: hist.redo.concat([snapshot()]) }); setDoc(prev); }
    function redo() { if (!hist.redo.length) return; var nx = hist.redo[hist.redo.length - 1]; setHist({ undo: hist.undo.concat([snapshot()]), redo: hist.redo.slice(0, -1) }); setDoc(nx); }

    function confirm() {
      var d = doc;
      session.commit(function () {
        spread.items = U.clone(d.items);
        if (spread.split) {
          // la pagina di ogni foto segue la posizione del suo centro
          spread.items.forEach(function (it) { var r = d.rects.filter(function (x) { return x.id === it.id; })[0]; if (r) it.side = r.x + r.w / 2 < W / 2 ? 'L' : 'R'; });
        }
        spread.free = { rects: d.rects.map(function (r) { return { id: r.id, x: r3(r.x), y: r3(r.y), w: r3(r.w), h: r3(r.h) }; }) };
        if (!spread.items.length) delete spread.free;
      });
      props.onClose(true);
    }
    function cancel() {
      if (dirty && !root.confirm('Uscire dalla modalità professionale senza salvare le modifiche?')) return;
      props.onClose(false);
    }

    // ---------- calamita: linee a cui agganciarsi ----------
    function targets(excl) {
      var st = spread.s || {}, m = st.mode === 'fill' ? (st.fmargin || 0) : (st.margin || 0);
      var xs = [{ v: 0 }, { v: W }, { v: W / 2, fold: true }], ys = [{ v: 0 }, { v: H }, { v: H / 2 }];
      if (m > 0) { xs.push({ v: m }, { v: W - m }, { v: W / 2 - m }, { v: W / 2 + m }); ys.push({ v: m }, { v: H - m }); }
      var sf = p.safety;
      if (sf && sf.enabled) { xs.push({ v: sf.left }, { v: W - sf.right }); ys.push({ v: sf.top }, { v: H - sf.bottom }); }
      doc.rects.forEach(function (r) {
        if (excl[r.id]) return;
        xs.push({ v: r.x }, { v: r.x + r.w }, { v: r.x + r.w / 2 });
        ys.push({ v: r.y }, { v: r.y + r.h }, { v: r.y + r.h / 2 });
      });
      return { xs: xs, ys: ys };
    }
    // spazi gia' presenti fra le altre foto (per proporre la stessa spaziatura)
    function gaps(excl) {
      var others = doc.rects.filter(function (r) { return !excl[r.id]; }), gx = [], gy = [];
      others.forEach(function (a) {
        others.forEach(function (b) {
          if (a === b) return;
          var oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y), ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          var dx = b.x - (a.x + a.w), dy = b.y - (a.y + a.h);
          if (oy > 0 && dx > 0.05 && dx < W / 3) gx.push({ g: dx, a: a, b: b });
          if (ox > 0 && dy > 0.05 && dy < H / 2) gy.push({ g: dy, a: a, b: b });
        });
      });
      return { gx: gx, gy: gy };
    }
    // aggancio di un insieme di bordi (in cm) alle linee: restituisce lo spostamento migliore e la linea
    function best(edges, lines, thr) {
      var b = null;
      edges.forEach(function (e) {
        lines.forEach(function (l) { var d = l.v - e; if (Math.abs(d) <= thr && (!b || Math.abs(d) < Math.abs(b.d))) b = { d: d, v: l.v, eq: l.eq }; });
      });
      return b;
    }

    // ---------- trascinamenti ----------
    function ptCm(e) {
      var el = box.current.querySelector('.pro-spread').getBoundingClientRect();
      return { x: (e.clientX - el.left) / scale, y: (e.clientY - el.top) / scale };
    }
    function startDrag(kind, e, extra) {
      e.preventDefault(); e.stopPropagation();
      var pt = ptCm(e);
      dragRef.current = Object.assign({ kind: kind, x0: pt.x, y0: pt.y, start: U.clone(doc), moved: false }, extra || {});
      root.addEventListener('pointermove', onMove);
      root.addEventListener('pointerup', onUp);
    }
    function onMove(e) {
      var d = dragRef.current; if (!d) return;
      var pt = ptCm(e), dx = pt.x - d.x0, dy = pt.y - d.y0;
      if (!d.moved && Math.abs(dx) * scale < 3 && Math.abs(dy) * scale < 3) return;
      d.moved = true;
      var thr = 7 / scale, snapOn = magnet && !e.altKey;
      var next = U.clone(d.start);
      var g = { v: [], h: [], eq: [], label: '' };
      if (d.kind === 'move') {
        var ids = {}; d.ids.forEach(function (id) { ids[id] = 1; });
        var mv = next.rects.filter(function (r) { return ids[r.id]; });
        var bb = bbox(mv);
        var nx = bb.x + dx, ny = bb.y + dy;
        if (snapOn) {
          var T = targets(ids), G = gaps(ids);
          var xl = T.xs.slice(), yl = T.ys.slice();
          // stessa spaziatura: accanto a ogni altra foto, alla distanza gia' usata fra altre foto
          next.rects.forEach(function (r) {
            if (ids[r.id]) return;
            var oy = Math.min(r.y + r.h, ny + bb.h) - Math.max(r.y, ny), ox = Math.min(r.x + r.w, nx + bb.w) - Math.max(r.x, nx);
            G.gx.forEach(function (q) { if (oy > 0) { xl.push({ v: r.x + r.w + q.g, eq: { q: q, r: r, side: 'R' } }); xl.push({ v: r.x - q.g - bb.w, eq: { q: q, r: r, side: 'L', off: true } }); } });
            G.gy.forEach(function (q) { if (ox > 0) { yl.push({ v: r.y + r.h + q.g, eq: { q: q, r: r, side: 'B' } }); yl.push({ v: r.y - q.g - bb.h, eq: { q: q, r: r, side: 'T', off: true } }); } });
          });
          var sx = best([nx, nx + bb.w / 2, nx + bb.w], xl.filter(function (l) { return !l.eq; }), thr);
          var sxe = best([nx], xl.filter(function (l) { return l.eq; }), thr);
          if (sxe && (!sx || Math.abs(sxe.d) < Math.abs(sx.d))) sx = sxe;
          var sy = best([ny, ny + bb.h / 2, ny + bb.h], yl.filter(function (l) { return !l.eq; }), thr);
          var sye = best([ny], yl.filter(function (l) { return l.eq; }), thr);
          if (sye && (!sy || Math.abs(sye.d) < Math.abs(sy.d))) sy = sye;
          if (sx) { nx += sx.d; if (sx.eq) eqMarks(g, sx.eq, 'x', nx, ny, bb); else g.v.push(sx.v); }
          if (sy) { ny += sy.d; if (sy.eq) eqMarks(g, sy.eq, 'y', nx, ny, bb); else g.h.push(sy.v); }
          // le altre linee che coincidono dopo l'aggancio
          [nx, nx + bb.w / 2, nx + bb.w].forEach(function (v) { T.xs.forEach(function (l) { if (Math.abs(l.v - v) < 0.005 && g.v.indexOf(l.v) < 0) g.v.push(l.v); }); });
          [ny, ny + bb.h / 2, ny + bb.h].forEach(function (v) { T.ys.forEach(function (l) { if (Math.abs(l.v - v) < 0.005 && g.h.indexOf(l.v) < 0) g.h.push(l.v); }); });
        }
        var ddx = nx - bb.x, ddy = ny - bb.y;
        mv.forEach(function (r) { r.x = r3(r.x + ddx); r.y = r3(r.y + ddy); });
        g.label = 'X ' + fmt(Math.round(nx * 10) / 10) + ' · Y ' + fmt(Math.round(ny * 10) / 10) + ' cm';
      } else if (d.kind === 'resize') {
        var r0 = d.start.rects.filter(function (r) { return r.id === d.id; })[0], r = next.rects.filter(function (x) { return x.id === d.id; })[0];
        var hd = d.handle, L = r0.x, Tt = r0.y, R = r0.x + r0.w, B = r0.y + r0.h;
        if (hd.indexOf('w') >= 0) L += dx; if (hd.indexOf('e') >= 0) R += dx;
        if (hd.indexOf('n') >= 0) Tt += dy; if (hd.indexOf('s') >= 0) B += dy;
        if (snapOn) {
          var ex = {}; ex[d.id] = 1; var T2 = targets(ex);
          if (hd.indexOf('w') >= 0) { var a = best([L], T2.xs, thr); if (a) { L += a.d; g.v.push(a.v); } }
          if (hd.indexOf('e') >= 0) { var b2 = best([R], T2.xs, thr); if (b2) { R += b2.d; g.v.push(b2.v); } }
          if (hd.indexOf('n') >= 0) { var c = best([Tt], T2.ys, thr); if (c) { Tt += c.d; g.h.push(c.v); } }
          if (hd.indexOf('s') >= 0) { var d2 = best([B], T2.ys, thr); if (d2) { B += d2.d; g.h.push(d2.v); } }
        }
        var MIN = 1;
        if (R - L < MIN) { if (hd.indexOf('w') >= 0) L = R - MIN; else R = L + MIN; }
        if (B - Tt < MIN) { if (hd.indexOf('n') >= 0) Tt = B - MIN; else B = Tt + MIN; }
        // angolo con Maiusc: stesse proporzioni
        if (hd.length === 2 && e.shiftKey) {
          var ar0 = r0.w / r0.h, nw = R - L, nh = B - Tt;
          if (nw / nh > ar0) nw = nh * ar0; else nh = nw / ar0;
          if (hd.indexOf('w') >= 0) L = R - nw; else R = L + nw;
          if (hd.indexOf('n') >= 0) Tt = B - nh; else B = Tt + nh;
        }
        r.x = r3(L); r.y = r3(Tt); r.w = r3(R - L); r.h = r3(B - Tt);
        g.label = fmt(Math.round(r.w * 10) / 10) + ' × ' + fmt(Math.round(r.h * 10) / 10) + ' cm';
        g.at = { x: r.x + r.w / 2, y: r.y };
      } else if (d.kind === 'pan') {
        // strumento "mano": sposta la foto dentro la cornice
        var it = next.items.filter(function (x) { return x.id === d.id; })[0], ph = session.byId[it.pid], rr = next.rects.filter(function (x) { return x.id === d.id; })[0];
        var c0 = Object.assign({ z: 1, cx: 0.5, cy: 0.5, r: 0 }, d.startCrop);
        var tt = Exporter.cropTransform(ph.w, ph.h, rr.w, rr.h, c0);
        var fx = it.fh ? -1 : 1, fy = it.fv ? -1 : 1;
        var cx = (tt.cX - fx * dx / tt.s) / ph.w, cy = (tt.cY - fy * dy / tt.s) / ph.h;
        it.crop = Object.assign({}, c0, { cx: Math.max(0, Math.min(1, cx)), cy: Math.max(0, Math.min(1, cy)) });
        var t2 = Exporter.cropTransform(ph.w, ph.h, rr.w, rr.h, it.crop);   // il centro reale (limitato ai bordi della foto)
        it.crop.cx = t2.cX / ph.w; it.crop.cy = t2.cY / ph.h;
      } else if (d.kind === 'marquee') {
        var mx = Math.min(d.x0, pt.x), my = Math.min(d.y0, pt.y), mw = Math.abs(dx), mh = Math.abs(dy);
        setMarquee({ x: mx, y: my, w: mw, h: mh });
        var hit = d.start.rects.filter(function (r) { return r.x < mx + mw && r.x + r.w > mx && r.y < my + mh && r.y + r.h > my; }).map(function (r) { return r.id; });
        setSel(d.add ? d.add.concat(hit.filter(function (id) { return d.add.indexOf(id) < 0; })) : hit);
        return;
      }
      setGuides(g);
      setDoc(next);
    }
    function eqMarks(g, eq, axis, nx, ny, bb) {
      var q = eq.q;
      if (axis === 'x') {
        g.eq.push({ x: q.a.x + q.a.w, y: Math.max(q.a.y, q.b.y) + Math.min(q.a.h, q.b.h) / 2, w: q.g, h: 0 });
        var gx0 = eq.side === 'R' ? eq.r.x + eq.r.w : nx + bb.w;
        g.eq.push({ x: gx0, y: ny + bb.h / 2, w: q.g, h: 0 });
      } else {
        g.eq.push({ x: Math.max(q.a.x, q.b.x) + Math.min(q.a.w, q.b.w) / 2, y: q.a.y + q.a.h, w: 0, h: q.g });
        var gy0 = eq.side === 'B' ? eq.r.y + eq.r.h : ny + bb.h;
        g.eq.push({ x: nx + bb.w / 2, y: gy0, w: 0, h: q.g });
      }
    }
    function onUp() {
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      var d = dragRef.current; dragRef.current = null;
      setGuides(null); setMarquee(null);
      if (!d) return;
      if (d.moved && d.kind !== 'marquee') setHist(function (h) { return { undo: h.undo.concat([d.start]).slice(-80), redo: [] }; });
      if (!d.moved && d.kind === 'marquee' && !d.add) setSel([]);
    }
    function bbox(rs) {
      var x = Infinity, y = Infinity, X = -Infinity, Y = -Infinity;
      rs.forEach(function (r) { x = Math.min(x, r.x); y = Math.min(y, r.y); X = Math.max(X, r.x + r.w); Y = Math.max(Y, r.y + r.h); });
      return { x: x, y: y, w: X - x, h: Y - y };
    }

    function photoDown(id, e) {
      if (e.button !== 0) return;
      setOpenMenu(null);
      if (tool === 'hand') {
        var it = itemOf(id);
        setSel([id]);
        startDrag('pan', e, { id: id, startCrop: it.crop || {} });
        return;
      }
      var ns = sel;
      if (e.shiftKey || e.metaKey) { ns = sel.indexOf(id) >= 0 ? sel.filter(function (x) { return x !== id; }) : sel.concat([id]); setSel(ns); if (sel.indexOf(id) >= 0) return; }
      else if (sel.indexOf(id) < 0) { ns = [id]; setSel(ns); }
      startDrag('move', e, { ids: ns });
    }
    function bgDown(e) {
      if (e.button !== 0) return;
      setOpenMenu(null);
      startDrag('marquee', e, { add: e.shiftKey ? sel.slice() : null });
    }
    function wheel(e) {
      if (e.ctrlKey || e.metaKey) {   // pizzico sul trackpad / Cmd+rotella: zoom
        e.preventDefault();
        setZoom(function (z) { return Math.max(0.25, Math.min(6, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))); });
        return;
      }
      if (tool === 'hand' && sel.length === 1) {
        // con la mano la rotella ingrandisce la foto dentro la cornice
        var id = sel[0], it = itemOf(id); if (!it) return;
        e.preventDefault();
        change(function (dd) {
          var x = dd.items.filter(function (q) { return q.id === id; })[0];
          x.crop = Object.assign({ z: 1, cx: 0.5, cy: 0.5, r: 0 }, x.crop);
          x.crop.z = Math.max(1, Math.min(5, x.crop.z * (e.deltaY < 0 ? 1.05 : 1 / 1.05)));
        }, true);
      }
    }

    // ---------- comandi ----------
    function setRect(k, v) {
      if (sel.length !== 1 || !(v >= 0)) return;
      change(function (dd) { var r = dd.rects.filter(function (x) { return x.id === sel[0]; })[0]; if (k === 'w' || k === 'h') v = Math.max(1, v); r[k] = r3(v); });
    }
    function applyRatio(ar) {
      if (!sel.length) return;
      change(function (dd) {
        sel.forEach(function (id) {
          var r = dd.rects.filter(function (x) { return x.id === id; })[0], it = dd.items.filter(function (x) { return x.id === id; })[0];
          var a = ar === -1 ? (arOf(it.pid) || 1.5) : ar;
          if (!a) return;
          if (it.crop) { delete it.crop.a; }
          var cx = r.x + r.w / 2, cy = r.y + r.h / 2, area = r.w * r.h;
          var nw = Math.sqrt(area * a), nh = nw / a;   // stessa superficie, nuove proporzioni
          r.w = r3(nw); r.h = r3(nh); r.x = r3(cx - nw / 2); r.y = r3(cy - nh / 2);
        });
      });
      setOpenMenu(null);
    }
    function align(how) {
      if (!sel.length) return;
      change(function (dd) {
        var rs = dd.rects.filter(function (r) { return sel.indexOf(r.id) >= 0; });
        // una sola foto: si allinea nella sua pagina; piu' foto: fra di loro
        var bb = sel.length > 1 ? bbox(rs) : (function () { var r = rs[0], half = W / 2; return { x: r.x + r.w / 2 >= half ? half : 0, y: 0, w: half, h: H }; })();
        rs.forEach(function (r) {
          if (how === 'l') r.x = bb.x; if (how === 'r') r.x = r3(bb.x + bb.w - r.w); if (how === 'c') r.x = r3(bb.x + (bb.w - r.w) / 2);
          if (how === 't') r.y = bb.y; if (how === 'b') r.y = r3(bb.y + bb.h - r.h); if (how === 'm') r.y = r3(bb.y + (bb.h - r.h) / 2);
        });
        if (how === 'dh' || how === 'dv') {
          var hz = how === 'dh', o = rs.slice().sort(function (a, b) { return hz ? a.x - b.x : a.y - b.y; });
          if (o.length < 3) return;
          var tot = o.reduce(function (s0, r) { return s0 + (hz ? r.w : r.h); }, 0), B = bbox(o);
          var gap = ((hz ? B.w : B.h) - tot) / (o.length - 1), pos = hz ? B.x : B.y;
          o.forEach(function (r) { if (hz) { r.x = r3(pos); pos += r.w + gap; } else { r.y = r3(pos); pos += r.h + gap; } });
        }
        if (how === 'same') {
          var r0 = rs[0]; rs.forEach(function (r) { var cx = r.x + r.w / 2, cy = r.y + r.h / 2; r.w = r0.w; r.h = r0.h; r.x = r3(cx - r.w / 2); r.y = r3(cy - r.h / 2); });
        }
      });
      setOpenMenu(null);
    }
    function layer(dir) {
      if (!sel.length) return;
      change(function (dd) {
        var inSel = function (r) { return sel.indexOf(r.id) >= 0; };
        var a = dd.rects.filter(inSel), b = dd.rects.filter(function (r) { return !inSel(r); });
        if (dir === 'top') dd.rects = b.concat(a);
        else if (dir === 'bottom') dd.rects = a.concat(b);
        else {
          var list = dd.rects.slice();
          var idxs = list.map(function (r, i) { return inSel(r) ? i : -1; }).filter(function (i) { return i >= 0; });
          if (dir === 'up') idxs.reverse();
          idxs.forEach(function (i) { var j = dir === 'up' ? i + 1 : i - 1; if (j < 0 || j >= list.length || inSel(list[j])) return; var t = list[i]; list[i] = list[j]; list[j] = t; });
          dd.rects = list;
        }
      });
    }
    function removeSel() {
      if (!sel.length) return;
      change(function (dd) {
        dd.items = dd.items.filter(function (it) { return sel.indexOf(it.id) < 0; });
        dd.rects = dd.rects.filter(function (r) { return sel.indexOf(r.id) < 0; });
      });
      setSel([]);
    }
    function nudge(dx, dy) {
      if (!sel.length) return;
      change(function (dd) { dd.rects.forEach(function (r) { if (sel.indexOf(r.id) >= 0) { r.x = r3(r.x + dx); r.y = r3(r.y + dy); } }); });
    }
    function resetCrop() {
      if (!sel.length) return;
      change(function (dd) { dd.items.forEach(function (it) { if (sel.indexOf(it.id) >= 0 && it.crop) { it.crop.z = 1; it.crop.cx = 0.5; it.crop.cy = 0.5; } }); });
    }

    // tasti
    useEffect(function () {
      function onKey(e) {
        var tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') { if (e.key === 'Escape') e.target.blur(); e.stopPropagation(); return; }
        var mod = e.metaKey || e.ctrlKey, k = e.key, step = e.shiftKey ? 1 : 0.1;
        var used = true;
        if (k === 'Escape') { if (openMenu) setOpenMenu(null); else if (sel.length) setSel([]); else cancel(); }
        else if (k === 'Enter') confirm();
        else if (mod && (k === 'z' || k === 'Z')) { if (e.shiftKey) redo(); else undo(); }
        else if (mod && (k === 'a' || k === 'A')) setSel(doc.rects.map(function (r) { return r.id; }));
        else if (k === 'Backspace' || k === 'Delete') removeSel();
        else if (k === 'ArrowLeft') nudge(-step, 0);
        else if (k === 'ArrowRight') nudge(step, 0);
        else if (k === 'ArrowUp') nudge(0, -step);
        else if (k === 'ArrowDown') nudge(0, step);
        else if (!mod && (k === 'v' || k === 'V')) setTool('select');
        else if (!mod && (k === 'h' || k === 'H')) setTool('hand');
        else if (!mod && (k === 'r' || k === 'R')) setRulers(!rulers);
        else if (!mod && (k === 'm' || k === 'M')) setMagnet(!magnet);
        else if (mod && k === ']') layer(e.shiftKey ? 'top' : 'up');
        else if (mod && k === '[') layer(e.shiftKey ? 'bottom' : 'down');
        else if (mod && (k === '=' || k === '+')) setZoom(Math.min(6, zoom * 1.25));
        else if (mod && k === '-') setZoom(Math.max(0.25, zoom / 1.25));
        else if (mod && k === '0') setZoom(1);
        else used = false;
        if (used) e.preventDefault();
        e.stopPropagation();
      }
      root.addEventListener('keydown', onKey, true);
      return function () { root.removeEventListener('keydown', onKey, true); };
    });

    // ---------- disegno ----------
    var SW = W * scale, SH = H * scale;
    var cw = Math.max(view.w, SW + PAD * 2), ch = Math.max(view.h - 0, SH + PAD * 2);
    var ox = (cw - SW) / 2, oy = (ch - SH) / 2;
    var one = sel.length === 1 ? rectOf(sel[0]) : null;
    var st0 = spread.s || {};
    function styleOfIt(it) { return spread[STYLE_FIELD[regionOf(spread, it)]] || spread.s || {}; }

    function ruler(axis) {
      var len = axis === 'x' ? W : H, px = scale, step = px >= 30 ? 1 : px >= 12 ? 2 : px >= 6 ? 5 : 10;
      var from = -Math.ceil((axis === 'x' ? ox : oy) / px), to = Math.ceil(((axis === 'x' ? cw - ox : ch - oy)) / px);
      var ticks = [];
      for (var v = from; v <= to; v++) {
        var major = v % step === 0, pos = v * px;
        ticks.push(axis === 'x'
          ? html`<i key=${v} class=${major ? 'M' : ''} style=${{ left: pos + 'px' }}>${major ? html`<b>${v}</b>` : null}</i>`
          : html`<i key=${v} class=${major ? 'M' : ''} style=${{ top: pos + 'px' }}>${major ? html`<b>${v}</b>` : null}</i>`);
      }
      return html`<div class=${'pro-ruler ' + axis} style=${axis === 'x' ? { left: ox + 'px', width: (cw - ox) + 'px' } : { top: oy + 'px', height: (ch - oy) + 'px' }}>${ticks}</div>`;
    }

    var tb = function (on, title, onClick, label, extra) {
      return html`<button class=${cls('pb', on && 'on')} title=${title} onClick=${onClick} disabled=${extra === 'dis'}>${label}</button>`;
    };

    return html`<div class="probox">
      <div class="pro-top">
        <strong>Modalità professionale</strong>
        <span class="muted small">Tavola ${props.index + 1} · ${U.sizeLabel(p)} · ${doc.rects.length} foto</span>
        <span class="grow"></span>
        ${one ? html`<div class="pro-pos" onPointerDown=${function (e) { e.stopPropagation(); }}>
          ${[['x', 'X'], ['y', 'Y'], ['w', 'L'], ['h', 'A']].map(function (f) {
            return html`<label key=${f[0]}>${f[1]}<input type="text" inputmode="decimal" aria-label=${'Posizione ' + f[1]} value=${fmt(Math.round(one[f[0]] * 100) / 100)}
              onChange=${function (e) { setRect(f[0], num(e.target.value)); }} /><em>cm</em></label>`;
          })}
        </div>` : html`<span class="muted small">${sel.length > 1 ? sel.length + ' foto selezionate' : 'Clic su una foto per selezionarla · trascina sullo sfondo per selezionarne più di una'}</span>`}
      </div>
      <div class="pro-canvas" ref=${box} onWheel=${wheel}>
        <div class="pro-area" style=${{ width: cw + 'px', height: ch + 'px' }} onPointerDown=${bgDown}>
          ${rulers ? ruler('x') : null}${rulers ? ruler('y') : null}
          <div class="pro-spread" style=${{ left: ox + 'px', top: oy + 'px', width: SW + 'px', height: SH + 'px' }}>
            ${doc.rects.map(function (r) {
              var it = itemOf(r.id); if (!it) return null;
              var ph = session.byId[it.pid], s = styleOfIt(it), b = s.border > 0 ? Math.max(1, s.border * scale) : 0;
              var w = r.w * scale, h = r.h * scale;
              return html`<div key=${r.id} class=${cls('pro-ph', sel.indexOf(r.id) >= 0 && 'sel', tool === 'hand' && 'hand')} data-id=${r.id}
                style=${{ left: r.x * scale + 'px', top: r.y * scale + 'px', width: w + 'px', height: h + 'px' }}
                onPointerDown=${function (e) { photoDown(r.id, e); }}
                onDblClick=${function (e) { e.stopPropagation(); setSel([r.id]); setTool(tool === 'hand' ? 'select' : 'hand'); }}>
                ${photoImg(session, ph, it, w, h, true)}
                ${b ? html`<div class="border" style=${{ borderWidth: b + 'px', borderColor: s.borderColor }}></div>` : null}
              </div>`;
            })}
            <div class="fold" style=${{ left: SW / 2 + 'px' }}></div>
            ${p.safety && p.safety.enabled ? html`<div class="guide" style=${{ left: p.safety.left * scale + 'px', top: p.safety.top * scale + 'px', width: (W - p.safety.left - p.safety.right) * scale + 'px', height: (H - p.safety.top - p.safety.bottom) * scale + 'px' }}></div>` : null}
            ${(spread.texts || []).map(function (t) { return html`<${TextBox} key=${t.id} t=${t} scale=${scale} />`; })}
            ${sel.map(function (id) {
              var r = rectOf(id); if (!r) return null;
              var st = { left: r.x * scale + 'px', top: r.y * scale + 'px', width: r.w * scale + 'px', height: r.h * scale + 'px' };
              return html`<div key=${'s' + id} class="pro-selbox" style=${st}>
                ${sel.length === 1 && tool === 'select' ? ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(function (hd) {
                  return html`<i key=${hd} class=${'ph-h ' + hd} onPointerDown=${function (e) { startDrag('resize', e, { id: id, handle: hd }); }}></i>`;
                }) : null}
              </div>`;
            })}
            ${guides ? guides.v.map(function (x, i) { return html`<div key=${'gv' + i} class="pro-guide v" style=${{ left: x * scale + 'px' }}></div>`; }) : null}
            ${guides ? guides.h.map(function (y, i) { return html`<div key=${'gh' + i} class="pro-guide h" style=${{ top: y * scale + 'px' }}></div>`; }) : null}
            ${guides ? guides.eq.map(function (q, i) { return html`<div key=${'ge' + i} class=${'pro-eq ' + (q.h ? 'v' : 'h')} style=${{ left: q.x * scale + 'px', top: q.y * scale + 'px', width: q.w * scale + 'px', height: q.h * scale + 'px' }}></div>`; }) : null}
            ${guides && guides.label ? html`<div class="pro-label" style=${guides.at ? { left: guides.at.x * scale + 'px', top: guides.at.y * scale - 28 + 'px' } : { left: '50%', top: '-34px' }}>${guides.label}</div>` : null}
            ${marquee ? html`<div class="pro-marquee" style=${{ left: marquee.x * scale + 'px', top: marquee.y * scale + 'px', width: marquee.w * scale + 'px', height: marquee.h * scale + 'px' }}></div>` : null}
          </div>
        </div>
      </div>
      <div class="pro-bar" onPointerDown=${function (e) { e.stopPropagation(); }}>
        <div class="pgroup">
          ${tb(tool === 'select', 'Seleziona e sposta le cornici (V)', function () { setTool('select'); }, html`<span class="ic">➚</span>Seleziona`)}
          ${tb(tool === 'hand', 'Sposta la foto dentro la cornice; rotella = ingrandisci (H) · anche doppio clic sulla foto', function () { setTool('hand'); }, html`<span class="ic">✋</span>Mano`)}
        </div>
        <div class="pgroup">
          ${tb(magnet, 'Calamita: aggancia a bordi, centri, piega, margini e stessa spaziatura (M) · tieni premuto Alt per disattivarla mentre trascini', function () { setMagnet(!magnet); }, html`<span class="ic">⧉</span>Calamita`)}
          ${tb(rulers, 'Righelli in cm (R)', function () { setRulers(!rulers); }, html`<span class="ic">📏</span>Righelli`)}
        </div>
        <div class="pgroup rel">
          ${tb(openMenu === 'ratio', 'Proporzioni della cornice', function () { setOpenMenu(openMenu === 'ratio' ? null : 'ratio'); }, 'Proporzioni ▾', sel.length ? '' : 'dis')}
          ${openMenu === 'ratio' ? html`<div class="pmenu">${PRO_RATIOS.map(function (r) { return r[1] === 0 ? null : html`<button key=${r[0]} onClick=${function () { applyRatio(r[1]); }}>${r[0] === 'Foto' ? 'Come la foto (intera)' : r[0]}</button>`; })}</div>` : null}
          ${tb(openMenu === 'align', 'Allinea e distribuisci', function () { setOpenMenu(openMenu === 'align' ? null : 'align'); }, 'Allinea ▾', sel.length ? '' : 'dis')}
          ${openMenu === 'align' ? html`<div class="pmenu">
            <span class="muted small">${sel.length > 1 ? 'Fra le foto selezionate' : 'Nella sua pagina'}</span>
            <button onClick=${function () { align('l'); }}>⇤ A sinistra</button><button onClick=${function () { align('c'); }}>⇹ Al centro (orizz.)</button><button onClick=${function () { align('r'); }}>⇥ A destra</button>
            <button onClick=${function () { align('t'); }}>⤒ In alto</button><button onClick=${function () { align('m'); }}>⇳ Al centro (vert.)</button><button onClick=${function () { align('b'); }}>⤓ In basso</button>
            ${sel.length > 2 ? html`<button onClick=${function () { align('dh'); }}>↔ Distribuisci in orizzontale</button><button onClick=${function () { align('dv'); }}>↕ Distribuisci in verticale</button>` : null}
            ${sel.length > 1 ? html`<button onClick=${function () { align('same'); }}>▣ Stessa misura della prima</button>` : null}
          </div>` : null}
          ${tb(false, 'Porta avanti (⌘]) · Maiusc: in primo piano', function (e) { layer(e.shiftKey ? 'top' : 'up'); }, '▲ Avanti', sel.length ? '' : 'dis')}
          ${tb(false, 'Porta indietro (⌘[) · Maiusc: in fondo', function (e) { layer(e.shiftKey ? 'bottom' : 'down'); }, '▼ Indietro', sel.length ? '' : 'dis')}
          ${tb(false, 'Rimetti la foto centrata e senza zoom nella cornice', resetCrop, 'Centra foto', sel.length ? '' : 'dis')}
          ${tb(false, 'Togli la foto dalla tavola (Canc)', removeSel, '✕ Togli', sel.length ? '' : 'dis')}
        </div>
        <div class="pgroup">
          ${tb(false, 'Annulla (⌘Z)', undo, '↶', hist.undo.length ? '' : 'dis')}
          ${tb(false, 'Ripeti (⇧⌘Z)', redo, '↷', hist.redo.length ? '' : 'dis')}
        </div>
        <div class="pgroup">
          ${tb(false, 'Riduci (⌘−)', function () { setZoom(Math.max(0.25, zoom / 1.25)); }, '−')}
          <button class="pb zoomv" title="Adatta allo schermo (⌘0)" onClick=${function () { setZoom(1); }}>${Math.round(zoom * 100)}%</button>
          ${tb(false, 'Ingrandisci (⌘+)', function () { setZoom(Math.min(6, zoom * 1.25)); }, '+')}
        </div>
        <span class="grow"></span>
        <button class="btn" onClick=${cancel} title="Esci senza salvare (Esc)">✕ Annulla</button>
        <button class="btn primary" onClick=${confirm} title="Salva la tavola così (Invio)">✓ Conferma</button>
      </div>
    </div>`;
  }

  function StripItem(props) { Component.call(this, props); }
  StripItem.prototype = Object.create(Component.prototype);
  StripItem.prototype.constructor = StripItem;
  StripItem.prototype.shouldComponentUpdate = function (np) { return np.sig !== this.props.sig; };
  StripItem.prototype.render = function (props) {
    return html`<button class=${cls('strip-item', props.on && 'on', props.mark)} onClick=${props.onClick} onPointerDown=${props.onPointerDown}
      title=${'Tavola ' + (props.index + 1) + ' · trascina per spostarla'}>
      <${SpreadView} session=${props.session} spread=${props.spread} scale=${34 / props.session.project.size.h} className="static" />
      <span>${props.index + 1}</span>
    </button>`;
  };

  function Slider(props) {
    var v = props.value || 0;
    return html`<div class="tool slider">
      <div class="row between"><span>${props.label}</span>
        <input class="val" type="text" inputmode="decimal" aria-label=${props.label + ' in cm'} value=${fmt(v)}
          onChange=${function (e) { props.onCommit(Math.min(props.max * 3, Math.max(0, num(e.target.value)))); }} /></div>
      <input type="range" min="0" max=${props.max} step=${props.step} value=${v} aria-label=${props.label}
        onPointerDown=${props.onStart} onKeyDown=${props.onStart}
        onInput=${function (e) { props.onLive(+e.target.value); }} onChange=${props.onEnd} />
    </div>`;
  }

  // ======================================================================
  // Editor
  // ======================================================================
  function Editor(props) {
    var session = useSession(props.session), p = session.project;
    var cur = useState(0), ci = Math.min(cur[0], p.spreads.length - 1), setCi = cur[1];
    var sel = useState([]), selIds = sel[0], setSelIds = sel[1];
    function setSelectedId(id) { setSelIds(id ? [id] : []); }
    var clip = useRef(null), marqueeMoved = useRef(false);
    var mq = useState(null), marquee = mq[0], setMarquee = mq[1];
    var cv = useState(0), setClipV = cv[1];
    var side = useState('L'), activeSide = side[0], setActiveSide = side[1];
    var cr = useState(null), cropId = cr[0], setCropId = cr[1];
    var pv = useState(null), preview = pv[0], setPreview = pv[1];
    var hv = useState(null), hover = hv[0], setHover = hv[1];             // destinazione evidenziata mentre si trascina
    var lv = useState(false), live = lv[0], setLive = lv[1];
    var crs = useState(null), cropRect = crs[0], setCropRect = crs[1];
    var gs = useState({}), gridSel = gs[0], setGridSel = gs[1];
    var fl = useState({ use: 'all', orient: 'all', chapter: 'all', sort: 'name' }), filt = fl[0], setFilt = fl[1];
    var dl = useState(null), dialog = dl[0], setDialog = dl[1];
    var ms = useState(''), msg = ms[0], setMsg = ms[1];
    var stageRef = useRef(null), spreadRef = useRef(null), api = useRef({}), lastClick = useRef(null), sliding = useRef(false);
    var sz = useState({ w: 1000, h: 400 }), stage = sz[0], setStage = sz[1];
    var ph0 = useState(function () { var v = 0; try { v = parseInt(localStorage.getItem('impaginatore.panel'), 10); } catch (e) { } var maxH = Math.round(root.innerHeight * 0.45);   // salvato su uno schermo grande: su uno piccolo non deve schiacciare la tavola
      return v > 0 ? Math.min(v, Math.max(150, maxH)) : Math.round(Math.min(320, Math.max(150, root.innerHeight * 0.32))); });
    var panelH = ph0[0], setPanelH = ph0[1];
    var panelHRef = useRef(panelH); panelHRef.current = panelH;
    var dk = useState(function () { var v = ''; try { v = localStorage.getItem('impaginatore.dock'); } catch (e) { } return v === 'right' ? 'right' : 'bottom'; });
    var dock = dk[0], setDockState = dk[1];
    function setDock(v) { setDockState(v); try { localStorage.setItem('impaginatore.dock', v); } catch (e) { } }
    var pw0 = useState(function () { var v = 0; try { v = parseInt(localStorage.getItem('impaginatore.panelW'), 10); } catch (e) { } return v > 0 ? v : Math.round(Math.min(720, Math.max(320, root.innerWidth * 0.3))); });
    var panelW = pw0[0], setPanelW = pw0[1];
    var panelWRef = useRef(panelW); panelWRef.current = panelW;
    var sd = useState(null), stripDrag = sd[0], setStripDrag = sd[1];
    var ad = useState(null), askDir = ad[0], setAskDir = ad[1];
    var lk = useState(null), look = lk[0], setLook = lk[1];      // anteprima grande (id foto)
    var aj = useState(null), adjIds = aj[0], setAdjIds = aj[1];   // foto in regolazione
    var ef = useState(null), eraseFor = ef[0], setEraseFor = ef[1]; // foto in rimozione oggetti (id foto)
    var tsel = useState(null), textSel = tsel[0], setTextSel = tsel[1];     // testo selezionato
    var ted = useState(null), textEdit = ted[0], setTextEdit = ted[1];      // testo in scrittura
    var tad = useState(false), addText = tad[0], setAddText = tad[1];       // modalita' "aggiungi testo"
    var fpk = useState(false), fontPick = fpk[0], setFontPick = fpk[1];
    var lastTextStyle = useRef(null), textNew = useRef(false);
    var dt = useState(false), detached = dt[0], setDetached = dt[1];        // libreria in finestra separata
    var libWin = useRef(null);
    var ra = useState(null), removeAsk = ra[0], setRemoveAsk = ra[1];
    var lastArea = useRef('grid');                                 // ultimo clic: libreria o tavola
    var flashT = useRef(null);
    var stripRef = useRef(null), stripMoved = useRef(false);
    var tz = useState(function () { var v = 0; try { v = parseInt(localStorage.getItem('impaginatore.tile'), 10); } catch (e) { } return v >= 70 && v <= 360 ? v : 96; });
    var tileSize = tz[0], setTileSizeState = tz[1];
    function setTileSize(v) { setTileSizeState(v); try { localStorage.setItem('impaginatore.tile', String(v)); } catch (e) { } }

    var spread = p.spreads[ci];
    var size = p.size;
    var arOf = function (pid) { return session.arOf(pid); };

    useEffect(function () { session.loadThumbs(); }, [session]);
    useEffect(function () { root.__capSession = session; return function () { if (root.__capSession === session) root.__capSession = null; }; }, [session]);   // per i test e la diagnosi dalla console
    useEffect(function () {
      function warn(e) { if (session.saveState !== 'saved') { session.save(); e.preventDefault(); e.returnValue = ''; } }
      root.addEventListener('beforeunload', warn);
      return function () { root.removeEventListener('beforeunload', warn); };
    }, [session]);
    useEffect(function () {
      var el = stageRef.current; if (!el) return;
      var ro = new ResizeObserver(function () { setStage({ w: el.clientWidth, h: el.clientHeight }); });
      ro.observe(el); return function () { ro.disconnect(); };
    }, []);

    function startResize(e) {
      e.preventDefault();
      if (dock === 'right') {
        var x0 = e.clientX, w0 = panelW;
        var mvw = function (ev) { setPanelW(Math.round(Math.min(root.innerWidth - 520, Math.max(260, w0 + (x0 - ev.clientX))))); };
        var upw = function () { root.removeEventListener('pointermove', mvw); root.removeEventListener('pointerup', upw); try { localStorage.setItem('impaginatore.panelW', String(panelWRef.current)); } catch (er) { } };
        root.addEventListener('pointermove', mvw); root.addEventListener('pointerup', upw);
        return;
      }
      var y0 = e.clientY, h0 = panelH;
      function mv(ev) { setPanelH(Math.round(Math.min(root.innerHeight - 260, Math.max(110, h0 + (y0 - ev.clientY))))); }
      function up() { root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', up); try { localStorage.setItem('impaginatore.panel', String(panelHRef.current)); } catch (er) { } }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', up);
    }

    // ---------- riordino delle tavole trascinandole nella striscia ----------
    function stripDown(i, e) {
      if (e.button !== 0) return;
      var strip = stripRef.current; if (!strip) return;
      var x0 = e.clientX, y0 = e.clientY, started = false, slot = i, lastX = x0, timer = null;
      stripMoved.current = false;
      function slotAt(x) {
        var els = strip.querySelectorAll('.strip-item');
        for (var k = 0; k < els.length; k++) { var r = els[k].getBoundingClientRect(); if (x < r.left + r.width / 2) return k; }
        return els.length;
      }
      function update() { slot = slotAt(lastX); setStripDrag({ from: i, slot: slot }); }
      function mv(ev) {
        lastX = ev.clientX;
        if (!started) {
          if (Math.abs(ev.clientX - x0) < 6 && Math.abs(ev.clientY - y0) < 6) return;
          started = true; stripMoved.current = true;
          // scorrimento automatico vicino ai bordi della striscia
          timer = setInterval(function () {
            var r = strip.getBoundingClientRect(), d = 0;
            if (lastX < r.left + 50) d = -14; else if (lastX > r.right - 50) d = 14;
            if (d) { strip.scrollLeft += d; update(); }
          }, 30);
        }
        update();
      }
      function up() {
        root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', up);
        if (timer) clearInterval(timer);
        if (!started) return;
        setStripDrag(null);
        var dest = slot > i ? slot - 1 : slot;
        if (dest === i) return;
        session.commit(function (pp) { var s = pp.spreads.splice(i, 1)[0]; pp.spreads.splice(dest, 0, s); });
        setCi(dest); setSelectedId(null); setCropId(null);
        flash('Tavola ' + (i + 1) + ' spostata in posizione ' + (dest + 1));
      }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', up);
    }

    var scale = Math.max(1, Math.min((stage.w - 40) / size.w, (stage.h - 40) / size.h));
    var lay = Layout.layoutSpread(spread, size, arOf);

    var regionKey = spread.split ? activeSide : 'S';
    var region = lay.regions.filter(function (r) { return r.key === regionKey; })[0] || { count: 1, index: 0, custom: false };
    var styleKey = STYLE_FIELD[regionKey], style = spread[styleKey];
    // in pagina intera il margine esterno e' separato da quello in modalita' formato
    var marginKey = style.mode === 'fill' ? 'fmargin' : 'margin';
    var comboKey = COMBO_FIELD[regionKey], treeKey = TREE_FIELD[regionKey];
    var selList = spread.items.filter(function (x) { return selIds.indexOf(x.id) >= 0; });
    var selItem = selList.length === 1 ? selList[0] : null;
    var selectedId = selItem ? selItem.id : null;

    function flash(t) { setMsg(t); clearTimeout(flashT.current); flashT.current = setTimeout(function () { setMsg(''); }, 2400); }

    // ---------- stile (cursori) ----------
    function styleStart() { if (!sliding.current) { session.pushUndo(); sliding.current = true; setLive(true); } }
    var LAYOUT_KEYS = { gap: 1, margin: 1, fmargin: 1, mode: 1, align: 1 };   // cambiano la disposizione (i bordi no)
    function styleLive(k, v) { if (LAYOUT_KEYS[k]) clearFree(spread); spread[styleKey][k] = v; session.notifySoon(); }
    function styleEnd() { sliding.current = false; setLive(false); session.changed(); }
    function setStyle(k, v) { session.commit(function () { if (LAYOUT_KEYS[k]) clearFree(spread); spread[styleKey][k] = v; }); }
    function applyAll() {
      session.commit(function (pp) {
        var src = U.clone(style);
        pp.spreads.forEach(function (sp) { ['s', 'sL', 'sR'].forEach(function (k) { sp[k] = U.clone(src); }); });
        pp.style = U.clone(src);
      });
      flash('Stile applicato a tutte le tavole');
    }

    // ---------- comandi ----------
    function combo(delta) {
      session.commit(function () {
        clearFree(spread);
        // le tavole impaginate con versioni precedenti passano al nuovo elenco di combinazioni (stesso aspetto di partenza)
        upgradeEng(spread, size, arOf);
        var reg = Layout.layoutSpread(spread, size, arOf).regions.filter(function (r) { return r.key === regionKey; })[0] || region;
        var base = reg.custom ? reg.index - (delta > 0 ? 1 : 0) : reg.index;
        spread[treeKey] = null;
        spread[comboKey] = ((base + delta) % reg.count + reg.count) % reg.count;
      });
    }
    function toggleMode() { setStyle('mode', style.mode === 'fill' ? 'fit' : 'fill'); }
    // Inverte le due pagine: il contenuto della sinistra va a destra e viceversa,
    // mantenendo la disposizione interna di ciascuna pagina.
    function mirrorTree(t) {
      if (!t || t.t === 'leaf') return t;
      var o = Object.assign({}, t, { c: t.c.map(mirrorTree) });
      if (t.t !== 'v') { o.c.reverse(); if (t.w) o.w = t.w.slice().reverse(); }
      return o;
    }
    function swapPages() {
      if (!spread.items.length && !(spread.texts || []).length) { flash('La tavola è vuota'); return; }
      if (spread.items.length) session.commit(function () {
        if (spread.free) {
          // tavola professionale: ogni foto passa sull'altra pagina nella stessa posizione
          var half0 = size.w / 2;
          spread.free.rects.forEach(function (r) { r.x = Math.round((r.x + r.w / 2 < half0 ? r.x + half0 : r.x - half0) * 1000) / 1000; });
          if (spread.split) spread.items.forEach(function (it) { it.side = it.side === 'R' ? 'L' : 'R'; });
          return;
        }
        if (spread.split) {
          [['sL', 'sR'], ['treeL', 'treeR'], ['comboL', 'comboR']].forEach(function (f) { var x = spread[f[0]]; spread[f[0]] = spread[f[1]]; spread[f[1]] = x; });
          spread.items.forEach(function (it) { it.side = it.side === 'R' ? 'L' : 'R'; });
          return;
        }
        materialize(spread, 'S', size, arOf);
        var t = U.clone(spread.tree);
        if (t.t === 'pages') { t.c.reverse(); }
        else if (t.t === 'h') {
          // figli della radice divisi fra pagina sinistra e destra secondo la posizione attuale
          var placed = Layout.layoutSpread(spread, size, arOf).placed, cx = {};
          placed.forEach(function (pl) { cx[pl.item.id] = pl.x + pl.w / 2; });
          var side = t.c.map(function (c) {
            var ids = O.leafIds(c), m = 0; ids.forEach(function (id) { m += cx[id] || 0; });
            return m / ids.length < size.w / 2 ? 'L' : 'R';
          });
          var L = [], R = [], wL = [], wR = [];
          t.c.forEach(function (c, k) { if (side[k] === 'L') { L.push(c); if (t.w) wL.push(t.w[k]); } else { R.push(c); if (t.w) wR.push(t.w[k]); } });
          if (L.length && R.length) { t.c = R.concat(L); if (t.w) t.w = wR.concat(wL); }
          else t = mirrorTree(t);
        } else t = mirrorTree(t);
        spread.tree = t;
        syncItems(spread);
      });
      session.commit(function () {
        (spread.texts || []).forEach(function (t) { var half = size.w / 2; t.x = Math.round((t.x + t.w / 2 < half ? t.x + half : t.x - half) * 100) / 100; });
      }, { noUndo: true });
      if (spread.split) setActiveSide(activeSide === 'L' ? 'R' : 'L');
      flash('Pagine invertite');
    }
    function openPro() {
      if (!spread.items.length) { flash('Metti prima qualche foto nella tavola'); return; }
      if (cropId) endCrop();
      if (adjIds) endAdj();
      setSelIds([]); setProOpen(true);
    }
    function toggleSplit() {
      session.commit(function () {
        clearFree(spread);
        if (!spread.split) {
          var half = Math.ceil(spread.items.length / 2);
          spread.items.forEach(function (it, i) { it.side = i < half ? 'L' : 'R'; });
          spread.sL = U.clone(spread.s); spread.sR = U.clone(spread.s); spread.comboL = 0; spread.comboR = 0;
          spread.treeL = null; spread.treeR = null; spread.split = true;
        } else {
          spread.s = U.clone(spread.sL); spread.split = false; spread.combo = 0; spread.tree = null;
          spread.items.forEach(function (it) { delete it.side; });
        }
      });
    }
    function shuffle() {
      session.commit(function () {
        clearFree(spread);
        var idxs = [];
        spread.items.forEach(function (it, i) { if (regionOf(spread, it) === regionKey) idxs.push(i); });
        var vals = idxs.map(function (i) { return spread.items[i]; });
        for (var i = vals.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = vals[i]; vals[i] = vals[j]; vals[j] = t; }
        idxs.forEach(function (i, k) { spread.items[i] = vals[k]; });
        upgradeEng(spread, size, arOf);
        spread[treeKey] = null; spread[comboKey] = 0;
      });
    }
    function toggleBW() {
      session.commit(function () {
        if (selList.length) { var anyC = selList.some(function (it) { return !it.bw; }); selList.forEach(function (it) { it.bw = anyC; }); }
        else { var any = spread.items.some(function (it) { return !it.bw; }); spread.items.forEach(function (it) { it.bw = any; }); }
      });
    }
    function toggleGuides() {
      if (!p.safety.enabled) { flash('Margini di sicurezza non impostati per questo progetto'); return; }
      session.commit(function () { p.safety.show = !p.safety.show; }, { noUndo: true });
    }
    function removeSelected() {
      if (!selList.length) return;
      var ids = selList.map(function (it) { return it.id; });
      session.commit(function () { ids.forEach(function (id) { removeItem(spread, id, size, arOf); }); });
      setSelectedId(null); setCropId(null);
    }

    // ---------- copia / taglia / incolla (dentro lo stesso album) ----------
    function selectAll() {
      var key = spread.split ? activeSide : 'S';
      var ids = itemsOf(spread, key).map(function (it) { return it.id; });
      if (cropId) endCrop();
      setSelIds(ids);
      if (!ids.length) flash('La ' + (spread.split ? 'pagina' : 'tavola') + ' è vuota');
    }
    function copySel(cut) {
      if (cropId) return;
      var list = selList;
      if (!list.length) { flash('Seleziona prima una o più foto (⌘A = tutta la ' + (spread.split ? 'pagina' : 'tavola') + ')'); return; }
      var keys = {}; list.forEach(function (it) { keys[regionOf(spread, it)] = 1; });
      var ks = Object.keys(keys), whole = null;
      if (ks.length === 1) {
        var k = ks[0], all = itemsOf(spread, k);
        if (all.length === list.length) {
          var tr = spread[TREE_FIELD[k]];
          whole = { style: U.clone(spread[STYLE_FIELD[k]] || spread.s), tree: tr && O.sameIds(tr, all) ? U.clone(tr) : null, combo: spread[COMBO_FIELD[k]] || 0, eng: spread.eng || 0,
            free: spread.free && all.length === spread.items.length ? U.clone(spread.free.rects) : null };
        }
      }
      clip.current = { items: list.map(function (it) { return { id: it.id, pid: it.pid, crop: it.crop ? U.clone(it.crop) : null, bw: !!it.bw, adj: it.adj ? U.clone(it.adj) : null, fh: !!it.fh, fv: !!it.fv }; }), whole: whole };
      setClipV(function (v) { return v + 1; });
      var n = list.length, what = n === 1 ? '1 foto' : n + ' foto';
      if (cut) {
        var ids = list.map(function (it) { return it.id; });
        session.commit(function () { ids.forEach(function (id) { removeItem(spread, id, size, arOf); }); });
        setSelectedId(null);
        flash(what + (n === 1 ? ' tagliata' : ' tagliate') + ': vai su un’altra tavola e premi ⌘V');
      } else flash(what + (n === 1 ? ' copiata' : ' copiate') + ': vai su un’altra tavola e premi ⌘V');
    }
    function paste() {
      var c = clip.current;
      if (!c || !c.items.length) { flash('Niente da incollare: prima copia (⌘C) o taglia (⌘X) delle foto'); return; }
      if (cropId) endCrop();
      var key = spread.split ? activeSide : 'S', tf = TREE_FIELD[key];
      var map = {};
      var fresh = c.items.map(function (x) {
        var id = U.uid(); map[x.id] = id;
        var it = { id: id, pid: x.pid, crop: x.crop ? U.clone(x.crop) : null, bw: x.bw };
        if (x.adj) it.adj = U.clone(x.adj);
        if (x.fh) it.fh = true;
        if (x.fv) it.fv = true;
        if (spread.split) it.side = key;
        return it;
      });
      var ids = fresh.map(function (x) { return x.id; });
      var empty = !itemsOf(spread, key).length;
      session.commit(function () {
        if (empty && c.whole && c.whole.free && !spread.split && !spread.items.length) {
          // tavola professionale copiata per intero: stesse posizioni libere
          fresh.forEach(function (x) { spread.items.push(x); });
          spread[STYLE_FIELD[key]] = U.clone(c.whole.style);
          spread.free = { rects: c.whole.free.map(function (r) { return Object.assign({}, r, { id: map[r.id] }); }) };
          if (c.whole.eng) spread.eng = c.whole.eng;
          return;
        }
        clearFree(spread);
        if (empty && c.whole) {
          // tavola vuota: stessa impaginazione (schema, ritagli, spacco, margini, bordi)
          fresh.forEach(function (x) { spread.items.push(x); });
          spread[STYLE_FIELD[key]] = U.clone(c.whole.style);
          spread[tf] = c.whole.tree ? remapTree(c.whole.tree, map) : null;
          spread[COMBO_FIELD[key]] = c.whole.combo;
          if (c.whole.eng) spread.eng = c.whole.eng; else delete spread.eng;
        } else {
          fresh.forEach(function (x) { spread.items.push(x); });
          upgradeEng(spread, size, arOf);
          spread[tf] = null; spread[COMBO_FIELD[key]] = 0;
        }
        syncItems(spread);
      });
      setSelIds(ids);
      flash((ids.length === 1 ? '1 foto incollata' : ids.length + ' foto incollate') + (empty && c.whole ? ' con la stessa impaginazione' : ''));
    }

    // ---------- selezione a rettangolo ----------
    function stageDown(e) {
      if (e.button !== 0 || cropId || preview) return;
      var t = e.target;
      if (t.closest && t.closest('.ph, .divider, .floatbar, .crop-layer, button, input, select, label')) return;
      var stEl = stageRef.current, wrap = spreadRef.current;
      if (!stEl || !wrap) return;
      var x0 = e.clientX, y0 = e.clientY, started = false;
      var base = (e.shiftKey || e.metaKey) ? selIds.slice() : [];
      var placed = lay.placed;
      marqueeMoved.current = false;
      function mv(ev) {
        if (!started) {
          if (Math.abs(ev.clientX - x0) < 5 && Math.abs(ev.clientY - y0) < 5) return;
          started = true; marqueeMoved.current = true;
          if (cropId) endCrop();
        }
        ev.preventDefault();
        var str = stEl.getBoundingClientRect(), sr = wrap.getBoundingClientRect();
        var L = Math.min(x0, ev.clientX), T = Math.min(y0, ev.clientY), R = Math.max(x0, ev.clientX), B = Math.max(y0, ev.clientY);
        setMarquee({ left: L - str.left, top: T - str.top, width: R - L, height: B - T });
        var hits = placed.filter(function (pl) {
          var a = sr.left + pl.x * scale, b = sr.top + pl.y * scale, c2 = a + pl.w * scale, d = b + pl.h * scale;
          return a < R && c2 > L && b < B && d > T;
        }).map(function (pl) { return pl.item.id; });
        setSelIds(base.concat(hits.filter(function (id) { return base.indexOf(id) < 0; })));
      }
      function upM() {
        root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', upM);
        setMarquee(null);
      }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', upM);
    }
    function addSpread() {
      // il nuovo foglio va subito dopo quello su cui si sta lavorando, non in fondo
      var at = ci + 1;
      session.commit(function (pp) { pp.spreads.splice(at, 0, U.newSpread(pp.style || Layout.defaultStyle())); });
      if (adjIds) endAdj(); setCi(at); setSelectedId(null); setCropId(null);
    }
    function deleteSpread() {
      if (p.spreads.length <= 1) return;
      if (spread.items.length && !root.confirm('Eliminare la tavola ' + (ci + 1) + ' con le sue foto?')) return;
      session.commit(function (pp) { pp.spreads.splice(ci, 1); });
      setCi(Math.max(0, ci - 1)); setSelectedId(null);
    }
    function goSpread(i) { if (adjIds) endAdj(); setCi(Math.max(0, Math.min(p.spreads.length - 1, i))); setSelectedId(null); setCropId(null); }
    function margin(delta) {
      session.commit(function () { var st = spread[styleKey]; st[marginKey] = Math.max(0, Math.round(((st[marginKey] || 0) + delta) * 100) / 100); });
    }

    // ---------- trascinamento con anteprima ----------
    function pointToCm(e) {
      var r = spreadRef.current.getBoundingClientRect();
      return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
    }
    // prev = bersaglio attuale: le soglie hanno un margine, cosi' l'anteprima non salta avanti e indietro
    function computeTarget(e, prev) {
      var pt = pointToCm(e), hit = null;
      lay.placed.forEach(function (pl) { if (pt.x >= pl.x && pt.x <= pl.x + pl.w && pt.y >= pl.y && pt.y <= pl.y + pl.h) hit = pl; });
      var half = size.w / 2;
      if (hit) {
        var px = (pt.x - hit.x) / hit.w, py = (pt.y - hit.y) / hit.h;
        var ds = [['left', px], ['right', 1 - px], ['top', py], ['bottom', 1 - py]];
        var d = ds.slice().sort(function (a, b) { return a[1] - b[1]; })[0];
        var sd = hit.item.side;
        var same = prev && prev.id === hit.item.id;
        // zona centrale ampia (sostituisci / scambia), fascia stretta lungo i bordi (metti accanto)
        var lim = same && prev.kind === 'center' ? 0.12 : same && prev.kind === 'edge' ? 0.21 : 0.16;
        if (d[1] > lim) return { kind: 'center', id: hit.item.id, side: sd };
        if (same && prev.kind === 'edge' && prev.dir !== d[0]) {
          var pd = ds.filter(function (x) { return x[0] === prev.dir; })[0];
          if (pd && pd[1] <= lim && pd[1] - d[1] < 0.07) return prev;   // lato precedente ancora quasi alla pari: resta
        }
        return { kind: 'edge', id: hit.item.id, dir: d[0], side: sd };
      }
      return { kind: 'append', side: spread.split ? (pt.x < half ? 'L' : 'R') : undefined };
    }
    // Mentre si trascina le foto NON si spostano: si vede solo evidenziato dove andra' la foto.
    // La disposizione cambia in anteprima solo se il cursore resta fermo sullo stesso punto per circa un secondo;
    // l'anteprima resta finche' il cursore non si allontana, poi tutto torna com'era.
    var DWELL = 900, STILL = 7, LEAVE = 34;
    var pend = useRef(null), applyPend = useRef(null), rest = useRef(null);
    applyPend.current = function (t, sig, x, y) {
      if (!drag || t == null) return;
      var clone = U.clone(spread);
      var touched = applyDrop(clone, t, Object.assign({ preview: true }, drag), size, arOf);
      setHover(null);
      setPreview({ sig: sig, spread: clone, touched: touched, t: t, x: x, y: y });
    };
    function cancelPend() { if (pend.current) { clearTimeout(pend.current); pend.current = null; } rest.current = null; }
    function hintText(t) {
      if (t.kind === 'center') return [drag && drag.kind === 'photos' ? 'Sostituisci' : 'Scambia', '⇄'];
      if (t.kind === 'edge') return ['Metti ' + { left: 'a sinistra', right: 'a destra', top: 'sopra', bottom: 'sotto' }[t.dir], { left: '←', right: '→', top: '↑', bottom: '↓' }[t.dir]];
      return ['Aggiungi alla tavola', '+'];
    }
    // Etichetta che dice cosa succede al rilascio, al centro della foto interessata
    function dropHint() {
      if (!drag) return null;
      if (preview) {
        var h = hintText(preview.t);
        var pl = Layout.layoutSpread(preview.spread, size, arOf).placed.filter(function (x) { return preview.touched && x.item.id === preview.touched[0]; })[0];
        if (!pl) return null;
        return html`<div class="drophint" style=${{ left: (pl.x + pl.w / 2) * scale + 'px', top: (pl.y + pl.h / 2) * scale + 'px' }}><i>${h[1]}</i>${h[0]}</div>`;
      }
      if (!hover) return null;
      // prima della pausa: niente si muove, si vede solo la zona di destinazione sulla disposizione attuale
      var t = hover.t, hh = hintText(t), half = size.w / 2, box;
      if (t.kind === 'append') box = spread.split ? { x: t.side === 'R' ? half : 0, y: 0, w: half, h: size.h } : { x: 0, y: 0, w: size.w, h: size.h };
      else box = lay.placed.filter(function (x) { return x.item.id === t.id; })[0];
      if (!box) return null;
      var st = { left: box.x * scale + 'px', top: box.y * scale + 'px', width: box.w * scale + 'px', height: box.h * scale + 'px' };
      return html`<div class=${cls('dropzone', t.kind, t.dir)} style=${st}><b></b><div class="drophint soft"><i>${hh[1]}</i>${hh[0]}<em>resta fermo per l’anteprima</em></div></div>`;
    }
    function onDragOver(e) {
      if (!drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = drag.kind === 'item' ? 'move' : 'copy';
      var x = e.clientX, y = e.clientY;
      if (preview) {
        // anteprima attiva: resta ferma finche' il cursore non si allontana dal punto in cui e' comparsa
        if (Math.abs(x - preview.x) <= LEAVE && Math.abs(y - preview.y) <= LEAVE) return;
        setPreview(null); cancelPend();
      }
      var t = computeTarget(e, hover ? hover.t : null);
      var none = drag.kind === 'item' && t.id === drag.id;
      var sig = none ? 'none' : JSON.stringify(t);
      if (none) { if (hover) setHover(null); cancelPend(); return; }
      if (!hover || hover.sig !== sig) setHover({ t: t, sig: sig });
      var r = rest.current;
      if (r && r.sig === sig && Math.abs(x - r.x) <= STILL && Math.abs(y - r.y) <= STILL) return;   // fermo: il conto alla rovescia continua
      if (pend.current) clearTimeout(pend.current);
      rest.current = { x: x, y: y, sig: sig };
      pend.current = setTimeout(function () { pend.current = null; var r0 = rest.current; if (r0 && r0.sig === sig) applyPend.current(t, sig, r0.x, r0.y); }, DWELL);
    }
    function onDrop(e) {
      if (!drag) return;
      e.preventDefault();
      cancelPend();
      // si rilascia quello che e' evidenziato (o l'anteprima, se e' comparsa)
      var t = preview ? preview.t : computeTarget(e, hover ? hover.t : null), d = drag;
      drag = null; setPreview(null); setHover(null);
      if (d.kind === 'item' && t.id === d.id) return;
      session.commit(function () { applyDrop(spread, t, d, size, arOf); });
      if (d.kind === 'item') setSelectedId(d.id);
      if (spread.split && t.side) setActiveSide(t.side);
    }

    // ---------- bordi tra le foto ----------
    function onDividerDown(d, e) {
      e.preventDefault(); e.stopPropagation();
      session.pushUndo();
      var f = TREE_FIELD[d.region];
      materialize(spread, d.region, size, arOf);
      var node = O.nodeAt(spread[f], d.path);
      var hz = d.axis === 'h', start = hz ? e.clientX : e.clientY, s0 = d.sizes.slice();
      var total = s0[d.k] + s0[d.k + 1], MIN = Math.min(1.5, total / 4);
      setLive(true); setSelectedId(null);
      function mv(ev) {
        var delta = ((hz ? ev.clientX : ev.clientY) - start) / scale;
        var a = Math.max(MIN, Math.min(total - MIN, s0[d.k] + delta));
        var ns = s0.slice(); ns[d.k] = a; ns[d.k + 1] = total - a;
        node.w = ns;
        session.notifySoon();
      }
      function up() { root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', up); setLive(false); session.changed(); }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', up);
    }
    function onDividerReset(d) {
      session.commit(function () {
        var f = TREE_FIELD[d.region];
        materialize(spread, d.region, size, arOf);
        var node = O.nodeAt(spread[f], d.path);
        delete node.w;
      });
    }

    // ---------- ritaglio ----------
    function startCrop(it) { setSelectedId(it.id); session.pushUndo(); setCropId(it.id); }
    function endCrop() { setCropId(null); session.changed(); }
    function cropState(it) { return Object.assign({ z: 1, cx: 0.5, cy: 0.5, r: 0 }, it.crop || {}); }
    function onCropDown(e) {
      var it = spread.items.filter(function (x) { return x.id === cropId; })[0];
      var pl = lay.placed.filter(function (x) { return x.item.id === cropId; })[0];
      if (!it || !pl) return;
      e.preventDefault(); e.stopPropagation();
      var ph = session.byId[it.pid], cw = pl.w * scale, ch = pl.h * scale;
      var c0 = cropState(it), t0 = Exporter.cropTransform(ph.w, ph.h, cw, ch, c0);
      var x0 = e.clientX, y0 = e.clientY;
      setLive(true);
      function mv(ev) {
        var dx = ev.clientX - x0, dy = ev.clientY - y0, c = Math.cos(t0.th), s = Math.sin(t0.th);
        var ux = (dx * c + dy * s) / t0.s, uy = (-dx * s + dy * c) / t0.s;
        var next = Object.assign({}, c0, { cx: (t0.cX - ux) / ph.w, cy: (t0.cY - uy) / ph.h });
        var t = Exporter.cropTransform(ph.w, ph.h, cw, ch, next);
        next.cx = t.cX / ph.w; next.cy = t.cY / ph.h;
        it.crop = next; session.notifySoon();
      }
      function up() { root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', up); setLive(false); session.changed(); }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', up);
    }
    // Ritaglio dagli angoli: il riquadro mantiene la forma dello spazio in pagina;
    // al rilascio la parte scelta riempie lo spazio.
    function onCropCorner(corner, e) {
      var it = spread.items.filter(function (x) { return x.id === cropId; })[0];
      var pl = lay.placed.filter(function (x) { return x.item.id === cropId; })[0];
      if (!it || !pl) return;
      e.preventDefault(); e.stopPropagation();
      var ph = session.byId[it.pid], cw = pl.w * scale, ch = pl.h * scale, ar = cw / ch;
      var c0 = cropState(it), t0 = Exporter.cropTransform(ph.w, ph.h, cw, ch, c0);
      var sr = spreadRef.current.getBoundingClientRect();
      var cellX = sr.left + pl.x * scale, cellY = sr.top + pl.y * scale;
      var left = corner.charAt(1) === 'w', up = corner.charAt(0) === 'n';
      var ax = left ? cw : 0, ay = up ? ch : 0;           // angolo opposto, fermo
      var maxW = cw * c0.z, minW = Math.max(24, cw * 0.12), last = null;
      function mv(ev) {
        var px = ev.clientX - cellX, py = ev.clientY - cellY;
        var dx = left ? ax - px : px - ax, dy = up ? ay - py : py - ay;
        var w = Math.max(minW, Math.min(maxW, Math.max(dx, dy * ar))), h = w / ar;
        last = { x: left ? ax - w : ax, y: up ? ay - h : ay, w: w, h: h };
        setCropRect(last);
      }
      function upH() {
        root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', upH);
        if (last && Math.abs(last.w - cw) > 1) {
          var ddx = last.x + last.w / 2 - cw / 2, ddy = last.y + last.h / 2 - ch / 2;
          var c = Math.cos(t0.th), sn = Math.sin(t0.th);
          var next = Object.assign({}, c0, {
            z: Math.max(1, c0.z * cw / last.w),
            cx: (t0.cX + (ddx * c + ddy * sn) / t0.s) / ph.w,
            cy: (t0.cY + (-ddx * sn + ddy * c) / t0.s) / ph.h
          });
          var t = Exporter.cropTransform(ph.w, ph.h, cw, ch, next);
          next.cx = t.cX / ph.w; next.cy = t.cY / ph.h;
          it.crop = next;
        }
        setCropRect(null);
        session.changed();
      }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', upH);
    }
    // Ritaglio da un solo lato: la foto cambia forma (crop.a) e al rilascio
    // la tavola si ricompone con la nuova forma.
    function onCropSide(side, e) {
      var it = spread.items.filter(function (x) { return x.id === cropId; })[0];
      var pl = lay.placed.filter(function (x) { return x.item.id === cropId; })[0];
      if (!it || !pl) return;
      e.preventDefault(); e.stopPropagation();
      var ph = session.byId[it.pid], cw = pl.w * scale, ch = pl.h * scale;
      var c0 = cropState(it), t0 = Exporter.cropTransform(ph.w, ph.h, cw, ch, c0);
      var sr = spreadRef.current.getBoundingClientRect();
      var cellX = sr.left + pl.x * scale, cellY = sr.top + pl.y * scale;
      // fin dove si puo' riallargare: bordi della foto (se dritta) o della cella (se raddrizzata)
      var straight = Math.abs(t0.th) < 1e-6;
      var bL = straight ? cw / 2 - t0.cX * t0.s : 0, bR = straight ? cw / 2 + (ph.w - t0.cX) * t0.s : cw;
      var bT = straight ? ch / 2 - t0.cY * t0.s : 0, bB = straight ? ch / 2 + (ph.h - t0.cY) * t0.s : ch;
      var MIN = 24, last = null;
      function mv(ev) {
        var px = ev.clientX - cellX, py = ev.clientY - cellY;
        var x0 = 0, x1 = cw, y0 = 0, y1 = ch;
        if (side === 'w') x0 = Math.max(bL, Math.min(x1 - MIN, px));
        if (side === 'e') x1 = Math.min(bR, Math.max(x0 + MIN, px));
        if (side === 'n') y0 = Math.max(bT, Math.min(y1 - MIN, py));
        if (side === 's') y1 = Math.min(bB, Math.max(y0 + MIN, py));
        last = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        setCropRect(last);
      }
      function upH() {
        root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', upH);
        if (last && (Math.abs(last.w - cw) > 1 || Math.abs(last.h - ch) > 1)) {
          var ddx = last.x + last.w / 2 - cw / 2, ddy = last.y + last.h / 2 - ch / 2;
          var c = Math.cos(t0.th), sn = Math.sin(t0.th), ac = Math.abs(c), as = Math.abs(sn);
          var base = Math.max((last.w * ac + last.h * as) / ph.w, (last.w * as + last.h * ac) / ph.h);
          var next = Object.assign({}, c0, {
            a: last.w / last.h,
            z: Math.max(1, t0.s / base),
            cx: (t0.cX + (ddx * c + ddy * sn) / t0.s) / ph.w,
            cy: (t0.cY + (-ddx * sn + ddy * c) / t0.s) / ph.h
          });
          var t = Exporter.cropTransform(ph.w, ph.h, last.w, last.h, next);
          next.cx = t.cX / ph.w; next.cy = t.cY / ph.h;
          it.crop = next;
        }
        setCropRect(null);
        session.changed();
      }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', upH);
    }
    function onCropWheel(e) {
      var it = spread.items.filter(function (x) { return x.id === cropId; })[0]; if (!it) return;
      e.preventDefault();
      var c = cropState(it);
      it.crop = Object.assign(c, { z: Math.min(5, Math.max(1, c.z * (1 - e.deltaY * 0.0015))) });
      session.notifySoon();
    }
    function setCrop(k, v) {
      var it = spread.items.filter(function (x) { return x.id === cropId; })[0]; if (!it) return;
      var c = cropState(it); c[k] = v; it.crop = c; session.notifySoon();
    }
    function resetCrop() { var it = spread.items.filter(function (x) { return x.id === cropId; })[0]; if (!it) return; it.crop = null; session.notifySoon(); }

    // ---------- tastiera ----------
    // il gestore viene aggiornato a ogni disegno: i tasti vedono sempre la selezione attuale
    var keyRef = useRef(null);
    useEffect(function () {
      function h(e) { if (keyRef.current) keyRef.current(e); }
      root.addEventListener('keydown', h);
      return function () { root.removeEventListener('keydown', h); };
    }, []);
    keyRef.current = function onKey(e) {
        var tag = (e.target.tagName || '').toLowerCase();
        if ((tag === 'input' && e.target.type !== 'range') || tag === 'textarea' || tag === 'select') return;
        if (dialog || eraseFor) return;
        var mod = e.metaKey || e.ctrlKey, k = e.key;
        if (look) {                                   // anteprima aperta: solo i suoi tasti
          if (k === ' ' || k === 'Escape') { e.preventDefault(); setLook(null); }
          else if (k === 'ArrowRight' || k === 'ArrowDown') { e.preventDefault(); lookStep(1); }
          else if (k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); lookStep(-1); }
          else if (k === 'Enter') { e.preventDefault(); lookAdd(); }
          else if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey) session.redo(); else session.undo(); }
          return;
        }
        if (k === ' ' && !mod && !cropId) {
          var pid = null;
          if (lastArea.current === 'grid') {
            var lp = lastClick.current != null ? photos[lastClick.current] : null;
            if (lp && gridSel[lp.id]) pid = lp.id; else { var gs0 = selectedList(); if (gs0.length) pid = gs0[gs0.length - 1].id; }
          } else if (selItem) pid = selItem.pid;
          if (pid) { e.preventDefault(); openLook(pid); return; }
        }
        if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey) session.redo(); else session.undo(); return; }
        if (mod && !e.shiftKey && !e.altKey) {
          var kl = (k || '').toLowerCase();
          if (kl === 'c') { e.preventDefault(); copySel(false); return; }
          if (kl === 'x') { e.preventDefault(); copySel(true); return; }
          if (kl === 'v') { e.preventDefault(); paste(); return; }
          if (kl === 'a') { e.preventDefault(); selectAll(); return; }
        }
        if (mod) return;
        if (tag === 'input' && /^Arrow/.test(k)) return;
        if (cropId && (k === 'Escape' || k === 'Enter')) { e.preventDefault(); endCrop(); return; }
        if (adjIds && (k === 'Escape' || k === 'Enter')) { e.preventDefault(); endAdj(); return; }
        if (textEdit) return;
        if (addText && k === 'Escape') { e.preventDefault(); setAddText(false); return; }
        if (selText && !mod) {
          var stp = e.shiftKey ? 1 : 0.1;
          if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); removeText(); return; }
          if (k === 'Enter') { e.preventDefault(); startTextEdit(selText); return; }
          if (k === 'Escape') { e.preventDefault(); setTextSel(null); return; }
          if (k === 'ArrowLeft') { e.preventDefault(); nudgeText(-stp, 0); return; }
          if (k === 'ArrowRight') { e.preventDefault(); nudgeText(stp, 0); return; }
          if (k === 'ArrowUp') { e.preventDefault(); nudgeText(0, -stp); return; }
          if (k === 'ArrowDown') { e.preventDefault(); nudgeText(0, stp); return; }
        }
        if (selText && mod && (k === 'b' || k === 'B')) { e.preventDefault(); setTextProp('bold', !selText.bold); return; }
        if (selText && mod && (k === 'i' || k === 'I')) { e.preventDefault(); setTextProp('italic', !selText.italic); return; }
        if (!mod && (k === 't' || k === 'T')) { e.preventDefault(); setAddText(!addText); setSelIds([]); setTextSel(null); return; }
        if (k === 'w' || k === 'W') { e.preventDefault(); toggleMode(); }
        else if (k === 'd' || k === 'D') { e.preventDefault(); toggleSplit(); }
        else if (k === 'i' || k === 'I') { e.preventDefault(); swapPages(); }
        else if (!mod && (k === 'p' || k === 'P')) { e.preventDefault(); openPro(); }
        else if (!mod && (k === 'n' || k === 'N')) { e.preventDefault(); addSpread(); }
        else if (k === 'g' || k === 'G') { e.preventDefault(); toggleGuides(); }
        else if (k === '+' || k === '=') { e.preventDefault(); margin(0.5); }
        else if (k === '-' || k === '_') { e.preventDefault(); margin(-0.5); }
        else if (k === 'ArrowUp') { e.preventDefault(); combo(-1); }
        else if (k === 'ArrowDown') { e.preventDefault(); combo(1); }
        else if (k === 'ArrowLeft') { e.preventDefault(); goSpread(ci - 1); }
        else if (k === 'ArrowRight') { e.preventDefault(); goSpread(ci + 1); }
        else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); if (lastArea.current === 'grid' && Object.keys(gridSel).length) askRemovePhotos(); else removeSelected(); }
        else if (k === 'Escape') setSelectedId(null);
    };

    // ---------- griglia foto ----------
    var used = session.usedCount();
    var here = {}; spread.items.forEach(function (it) { here[it.pid] = 1; });
    var photos = p.photos.filter(function (ph) {
      if (filt.use === 'unused' && used[ph.id]) return false;
      if (filt.use === 'used' && !used[ph.id]) return false;
      if (filt.orient === 'h' && !(ph.ar >= 1)) return false;
      if (filt.orient === 'v' && !(ph.ar < 1)) return false;
      if (filt.chapter !== 'all' && (ph.chapter || null) !== filt.chapter) return false;
      return true;
    });
    if (filt.sort === 'date') photos = photos.slice().sort(function (a, b) { return a.lastModified - b.lastModified; });
    var usedN = p.photos.filter(function (ph) { return used[ph.id]; }).length;
    var chapterColor = {}; p.chapters.forEach(function (c) { chapterColor[c.id] = c.color; });
    // miniatura piu' grande di quanto la 360 px regge (schermo Retina = 2 pixel reali per punto)
    var tileHi = tileSize * 1.1 * (root.devicePixelRatio || 1) > Store.THUMB_EDGE * 0.85;
    var gridSig = [photos.length, photos.length ? photos[0].id + photos[photos.length - 1].id : '', JSON.stringify(used), Object.keys(here).join(','), Object.keys(gridSel).join(','),
      session.thumbsVersion || 0, Object.keys(session.thumbs).length, JSON.stringify(filt), p.photos.map(function (x) { return x.chapter || ''; }).join('')].join('|');

    function selectedList() { return photos.filter(function (x) { return gridSel[x.id]; }); }
    api.current = {
      tileClick: function (e, ph, i) {
        lastArea.current = 'grid';
        var n = {};
        if (e.shiftKey && lastClick.current != null) {
          n = Object.assign({}, gridSel);
          var a = Math.min(lastClick.current, i), b = Math.max(lastClick.current, i);
          photos.slice(a, b + 1).forEach(function (x) { n[x.id] = 1; });
        } else if (e.metaKey || e.ctrlKey) {
          n = Object.assign({}, gridSel);
          if (n[ph.id]) delete n[ph.id]; else n[ph.id] = 1;
          lastClick.current = i;
        } else { n[ph.id] = 1; lastClick.current = i; }
        setGridSel(n);
      },
      tileDbl: function (ph) {
        session.commit(function () {
          applyDrop(spread, { kind: 'append', side: spread.split ? activeSide : undefined }, { kind: 'photos', pids: [ph.id] }, size, arOf);
        });
      },
      tileDragStart: function (e, ph) {
        var pids = gridSel[ph.id] ? selectedList().map(function (x) { return x.id; }) : [ph.id];
        drag = { kind: 'photos', pids: pids, ids: pids.map(function () { return U.uid(); }) };
        e.dataTransfer.setData('text/plain', 'photos');
        e.dataTransfer.effectAllowed = 'copyMove';
      },
      dragEnd: function () { drag = null; cancelPend(); setPreview(null); setHover(null); }
    };
    function gridDragOver(e) { if (drag && drag.kind === 'item') { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; cancelPend(); if (preview) setPreview(null); if (hover) setHover(null); } }
    function gridDrop(e) {
      if (!drag || drag.kind !== 'item') return;
      e.preventDefault();
      var d = drag; drag = null;
      session.commit(function () { removeItem(spread, d.id, size, arOf); });
      setSelectedId(null);
    }

    // ---------- testi ----------
    useEffect(function () { if (!textSel) setFontPick(false); }, [textSel]);
    function textById(id) { return (spread.texts || []).filter(function (t) { return t.id === id; })[0] || null; }
    var selText = textSel ? textById(textSel) : null;
    function newText(pt) {
      var base = lastTextStyle.current || { font: 'playfair-display', size: 28, bold: false, italic: false, caps: false, align: 'center', color: '#222222', ls: 0, lh: 1.2 };
      var w = Math.min(16, size.w / 2 - 2);
      var t = Object.assign({ id: U.uid(), w: w, text: '' }, U.clone(base));
      t.x = Math.max(0, Math.min(size.w - w, pt.x - w / 2)); t.y = Math.max(0, Math.min(size.h - 2, pt.y - 0.6));
      session.commit(function () { spread.texts = (spread.texts || []).concat([t]); });
      textNew.current = true;
      setAddText(false); setSelIds([]); setTextSel(t.id); setTextEdit(t.id);
    }
    function startTextEdit(t) { session.pushUndo(); textNew.current = false; setSelIds([]); setTextSel(t.id); setTextEdit(t.id); }
    function endTextEdit() {
      var t = textById(textEdit); setTextEdit(null);
      if (t && !t.text.trim()) { spread.texts = spread.texts.filter(function (x) { return x.id !== t.id; }); setTextSel(null); }
      session.changed();
    }
    function textInput(v) { var t = textById(textEdit); if (t) { t.text = v; session.notifySoon(); } }
    function removeText() {
      if (!selText) return;
      var id = selText.id;
      session.commit(function () { spread.texts = spread.texts.filter(function (x) { return x.id !== id; }); });
      setTextSel(null); setTextEdit(null);
    }
    function setTextProp(k, v, mode) {   // mode: undefined = con annulla, 'start' / 'live' / 'end' per i cursori
      var t = selText; if (!t) return;
      if (mode === 'start') { session.pushUndo(); return; }
      if (mode === 'live') { t[k] = v; session.notifySoon(); }
      else if (mode === 'end') session.changed();
      else session.commit(function () { t[k] = v; });
      var st = {}; ['font', 'size', 'bold', 'italic', 'caps', 'align', 'color', 'ls', 'lh'].forEach(function (f) { st[f] = t[f]; }); st[k] = v;
      lastTextStyle.current = st;
    }
    function textDown(t, e) {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (textEdit && textEdit !== t.id) endTextEdit();
      setSelIds([]); setTextSel(t.id);
      var x0 = e.clientX, y0 = e.clientY, tx = t.x, ty = t.y, moved = false;
      function mv(ev) {
        var dx = (ev.clientX - x0) / scale, dy = (ev.clientY - y0) / scale;
        if (!moved) { if (Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return; moved = true; session.pushUndo(); }
        t.x = Math.round((tx + dx) * 100) / 100; t.y = Math.round((ty + dy) * 100) / 100;
        session.notifySoon();
      }
      function up() { root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', up); if (moved) session.changed(); }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', up);
    }
    function textResize(t, side, e) {
      e.preventDefault(); e.stopPropagation();
      var x0 = e.clientX, w0 = t.w, tx = t.x, started = false;
      function mv(ev) {
        if (!started) { started = true; session.pushUndo(); }
        var d = (ev.clientX - x0) / scale;
        var keep = t.align === 'center';                       // testo centrato: si allarga da entrambi i lati
        var nw = Math.max(2, side === 'r' ? w0 + d * (keep ? 2 : 1) : w0 - d * (keep ? 2 : 1));
        t.w = Math.round(nw * 100) / 100;
        t.x = Math.round((keep ? tx - (nw - w0) / 2 : side === 'l' ? tx + (w0 - nw) : tx) * 100) / 100;
        session.notifySoon();
      }
      function up() { root.removeEventListener('pointermove', mv); root.removeEventListener('pointerup', up); if (started) session.changed(); }
      root.addEventListener('pointermove', mv); root.addEventListener('pointerup', up);
    }
    function nudgeText(dx, dy) { var t = selText; if (!t) return; session.commit(function () { t.x = Math.round((t.x + dx) * 100) / 100; t.y = Math.round((t.y + dy) * 100) / 100; }); }

    // ---------- regolazioni (luminosita', temperatura, tinta) ----------
    function startAdj() {
      var ids = selList.map(function (it) { return it.id; });
      if (!ids.length) return;
      if (cropId) endCrop();
      session.pushUndo(); setAdjIds(ids);
    }
    function endAdj() {
      spread.items.forEach(function (it) { if (it.adj && !Exporter.hasAdj(it.adj)) delete it.adj; });
      setAdjIds(null); session.changed();
    }
    function adjItems() { return spread.items.filter(function (it) { return adjIds && adjIds.indexOf(it.id) >= 0; }); }
    function setAdj(k, v) {
      adjItems().forEach(function (it) { var a = Object.assign({ l: 0, c: 0, t: 0, n: 0 }, it.adj || {}); a[k] = v; it.adj = a; });
      session.notifySoon();
    }
    function resetAdj() { adjItems().forEach(function (it) { delete it.adj; delete it.fh; delete it.fv; }); session.notifySoon(); }
    function toggleFlip(k) {
      var its = adjItems(), on = !its.every(function (it) { return it[k]; });
      its.forEach(function (it) { if (on) it[k] = true; else delete it[k]; });
      session.notifySoon();
    }
    function adjToSpread() {
      var src = adjItems()[0]; if (!src) return;
      var a = src.adj ? U.clone(src.adj) : null;
      spread.items.forEach(function (it) { if (a) it.adj = U.clone(a); else delete it.adj; });
      session.notifySoon();
      flash('Regolazioni applicate alle ' + spread.items.length + ' foto della tavola');
    }

    // ---------- libreria in una finestra separata ----------
    function detachLibrary() {
      var w = root.open('', 'cap-album-libreria', 'popup,width=1000,height=860');
      if (!w) { flash('Chrome ha bloccato la finestra: consenti le finestre popup per questo sito'); return; }
      var css = new URL('css/app.css', document.baseURI).href;
      w.document.open();
      w.document.write('<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Libreria foto · ' + p.name.replace(/[<>&]/g, '') + '</title>' +
        '<link rel="stylesheet" href="' + css + '"></head><body class="libwin"><div id="lib"></div></body></html>');
      w.document.close();
      libWin.current = w;
      w.addEventListener('keydown', function (e) { if (keyRef.current) keyRef.current(e); });
      w.addEventListener('pagehide', function () { if (libWin.current === w) { libWin.current = null; setDetached(false); } });
      setDetached(true);
    }
    function attachLibrary() {
      var w = libWin.current; libWin.current = null;
      if (w && !w.closed) { try { var el = w.document.getElementById('lib'); if (el) P.render(null, el); } catch (e) { } w.close(); }
      setDetached(false);
    }
    // disegna il pannello nella finestra separata a ogni aggiornamento
    useEffect(function () {
      var w = libWin.current;
      if (!detached || !w) return;
      if (w.closed) { libWin.current = null; setDetached(false); return; }
      var el = w.document.getElementById('lib');
      if (el) P.render(libraryPanel(true), el);
    });
    // la finestra separata si chiude con il progetto; controllo anche se viene chiusa a mano
    useEffect(function () {
      var t = setInterval(function () { var w = libWin.current; if (w && w.closed) { libWin.current = null; setDetached(false); } }, 800);
      function bye() { if (libWin.current) libWin.current.close(); }
      root.addEventListener('pagehide', bye);
      return function () { clearInterval(t); root.removeEventListener('pagehide', bye); bye(); };
    }, []);

    // ---------- togliere foto dalla libreria / doppioni ----------
    function selectDuplicates() {
      var seen = {}, dup = {}, used0 = session.usedCount();
      // tiene la copia usata in tavola (o la prima importata) e seleziona le altre
      var order = p.photos.slice().sort(function (a, b) { return (used0[b.id] ? 1 : 0) - (used0[a.id] ? 1 : 0); });
      order.forEach(function (ph) {
        var k1 = 'n:' + ph.name.toLowerCase() + '|' + ph.size, k2 = 's:' + ph.size + '|' + ph.lastModified;
        if (seen[k1] || seen[k2]) dup[ph.id] = 1;
        else { seen[k1] = 1; seen[k2] = 1; }
      });
      var n = Object.keys(dup).length;
      setGridSel(dup);
      flash(n ? n + (n === 1 ? ' doppione selezionato' : ' doppioni selezionati') + ': controlla e premi «Togli dalla libreria»' : 'Nessun doppione trovato');
    }
    function askRemovePhotos() {
      var ids = Object.keys(gridSel).filter(function (id) { return session.byId[id]; });
      if (!ids.length) return;
      setRemoveAsk({ ids: ids, used: ids.filter(function (id) { return used[id]; }).length });
    }
    function removePhotos(ids) {
      setRemoveAsk(null);
      if (!ids.length) return;
      var set = {}; ids.forEach(function (id) { set[id] = 1; });
      p.spreads.forEach(function (sp) {
        sp.items.filter(function (it) { return set[it.pid]; }).forEach(function (it) { removeItem(sp, it.id, size, arOf); });
      });
      if (clip.current) { clip.current.items = clip.current.items.filter(function (x) { return !set[x.pid]; }); if (!clip.current.items.length) clip.current = null; }
      if (look && set[look]) setLook(null);
      setGridSel({}); setSelIds([]);
      session.removePhotos(ids);
      flash(ids.length + (ids.length === 1 ? ' foto tolta' : ' foto tolte') + ' dalla libreria');
    }

    // ---------- anteprima grande (barra spaziatrice) ----------
    function openLook(pid) {
      setLook(pid); session.needPreview(pid);
      var i = photos.findIndex(function (x) { return x.id === pid; });
      [i - 1, i + 1].forEach(function (j) { if (photos[j]) session.needPreview(photos[j].id); });
    }
    function lookStep(d) {
      var i = photos.findIndex(function (x) { return x.id === look; });
      if (i < 0) return;
      var j = Math.max(0, Math.min(photos.length - 1, i + d));
      if (j === i) return;
      var ph = photos[j];
      openLook(ph.id);
      var n = {}; n[ph.id] = 1; setGridSel(n); lastClick.current = j; lastArea.current = 'grid';
      var el = document.querySelector('.tile[data-pid="' + ph.id + '"]');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    }
    function lookAdd() {
      var ph = session.byId[look]; if (!ph) return;
      api.current.tileDbl(ph);
      flash('«' + ImageDecode.stripExt(ph.name) + '» aggiunta alla tavola ' + (ci + 1));
    }

    // capitolo aperto nella libreria: le foto importate ci finiscono dentro
    function openChapter() { var c = filt.chapter; return c && c !== 'all' ? p.chapters.filter(function (x) { return x.id === c; })[0] || null : null; }
    // Esito dell'importazione: resta visibile finche' non lo chiudi, con i dettagli da copiare
    var rp = useState(null), report = rp[0], setReport = rp[1];
    var pr = useState(false), proOpen = pr[0], setProOpen = pr[1];   // modalita' professionale sulla tavola aperta
    function importDone(r, where, chap) {
      var lines = [], warn = false;
      if (r.failed && r.failed.length) {
        warn = true;
        var byWhy = {};
        r.failed.forEach(function (f) { (byWhy[f.why] = byWhy[f.why] || []).push(f.path); });
        Object.keys(byWhy).forEach(function (why) {
          var list = byWhy[why];
          lines.push(list.length + (list.length === 1 ? ' foto non importata: ' : ' foto non importate: ') + why + ' (' + list.slice(0, 3).join(', ') + (list.length > 3 ? '…' : '') + ')');
        });
      }
      if (r.other && Object.keys(r.other).length) {
        warn = warn || !r.found;
        lines.push('Non importati perché RAW o Photoshop: ' + Object.keys(r.other).map(function (k) { return r.other[k] + ' ' + k; }).join(', ') + '. Esportali in JPEG o TIFF (es. da Lightroom) e importa quelli.');
      }
      if (r.skippedDirs && r.skippedDirs.length) { warn = true; lines.push('Sottocartelle non leggibili, saltate: ' + r.skippedDirs.slice(0, 4).join(', ') + (r.skippedDirs.length > 4 ? '…' : '')); }
      if (r.cacheReadOnly) lines.push('Nota: la cartella del servizio non è scrivibile, le miniature non vengono salvate (alla prossima apertura si ricreano). Controlla che il disco non sia in sola lettura.');
      if (lines.length) setReport({ warn: warn, title: r.added ? r.added + (r.added === 1 ? ' foto importata' : ' foto importate') + where : 'Nessuna foto importata' + where, lines: lines,
        detail: r.failed && r.failed.map(function (f) { return f.path + ' — ' + (f.name || '') + ' — ' + f.why; }).join('\n') });
      if (chap && r.ids && r.ids.length) {
        var set = {}; r.ids.forEach(function (id) { set[id] = 1; });
        p.photos.forEach(function (ph) { if (set[ph.id]) ph.chapter = chap.id; });
        session.changed();
        where += ' nel capitolo «' + chap.name + '»';
      }
      var failedN = (r.failed || []).length;
      if (lines.length) { if (chap && r.ids && r.ids.length) setReport(function (o) { return o && Object.assign({}, o, { title: o.title + ' nel capitolo «' + chap.name + '»' }); }); return; }   // c'e' gia' il riquadro con l'esito
      flash(r.added ? r.added + (r.added === 1 ? ' foto importata' : ' foto importate') + where
        : failedN ? 'Nessuna foto importata: vedi il messaggio in alto'
        : (r.found ? 'Nessuna foto nuova: erano già nel progetto' : 'Nessuna immagine trovata in questa cartella'));
    }
    function importFail(e) {
      if (!e || e.name === 'AbortError') return;
      console.error('Importazione non riuscita', e);
      setReport({ warn: true, title: 'Importazione non riuscita', lines: [Store.explain(e)], detail: (e.name || '') + ': ' + (e.message || e) + (e.stack ? '\n' + e.stack.split('\n').slice(0, 4).join('\n') : '') });
    }
    function copyReport() {
      var v = (document.querySelector('script[src*="js/app.js"]') || {}).src || '';
      var txt = ['CAP Album ' + ((/v=([\d.]+)/.exec(v) || [])[1] || '?'), navigator.userAgent, location.href, '', report.title].concat(report.lines).concat(report.detail ? ['', report.detail] : []).join('\n');
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { flash('Dettagli copiati: incollali in un messaggio'); }, function () { root.prompt('Copia questo testo', txt); });
      else root.prompt('Copia questo testo', txt);
    }
    // Cartella intera
    function importPhotos(win) {
      var chap = openChapter(); setReport(null);
      Store.pickDirectory({ startIn: session.service, win: win || null }).then(function (d) {
        return session.importFolder(d).then(function (r) { importDone(r, ' da «' + d.name + '»', chap); });
      }).catch(importFail);
    }
    // Foto singole, scelte file per file
    function importSingles(win) {
      var chap = openChapter(); setReport(null);
      Store.pickFiles({ startIn: session.service, win: win || null }).then(function (handles) {
        if (!handles || !handles.length) return;
        return session.importFiles(handles, function (fh, n) {
          return new Promise(function (resolve) { setAskDir({ fh: fh, n: n, resolve: resolve }); });
        }).then(function (r) { importDone(r, '', chap); });
      }).catch(importFail);
    }
    function confirmDir() {
      var a = askDir;
      Store.pickDirectory({ startIn: a.fh }).then(function (d) { setAskDir(null); a.resolve(d); }, function () { });
    }
    function fixSource(src) {
      if (session.srcState[src.id] === 'locked') { session.unlockSource(src).then(function () { session.retryReads(); session.loadThumbs(); }); return; }
      Store.pickDirectory({ startIn: session.service }).then(function (d) {
        if (d.name !== src.name && !root.confirm('La cartella scelta si chiama «' + d.name + '» invece di «' + src.name + '». Usarla comunque?')) return;
        return session.relinkSource(src, d).then(function () { return session.verifySources(); }).then(function () { session.previews = {}; session.retryReads(); session.loadThumbs(); flash(session.srcState[src.id] === 'wrong' ? 'In questa cartella non ci sono le foto del progetto' : 'Cartella ricollegata'); });
      }).catch(function () { });
    }

    function newChapter() {
      var name = root.prompt('Nome del capitolo', 'Capitolo ' + (p.chapters.length + 1));
      if (!name) return;
      var c = { id: U.uid(), name: name, color: CHAPTER_COLORS[p.chapters.length % CHAPTER_COLORS.length] };
      session.commit(function (pp) { pp.chapters.push(c); });
      setFilt(Object.assign({}, filt, { chapter: c.id }));     // si entra nel capitolo appena creato
      flash('Capitolo «' + name + '» creato: le foto che importi ora vanno qui');
    }
    function assignChapter(id) {
      var ids = Object.keys(gridSel);
      if (!ids.length) { flash('Seleziona prima le foto nella griglia'); return; }
      session.commit(function (pp) { pp.photos.forEach(function (ph) { if (gridSel[ph.id]) ph.chapter = id || null; }); });
    }

    var cropItem = cropId ? spread.items.filter(function (x) { return x.id === cropId; })[0] : null;
    var cropC = cropItem ? cropState(cropItem) : null;
    useEffect(function () {
      if (session.saveState === 'error' && session.saveError && !session.saveErrorShown) {
        session.saveErrorShown = true; var e = session.saveError;
        setReport({ warn: true, title: 'Il progetto non si salva su «' + session.service.name + '»', lines: [Store.explain(e), 'Finché non si risolve, le modifiche restano solo in questa finestra: non chiuderla.'], detail: (e.name || '') + ': ' + (e.message || e) });
      }
      if (session.saveState === 'saved') session.saveErrorShown = false;
    });
    var saveLabel = { saved: 'salvato', dirty: 'modifiche…', saving: 'salvataggio…', error: 'ERRORE di salvataggio' }[session.saveState];
    var problems = session.problemSources();
    var readFailN = Object.keys(session.readFails || {}).length, readFailWhy = '';
    if (readFailN) { var cnt = {}; Object.keys(session.readFails).forEach(function (k) { var w = session.readFails[k].why; cnt[w] = (cnt[w] || 0) + 1; }); readFailWhy = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0]; }
    var shown = preview ? preview.spread : spread;

    // ---------- pannello libreria (nella finestra principale o in una finestra separata) ----------
    var libraryPanel = function (inWin) {
      var pw = function () { return inWin ? libWin.current : null; };
      var selCount = Object.keys(gridSel).length;
      return html`
      <div class=${cls('photos', inWin && 'inwin')} style=${{ '--tile': tileSize + 'px' }} onDragOver=${gridDragOver} onDrop=${gridDrop}>
        ${inWin ? null : html`<div class="resizer" onPointerDown=${startResize} title="Trascina per ridimensionare"></div>`}
        <div class="photos-bar">
          <div class="seg">
            <button class=${filt.use === 'all' ? 'on' : ''} onClick=${function () { setFilt(Object.assign({}, filt, { use: 'all' })); }}>Tutte ${p.photos.length}</button>
            <button class=${filt.use === 'unused' ? 'on' : ''} onClick=${function () { setFilt(Object.assign({}, filt, { use: 'unused' })); }}>Non usate ${p.photos.length - usedN}</button>
            <button class=${filt.use === 'used' ? 'on' : ''} onClick=${function () { setFilt(Object.assign({}, filt, { use: 'used' })); }}>Usate ${usedN}</button>
          </div>
          ${p.useChapters ? html`<div class="chips">
            <button class=${cls('chip', filt.chapter === 'all' && 'on')} onClick=${function () { setFilt(Object.assign({}, filt, { chapter: 'all' })); }}>Tutti</button>
            ${p.chapters.map(function (c) { return html`<button key=${c.id} class=${cls('chip', filt.chapter === c.id && 'on')} onClick=${function () { setFilt(Object.assign({}, filt, { chapter: c.id })); }}><i style=${{ background: c.color }}></i>${c.name}</button>`; })}
            <button class="chip" onClick=${newChapter}>+ Capitolo</button>
            ${p.chapters.length ? html`<select class="chip" value="" onChange=${function (e) { assignChapter(e.target.value === '__none' ? null : e.target.value); e.target.value = ''; }}>
              <option value="">Sposta selezione in…</option>
              ${p.chapters.map(function (c) { return html`<option value=${c.id}>${c.name}</option>`; })}
              <option value="__none">Nessun capitolo</option>
            </select>` : null}
          </div>` : null}
          <span class="grow"></span>
          <select class="sel" value=${filt.orient} onChange=${function (e) { setFilt(Object.assign({}, filt, { orient: e.target.value })); }} aria-label="Orientamento">
            <option value="all">Tutti gli orientamenti</option><option value="h">Orizzontali</option><option value="v">Verticali</option>
          </select>
          <select class="sel" value=${filt.sort} onChange=${function (e) { setFilt(Object.assign({}, filt, { sort: e.target.value })); }} aria-label="Ordina">
            <option value="name">Nome file</option><option value="date">Data file</option>
          </select>
          <label class="zoomctl" title="Dimensione delle miniature">
            <span class="zi small" aria-hidden="true"></span>
            <input type="range" min="70" max="360" step="2" value=${tileSize} aria-label="Zoom delle miniature" onInput=${function (e) { setTileSize(+e.target.value); }} onDblClick=${function () { setTileSize(96); }} />
            <span class="zi big" aria-hidden="true"></span>
          </label>
          ${openChapter() ? html`<span class="intochap" title="Le foto importate ora vanno direttamente in questo capitolo"><i style=${{ background: openChapter().color }}></i>Importa in «${openChapter().name}»</span>` : null}
          <div class="importbtns">
            <button class="btn accent-outline" onClick=${function () { importPhotos(pw()); }} title="Importa tutte le foto di una cartella (con le sottocartelle)">Importa cartella</button>
            <button class="btn accent-outline" onClick=${function () { importSingles(pw()); }} title="Scegli una o più foto, file per file (Cmd o Maiusc per sceglierne più di una)">Importa foto singole</button>
          </div>
          ${inWin ? null : html`<button class="icon-btn dockbtn" aria-label=${dock === 'right' ? 'Sposta il pannello foto sotto' : 'Sposta il pannello foto a destra'}
            title=${dock === 'right' ? 'Sposta il pannello foto sotto' : 'Sposta il pannello foto a destra'}
            onClick=${function () { setDock(dock === 'right' ? 'bottom' : 'right'); }}><i class=${dock === 'right' ? 'to-bottom' : 'to-right'}></i></button>`}
          <button class=${cls('icon-btn winbtn', inWin && 'on')} aria-label=${inWin ? 'Riporta la libreria nella finestra principale' : 'Apri la libreria in una finestra separata'}
            title=${inWin ? 'Riporta la libreria nella finestra principale' : 'Apri la libreria in una finestra separata (es. su un secondo monitor)'}
            onClick=${function () { if (inWin) attachLibrary(); else detachLibrary(); }}><i></i></button>
        </div>
        <div class="libsel">
          <button class="btn small" title="Seleziona le copie doppie (stesso nome e dimensione, oppure stessa dimensione e data)" onClick=${selectDuplicates}>Trova doppioni</button>
          ${selCount ? html`<span class="muted small">${selCount} ${selCount === 1 ? 'foto selezionata' : 'foto selezionate'}</span>
            <button class="btn small danger" title="Toglie le foto selezionate dal progetto (i file restano sul disco) · Canc" onClick=${askRemovePhotos}>Togli dalla libreria</button>
            <button class="btn small" onClick=${function () { setGridSel({}); }}>Deseleziona</button>` : html`<span class="muted small">Clic, Maiusc+clic o Cmd+clic per selezionare</span>`}
        </div>
        ${removeAsk ? html`<div class="modal-bg" onClick=${function () { setRemoveAsk(null); }}>
          <div class="modal" onClick=${function (e) { e.stopPropagation(); }}>
            <div class="modal-head col"><h2>Togliere ${removeAsk.ids.length} ${removeAsk.ids.length === 1 ? 'foto' : 'foto'} dalla libreria?</h2></div>
            <div class="modal-sec">
              <p>I file sul disco non vengono cancellati: escono solo da questo progetto e si possono reimportare.</p>
              ${removeAsk.used ? html`<p class="warn">${removeAsk.used} ${removeAsk.used === 1 ? 'è già in una tavola e verrà tolta' : 'sono già nelle tavole e verranno tolte'} anche dall’impaginato.</p>` : null}
              <p class="muted small">Questa operazione non si annulla con Cmd+Z.</p>
            </div>
            <div class="modal-foot"><span class="grow"></span>
              <button class="btn" onClick=${function () { setRemoveAsk(null); }}>Annulla</button>
              ${removeAsk.used && removeAsk.used < removeAsk.ids.length ? html`<button class="btn" onClick=${function () { removePhotos(removeAsk.ids.filter(function (id) { return !used[id]; })); }}>Togli solo le non usate</button>` : null}
              <button class="btn primary danger-bg" onClick=${function () { removePhotos(removeAsk.ids); }}>Togli</button>
            </div>
          </div>
        </div>` : null}
        ${session.progress ? html`<div class="progress thin"><div style=${{ width: (session.progress.done / session.progress.total * 100) + '%' }}></div></div>` : null}
        ${!p.photos.length && !session.progress ? html`<div class="photos-empty"><p>Nessuna foto nel progetto.</p><div class="row"><button class="btn primary" onClick=${function () { importPhotos(pw()); }}>Importa cartella</button><button class="btn" onClick=${function () { importSingles(pw()); }}>Importa foto singole</button></div><span class="muted small">Una cartella intera o solo le foto che scegli, anche fuori da «${session.service.name}»</span></div>` : null}
        <${PhotoGrid} session=${session} api=${api} photos=${photos} used=${used} here=${here} sel=${gridSel} chapterColor=${chapterColor} sig=${gridSig + '|' + (tileHi ? session.thumbsVersion || 0 : '')} hi=${tileHi} />
      </div>`;
    };

    var rows = '52px ' + (report ? 'auto ' : '') + (problems.length ? 'auto ' : '') + (readFailN ? 'auto ' : '') + 'minmax(0, 1fr) 54px';
    var gridStyle = detached ? { gridTemplateRows: rows } : dock === 'right'
      ? { gridTemplateRows: rows, gridTemplateColumns: 'minmax(0, 1fr) ' + panelW + 'px' }
      : { gridTemplateRows: rows + ' ' + panelH + 'px' };
    return html`<div class=${cls('editor', dock === 'right' && !detached && 'dock-right', detached && 'detached')} style=${gridStyle}>
      <header class="topbar">
        <button class="linkbtn" onClick=${function () { session.save().then(props.onClose); }}>‹ Progetti</button>
        <div class="col">
          <strong class="pname" title="Clic per rinominare il progetto" onClick=${function () {
            var name = root.prompt('Nuovo nome del progetto', p.name);
            if (!name || !name.trim() || name.trim() === p.name) return;
            session.rename(name.trim()).then(function () { flash('Progetto rinominato'); }, function (e) { flash(e.message); });
          }}>${p.name}</strong>
          <span class="muted small"><button class="linkbtn fmtbtn" title="Cambia formato (ridimensiona il progetto)" onClick=${function () { setDialog('resize'); }}>${U.sizeLabel(p)} · ${p.measure === 'single' ? 'pagina singola' : 'tavola doppia'}</button> · ${p.spreads.length} fogli · ${usedN} di ${p.photos.length} foto usate · ${session.saveState === 'error' ? html`<button class="linkbtn warn" title="Perché non salva?" onClick=${function () { var e = session.saveError; setReport({ warn: true, title: 'Il progetto non si salva su «' + session.service.name + '»', lines: [Store.explain(e), 'Finché non si risolve, le modifiche restano solo in questa finestra: non chiuderla.'], detail: e ? (e.name || '') + ': ' + (e.message || e) : '' }); }}>${saveLabel} — perché?</button>` : html`<span>${saveLabel}</span>`}</span>
        </div>
        <span class="grow"></span>
        <button class="icon-btn" aria-label="Annulla" title="Annulla (⌘Z)" onClick=${function () { session.undo(); }}>↶</button>
        <button class="icon-btn" aria-label="Ripeti" title="Ripeti (⇧⌘Z)" onClick=${function () { session.redo(); }}>↷</button>
        ${detached ? html`<button class="btn small" title="La libreria è in una finestra separata: riportala qui" onClick=${attachLibrary}>Riaggancia libreria</button>` : null}
        <span class="grow"></span>
        ${session.progress ? html`<span class="muted small">${session.progress.label} ${session.progress.done}/${session.progress.total}</span>` : null}
        <button class="btn primary" onClick=${function () { setDialog('export'); }}>Esporta</button>
      </header>
      ${report ? html`<div class=${'impreport' + (report.warn ? ' warn' : '')} role="status">
        <div class="imp-body"><strong>${report.title}</strong>${report.lines.map(function (l, i) { return html`<span key=${i}>${l}</span>`; })}</div>
        <div class="imp-btns">${report.warn ? html`<button class="btn small" onClick=${copyReport} title="Copia i dettagli tecnici per mandarli a chi ti aiuta">Copia dettagli</button>` : null}
          <button class="icon-btn" aria-label="Chiudi" onClick=${function () { setReport(null); }}>×</button></div>
      </div>` : null}
      ${problems.length ? html`<div class="srcbar">${problems.map(function (s) {
        var st = session.srcState[s.id], locked = st === 'locked';
        return html`<span key=${s.id}>Cartella foto «${s.name}» ${locked ? 'da riattivare' : st === 'wrong' ? 'collegata, ma le foto del progetto non ci sono (cartella sbagliata?)' : 'non trovata'}</span><button class="btn small" onClick=${function () { fixSource(s); }}>${locked ? 'Riattiva' : 'Ricollega…'}</button>`;
      })}</div>` : null}
      ${readFailN ? html`<div class="srcbar">
        <span>${readFailN} ${readFailN === 1 ? 'foto non si legge' : 'foto non si leggono'} dal disco: si vede solo la miniatura (sgranata) e non si potranno esportare. ${readFailWhy}</span>
        <button class="btn small" onClick=${function () { session.retryReads(); }}>Riprova</button>
        <button class="btn small" onClick=${function () { var f = session.readFails || {}; setReport({ warn: true, title: readFailN + ' foto non leggibili', lines: [readFailWhy], detail: Object.keys(f).map(function (k) { return f[k].name + ' — ' + f[k].err + ' — ' + f[k].why; }).join('\n') }); }}>Dettagli</button>
      </div>` : null}

      <div class="workarea">
        <div class="tools">
          ${spread.split ? html`<div class="pageflag">${activeSide === 'L' ? 'Pagina sinistra' : 'Pagina destra'}</div>` : null}
          <${Slider} label="Spacco" value=${style.gap} max=${3} step=${0.05} onStart=${styleStart} onLive=${function (v) { styleLive('gap', v); }} onEnd=${styleEnd} onCommit=${function (v) { setStyle('gap', v); }} />
          <${Slider} label=${style.mode === 'fill' ? 'Margine esterno' : 'Margine'} value=${style[marginKey] || 0} max=${6} step=${0.05} onStart=${styleStart} onLive=${function (v) { styleLive(marginKey, v); }} onEnd=${styleEnd} onCommit=${function (v) { setStyle(marginKey, v); }} />
          <${Slider} label="Bordi" value=${style.border} max=${2} step=${0.05} onStart=${styleStart} onLive=${function (v) { styleLive('border', v); }} onEnd=${styleEnd} onCommit=${function (v) { setStyle('border', v); }} />
          <label class="tool color-tool" title="Colore dei bordi"><span>Colore bordi</span><input type="color" value=${style.borderColor || '#ffffff'} onChange=${function (e) { setStyle('borderColor', e.target.value); }} /></label>
          <div class="tool-row">
            <button class=${cls('tool', style.mode === 'fill' && 'on')} onClick=${toggleMode} title="Pagina intera (W)"><span>Modalità</span><strong>${style.mode === 'fill' ? 'Intera' : 'Formato'}</strong></button>
            <button class=${cls('tool', spread.split && 'on')} onClick=${toggleSplit} title="Dividi le pagine (D)"><span>Dividi</span><strong>${spread.split ? 'Sì' : 'No'}</strong></button>
          </div>
          <button class=${cls('tool', addText && 'on')} onClick=${function () { setAddText(!addText); setSelIds([]); setTextSel(null); }} title="Aggiungi un testo: poi clic sulla tavola dove metterlo (T)"><span>Testo</span><strong>T  Aggiungi</strong></button>
          <button class=${cls('tool wide pro-tool', spread.free && 'on')} onClick=${function () { openPro(); }} title="Modalità professionale: foto libere sulla tavola, con calamita, righelli e misure (P)"><span>Modalità</span><strong>${spread.free ? '✦ Professionale' : 'Professionale'}</strong></button>
          <div class="tool-row">
            <button class="tool" onClick=${addSpread} title="Aggiungi un foglio subito dopo questo (N)"><span>Foglio</span><strong>+ Nuovo</strong></button>
            <button class="tool" onClick=${swapPages} title="Inverti le due pagine: la sinistra va a destra e viceversa (I)"><span>Pagine</span><strong>⇄ Inverti</strong></button>
          </div>
          <label class="tool"><span>Allinea</span>
            <select value=${style.align} onChange=${function (e) { setStyle('align', e.target.value); }}>
              ${ALIGNS.map(function (a) { return html`<option value=${a[0]}>${a[1]}</option>`; })}
            </select>
          </label>
          <div class="tool-row">
            <button class="tool" onClick=${shuffle} title="Mescola l'ordine"><span>Mescola</span><strong>↻</strong></button>
            <button class=${cls('tool', selList.length && selList.every(function (it) { return it.bw; }) && 'on')} onClick=${toggleBW} title="Bianco e nero (foto selezionate o tutta la tavola)"><span>B/N</span><strong>${selList.length ? (selList.every(function (it) { return it.bw; }) ? 'Sì' : 'No') : 'Tav.'}</strong></button>
          </div>
          <button class=${cls('tool', p.safety.enabled && p.safety.show && 'on')} onClick=${toggleGuides} title="Margini di sicurezza (G)"><span>Guide</span><strong>${p.safety.enabled && p.safety.show ? 'On' : 'Off'}</strong></button>
          <button class="tool mini" onClick=${applyAll} title="Copia spacco, margine, bordi, modalità e allineamento su tutte le tavole">Applica a tutte</button>
        </div>

        <div class="stage" ref=${stageRef} onPointerDown=${stageDown} onClick=${function () { if (marqueeMoved.current) { marqueeMoved.current = false; return; } if (cropId) endCrop(); if (adjIds) endAdj(); setTextSel(null); setAddText(false); setSelectedId(null); }}>
          <div ref=${spreadRef} style=${{ position: 'relative' }} onClick=${function (e) { e.stopPropagation(); }}>
            <${SpreadView} session=${session} spread=${shown} lay=${preview ? null : lay} scale=${scale} interactive=${!preview} hires=${true} className=${cls(preview || drag ? 'previewing' : '', addText && 'addtext')}
              selectedIds=${selIds} cropId=${cropId} guides=${p.safety.show} highlight=${preview ? preview.touched : null} live=${live}
              emptyText="Trascina qui le foto (o doppio clic su una foto)"
              onDragOver=${onDragOver} onDragLeave=${function (e) { if (!e.currentTarget.contains(e.relatedTarget)) { cancelPend(); setPreview(null); setHover(null); } }} onDrop=${onDrop}
              onDragEnd=${function () { cancelPend(); setPreview(null); setHover(null); }}
              onItemClick=${function (it, e) {
                if (addText) { newText(pointToCm(e)); return; }
                if (textSel) setTextSel(null);
                if (cropId && it.id !== cropId) endCrop();
                if (adjIds && adjIds.indexOf(it.id) < 0) endAdj();
                lastArea.current = 'stage';
                if (e && (e.shiftKey || e.metaKey)) setSelIds(selIds.indexOf(it.id) >= 0 ? selIds.filter(function (x) { return x !== it.id; }) : selIds.concat([it.id]));
                else setSelectedId(it.id);
                if (spread.split) setActiveSide(it.side === 'R' ? 'R' : 'L');
              }}
              onItemDbl=${startCrop}
              onDividerDown=${onDividerDown} onDividerReset=${onDividerReset}
              onBgClick=${function (e) { if (marqueeMoved.current) { marqueeMoved.current = false; return; } if (addText) { newText(pointToCm(e)); return; } if (textSel) setTextSel(null); if (cropId) { endCrop(); return; } if (adjIds) { endAdj(); return; } setSelectedId(null); if (spread.split) { var pt = pointToCm(e); setActiveSide(pt.x < size.w / 2 ? 'L' : 'R'); } }}
              onCropDown=${onCropDown} onCropWheel=${onCropWheel} onCropCorner=${onCropCorner} onCropSide=${onCropSide} cropRect=${cropRect}
              textSel=${textSel} textEdit=${textEdit} textSelectAll=${false}
              onTextDown=${preview ? null : textDown} onTextEdit=${startTextEdit} onTextResize=${textResize} onTextInput=${textInput} onTextEndEdit=${endTextEdit} />
            ${dropHint()}
          </div>
          ${selText && !cropItem ? (function () {
              var t = selText, f = TextLayer.fontOf(t);
              function tg(k, label, title) { return html`<button class=${cls('tb', t[k] && 'on')} title=${title} onClick=${function () { setTextProp(k, !t[k]); }}>${label}</button>`; }
              function al(v, label, title) { return html`<button class=${cls('tb', (t.align || 'center') === v && 'on')} title=${title} onClick=${function () { setTextProp('align', v); }}>${label}</button>`; }
              function rng(k, label, min, max, step, val, fmtv, title) {
                return html`<label class="adjctl" title=${title}><span>${label}</span>
                  <input type="range" min=${min} max=${max} step=${step} value=${val} aria-label=${label}
                    onPointerDown=${function () { setTextProp(k, val, 'start'); }} onInput=${function (e) { setTextProp(k, +e.target.value, 'live'); }} onChange=${function () { setTextProp(k, t[k], 'end'); }} />
                  <b>${fmtv}</b></label>`;
              }
              var atTop = (t.y + TextLayer.measure(t, scale).h / scale / 2) > size.h / 2;   // la barra non copre il testo
              return html`<div class=${cls('floatbar textbar', atTop && 'top')} onClick=${function (e) { e.stopPropagation(); }} onPointerDown=${function (e) { e.stopPropagation(); }}>
                <div class="fontsel">
                  <button class="btn small fontbtn" style=${{ fontFamily: '"' + f.family + '", serif' }} onClick=${function () { TextLayer.ensureAll(); setFontPick(!fontPick); }} title="Carattere">${f.name} ▾</button>
                  ${fontPick ? html`<div class="fontlist">${['Classico', 'Corsivo', 'Moderno', 'Particolare'].map(function (cat) {
                    return html`<div key=${cat}><div class="fcat">${cat}</div>${TextLayer.FONTS.filter(function (x) { return x.cat === cat; }).map(function (x) {
                      return html`<button key=${x.id} class=${cls('fitem', x.id === t.font && 'on')} style=${{ fontFamily: '"' + x.family + '", serif' }}
                        onClick=${function () { setTextProp('font', x.id); setFontPick(false); }}>${x.name}</button>`;
                    })}</div>`;
                  })}</div>` : null}
                </div>
                <div class="sizectl" title="Dimensione in punti">
                  <button class="tb" onClick=${function () { setTextProp('size', Math.max(6, (t.size || 24) - 2)); }}>−</button>
                  <input type="text" inputmode="numeric" value=${t.size} aria-label="Dimensione del testo"
                    onChange=${function (e) { var v = Math.round(num(e.target.value)); if (v >= 4 && v <= 400) setTextProp('size', v); }} /><span class="u">pt</span>
                  <button class="tb" onClick=${function () { setTextProp('size', Math.min(400, (t.size || 24) + 2)); }}>+</button>
                </div>
                <div class="tbgroup">${tg('bold', html`<b>G</b>`, 'Grassetto (⌘B)')}${tg('italic', html`<i>C</i>`, 'Corsivo (⌘I)')}${tg('caps', 'AA', 'Tutto maiuscolo')}</div>
                <div class="tbgroup">${al('left', '⇤', 'Allinea a sinistra')}${al('center', '↔', 'Centra')}${al('right', '⇥', 'Allinea a destra')}</div>
                ${rng('ls', 'Spaziatura', -100, 600, 10, t.ls || 0, String(t.ls || 0), 'Spazio fra le lettere (millesimi di em)')}
                ${rng('lh', 'Interlinea', 0.7, 3, 0.05, t.lh || 1.2, fmt(t.lh || 1.2), 'Distanza fra le righe')}
                <div class="tbgroup colors" title="Colore">
                  ${['#222222', '#ffffff', '#8a8a8a', '#b08d57'].map(function (c) { return html`<button key=${c} class=${cls('sw', (t.color || '').toLowerCase() === c && 'on')} style=${{ background: c }} onClick=${function () { setTextProp('color', c); }}></button>`; })}
                  <input type="color" value=${t.color || '#222222'} aria-label="Altro colore" onChange=${function (e) { setTextProp('color', e.target.value); }} />
                </div>
                <button class="btn small" title="Scrivi (Invio o doppio clic)" onClick=${function () { startTextEdit(t); }}>Scrivi</button>
                <button class="btn small danger" onClick=${removeText}>Elimina</button>
              </div>`;
            })()
          : cropItem ? html`<div class="floatbar" onClick=${function (e) { e.stopPropagation(); }}>
              <span class="muted small hint">Angoli o lati: ritaglia · dentro: sposta</span>
              <label class="row small">Zoom <input type="range" min="1" max="5" step="0.01" value=${cropC.z} onPointerDown=${function () { setLive(true); }} onPointerUp=${function () { setLive(false); }} onInput=${function (e) { setCrop('z', +e.target.value); }} /></label>
              <label class="row small">Raddrizza <input type="range" min="-15" max="15" step="0.1" value=${cropC.r} onPointerDown=${function () { setLive(true); }} onPointerUp=${function () { setLive(false); }} onInput=${function (e) { setCrop('r', +e.target.value); }} onDblClick=${function () { setCrop('r', 0); }} /><span class="deg">${fmt(cropC.r)}°</span></label>
              <button class="btn small" onClick=${resetCrop}>Ripristina</button>
              <button class="btn primary small" onClick=${endCrop}>OK</button>
            </div>`
          : adjIds && adjItems().length ? (function () {
              var a0 = Object.assign({ l: 0, c: 0, t: 0, n: 0 }, adjItems()[0].adj || {});
              function sl(k, label, cls2, title) {
                return html`<label class="adjctl" title=${title}><span>${label}</span>
                  <input type="range" class=${cls2} min="-100" max="100" step="1" value=${a0[k]} aria-label=${label}
                    onInput=${function (e) { setAdj(k, +e.target.value); }} onDblClick=${function () { setAdj(k, 0); }} />
                  <b>${a0[k] > 0 ? '+' + a0[k] : a0[k]}</b></label>`;
              }
              return html`<div class="floatbar adjbar" onClick=${function (e) { e.stopPropagation(); }}>
                ${adjIds.length > 1 ? html`<span class="muted small hint">${adjIds.length} foto</span>` : null}
                ${sl('l', 'Esposizione', 'r-lum', 'Come l’esposizione in macchina: ±1,5 stop, le luci si chiudono morbide (doppio clic = 0)')}
                ${sl('c', 'Contrasto', 'r-con', 'Più o meno differenza fra luci e ombre, il grigio medio resta fermo (doppio clic = 0)')}
                ${sl('t', 'Temperatura', 'r-temp', 'Più fredda (blu) o più calda (giallo) · doppio clic = 0')}
                ${sl('n', 'Tinta', 'r-tint', 'Verso il verde o verso il magenta · doppio clic = 0')}
                <span class="tbgroup">
                  <button class=${cls('tb', adjItems().every(function (it) { return it.fh; }) && 'on')} title="Specchia: destra e sinistra invertite" onClick=${function () { toggleFlip('fh'); }}>⇋ Specchia</button>
                  <button class=${cls('tb', adjItems().every(function (it) { return it.fv; }) && 'on')} title="Capovolgi: sotto sopra" onClick=${function () { toggleFlip('fv'); }}>⇵ Capovolgi</button>
                </span>
                <button class="btn small" onClick=${resetAdj}>Ripristina</button>
                <button class="btn small" title="Stesse regolazioni a tutte le foto della tavola" onClick=${adjToSpread}>Tutta la tavola</button>
                <button class="btn primary small" onClick=${endAdj}>OK</button>
              </div>`;
            })()
          : selItem ? html`<div class="floatbar" onClick=${function (e) { e.stopPropagation(); }}>
              <button class="btn small" onClick=${function () { startCrop(selItem); }}>Ritaglia</button>
              <button class=${cls('btn small', (Exporter.hasAdj(selItem.adj) || selItem.fh || selItem.fv) && 'adj-on')} title="Esposizione, contrasto, bilanciamento del bianco, tinta, specchia e capovolgi" onClick=${startAdj}>Regola</button>
              <button class=${cls('btn small', session.byId[selItem.pid] && session.byId[selItem.pid].erase && 'adj-on')} title="Togli un elemento di disturbo dalla foto (vale ovunque la foto compare)" onClick=${function () { setEraseFor(selItem.pid); }}>Rimuovi oggetti</button>
              <button class="btn small" onClick=${toggleBW}>${selItem.bw ? 'Colore' : 'B/N'}</button>
              <button class="btn small" title="Copia (⌘C)" onClick=${function () { copySel(false); }}>Copia</button>
              <button class="btn small" title="Taglia (⌘X)" onClick=${function () { copySel(true); }}>Taglia</button>
              <button class="btn small danger" onClick=${removeSelected}>Rimuovi</button>
            </div>`
          : selList.length > 1 ? html`<div class="floatbar" onClick=${function (e) { e.stopPropagation(); }}>
              <span class="muted small hint">${selList.length} foto selezionate</span>
              <button class="btn small" title="Stesse regolazioni a tutte le foto selezionate" onClick=${startAdj}>Regola</button>
              <button class="btn small" onClick=${toggleBW}>${selList.every(function (it) { return it.bw; }) ? 'Colore' : 'B/N'}</button>
              <button class="btn small" title="Copia (⌘C)" onClick=${function () { copySel(false); }}>Copia</button>
              <button class="btn small" title="Taglia (⌘X)" onClick=${function () { copySel(true); }}>Taglia</button>
              <button class="btn small danger" onClick=${removeSelected}>Rimuovi</button>
            </div>`
          : clip.current && !preview ? html`<div class="floatbar" onClick=${function (e) { e.stopPropagation(); }}>
              <button class="btn small" title="Incolla (⌘V)" onClick=${paste}>Incolla ${clip.current.items.length} ${clip.current.items.length === 1 ? 'foto' : 'foto'}</button>
              <button class="icon-btn small-x" aria-label="Svuota appunti" title="Svuota appunti" onClick=${function () { clip.current = null; setClipV(function (v) { return v + 1; }); }}>×</button>
            </div>` : null}
          ${marquee ? html`<div class="marquee" style=${{ left: marquee.left + 'px', top: marquee.top + 'px', width: marquee.width + 'px', height: marquee.height + 'px' }}></div>` : null}
        </div>

        <div class="rtools">
          <button class="tool sq" aria-label="Combinazione precedente" title="Combinazione precedente (↑)" onClick=${function () { combo(-1); }}>↑</button>
          <div class="counter">${region.free ? html`<strong title="Tavola in modalità professionale: resta così finché non la modifichi in automatico">✦</strong><span>pro</span>` : region.custom ? html`<strong>✎</strong><span>manuale</span>` : html`<strong>${region.index + 1}</strong><span>di ${region.count}</span>`}</div>
          <button class="tool sq" aria-label="Combinazione successiva" title="Combinazione successiva (↓)" onClick=${function () { combo(1); }}>↓</button>
          <button class="tool sq accent" aria-label="Tutte le combinazioni" title="Tutte le combinazioni" onClick=${function () { if (spread.eng !== 4 && spread.items.length) session.commit(function () { upgradeEng(spread, size, arOf); }); setDialog('combos'); }}>⊞</button>
          <button class="tool sq danger" aria-label="Elimina tavola" title="Elimina tavola" onClick=${deleteSpread}>✕</button>
        </div>
      </div>

      <div class=${cls('strip', stripDrag && 'dragging')} ref=${stripRef}>
        ${p.spreads.map(function (sp, i) {
          var mark = !stripDrag ? '' : (i === stripDrag.from ? 'moving' : '') +
            (stripDrag.slot === i && i !== stripDrag.from && i !== stripDrag.from + 1 ? ' ins-before' : '') +
            (stripDrag.slot === p.spreads.length && i === p.spreads.length - 1 && i !== stripDrag.from ? ' ins-after' : '');
          return html`<${StripItem} key=${sp.id} session=${session} spread=${sp} index=${i} on=${i === ci} mark=${mark}
            sig=${JSON.stringify(sp) + (i === ci ? '*' : '') + i + '|' + mark + '|' + (session.thumbsVersion || 0) + '|' + Object.keys(session.thumbs).length}
            onPointerDown=${function (e) { stripDown(i, e); }}
            onClick=${function () { if (stripMoved.current) { stripMoved.current = false; return; } goSpread(i); }} />`;
        })}
        <button class="addbtn" aria-label="Aggiungi foglio" title="Aggiungi un foglio dopo quello aperto (N)" onClick=${addSpread}>+</button>
        <span class="grow"></span>
        <span class="muted small keys">Tavola ${ci + 1} di ${p.spreads.length} · <b>W</b> intera · <b>D</b> dividi · <b>↑↓</b> combinazioni · <b>+ −</b> margine · <b>←→</b> tavole</span>
      </div>

      ${detached ? null : libraryPanel(false)}

      ${msg ? html`<div class="toast">${msg}</div>` : null}
      ${look && session.byId[look] ? (function () {
        var ph = session.byId[look], i = photos.findIndex(function (x) { return x.id === look; }), u = used[look] || 0;
        var src = session.previews[look] || session.thumbs[look];
        return html`<div class="lookbox" onClick=${function () { setLook(null); }}>
          <div class="look-img">
            ${src ? html`<img src=${src} draggable=${false} alt=${ph.name} onClick=${function (e) { e.stopPropagation(); }} />` : html`<span class="ph-wait"></span>`}
          </div>
          <div class="look-bar" onClick=${function (e) { e.stopPropagation(); }}>
            <button class="icon-btn" aria-label="Foto precedente" title="Precedente (←)" disabled=${i <= 0} onClick=${function () { lookStep(-1); }}>‹</button>
            <span class="look-name">${ph.name}</span>
            <span class="muted small">${i >= 0 ? (i + 1) + ' di ' + photos.length : ''}${ph.w ? ' · ' + ph.w + ' × ' + ph.h + ' px' : ''}${u ? (u > 1 ? ' · usata ' + u + ' volte' : ' · già usata') : ' · non usata'}</span>
            <button class="btn small primary" title="Aggiungi alla tavola (Invio)" onClick=${lookAdd}>Aggiungi alla tavola</button>
            <button class="icon-btn" aria-label="Foto successiva" title="Successiva (→)" disabled=${i < 0 || i >= photos.length - 1} onClick=${function () { lookStep(1); }}>›</button>
            <button class="icon-btn" aria-label="Chiudi anteprima" title="Chiudi (spazio o Esc)" onClick=${function () { setLook(null); }}>×</button>
          </div>
        </div>`;
      })() : null}
      ${proOpen ? html`<${ProEditor} session=${session} spread=${spread} index=${ci} onClose=${function (saved) { setProOpen(false); if (saved) flash('Tavola salvata in modalità professionale: resta così finché non la modifichi in automatico'); }} />` : null}
      ${eraseFor && session.byId[eraseFor] ? html`<${EraseEditor} session=${session} ph=${session.byId[eraseFor]} onClose=${function () { setEraseFor(null); }} />` : null}
      ${askDir ? html`<div class="modal-bg" onClick=${function () { askDir.resolve(null); setAskDir(null); }}>
        <div class="modal askdir" onClick=${function (e) { e.stopPropagation(); }}>
          <div class="modal-head col"><h2>Conferma la cartella delle foto</h2></div>
          <div class="modal-sec"><p>${askDir.n === 1 ? '«' + askDir.fh.name + '» non si trova' : 'Le ' + askDir.n + ' foto scelte non si trovano'} nella cartella del servizio né in un archivio collegato.</p>
            <p class="muted small">Si apre la cartella che ${askDir.n === 1 ? 'la' : 'le'} contiene: premi «Seleziona». Così il progetto le ritrova anche quando lo riapri. Vengono importate solo le foto che hai scelto.</p></div>
          <div class="modal-foot"><span class="grow"></span>
            <button class="btn" onClick=${function () { askDir.resolve(null); setAskDir(null); }}>Annulla</button>
            <button class="btn primary" onClick=${confirmDir}>Conferma cartella…</button></div>
        </div>
      </div>` : null}
      ${dialog === 'export' ? html`<${ExportDialog} session=${session} onClose=${function () { setDialog(null); }} />` : null}
      ${dialog === 'resize' ? html`<${ResizeDialog} proj=${p} allowCopy=${false} onCancel=${function () { setDialog(null); }}
        onApply=${function (o) { session.commit(function (pp) { U.resizeProject(pp, o); }); setDialog(null); setCropId(null); setTextSel(null); setSelIds([]); flash('Nuovo formato: ' + U.sizeLabel(p) + ' (⌘Z per tornare indietro)'); }} />` : null}
      ${dialog === 'combos' ? html`<${CombosDialog} session=${session} spread=${spread} regionKey=${regionKey} count=${region.count} index=${region.index} custom=${region.custom}
          onPick=${function (k) { session.commit(function () { spread[treeKey] = null; spread[comboKey] = k; }); setDialog(null); }} onClose=${function () { setDialog(null); }} />` : null}
    </div>`;
  }

  // ======================================================================
  function App() {
    var vs = useState({ view: 'list' }), v = vs[0], setV = vs[1];
    if (!Store.supported()) {
      var ua = navigator.userAgent, why;
      var touch = /iPad|iPhone|Android/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
      if (touch) why = 'Su iPad, iPhone e telefoni Android i browser non possono lavorare con le cartelle: l’impaginatore funziona solo su computer (Mac o Windows).';
      else if (navigator.brave) why = 'Brave blocca l’accesso alle cartelle. Usa Google Chrome, oppure in Brave apri brave://flags, cerca «File System Access API», mettilo su Enabled e riavvia.';
      else if (/Firefox\//.test(ua)) why = 'Firefox non permette ai siti di lavorare con le cartelle del computer.';
      else if (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) why = 'Safari non permette ai siti di lavorare con le cartelle del Mac.';
      else if (!root.isSecureContext) why = 'La pagina è aperta da un indirizzo non sicuro: aprila da https://giuseppecappellino.github.io/CAP-ALBUM/';
      else why = 'Questo browser (o questa versione) non permette di lavorare con le cartelle del computer. Aggiorna Chrome all’ultima versione.';
      return html`<div class="unsupported"><h1>Apri l’impaginatore con Google Chrome</h1><p>${why}</p>
        <p>Indirizzo: <b>https://giuseppecappellino.github.io/CAP-ALBUM/</b> — poi menu ⋮ › Trasmetti, salva e condividi › Installa pagina come app.</p>
        <p class="muted small">Funziona con Google Chrome o Microsoft Edge aggiornati, su Mac e Windows.</p></div>`;
    }
    if (v.view === 'editor') return html`<${Editor} session=${v.session} key=${v.session.entryId} onClose=${function () { setV({ view: 'list' }); }} />`;
    return html`<div>
      <${ProjectList} onOpen=${function (s) { setV({ view: 'editor', session: s }); }} onNew=${function () { setV({ view: 'list', creating: true }); }} />
      ${v.creating ? html`<${NewProject} onCancel=${function () { setV({ view: 'list' }); }} onCreated=${function (s) { setV({ view: 'editor', session: s }); }} />` : null}
    </div>`;
  }

  render(html`<${App} />`, document.getElementById('app'));
})(this);
