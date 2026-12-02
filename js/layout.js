/*
 * Motore di impaginazione (v0.2). Tutte le misure sono in centimetri.
 *
 * Una composizione e' un albero: foglie = foto, nodi 'h' = foto affiancate
 * (stessa altezza), nodi 'v' = foto impilate (stessa larghezza).
 * Ogni nodo ha una relazione lineare  larghezza = p * altezza + q
 * (q tiene conto degli spazi fissi), cosi' in modalita' "formato" le foto
 * non vengono mai ritagliate.
 * Un nodo con pesi (w) e' stato modificato a mano trascinando un bordo:
 * i suoi figli riempiono le celle in proporzione ai pesi (con ritaglio).
 */
(function (root) {
  'use strict';

  var MAX_GROUPS = 4, MEMO_CAP = 260, MAX_COMBOS = 60;

  function other(o) { return o === 'h' ? 'v' : 'h'; }

  function compositions(n, maxK) {
    var out = [];
    function rec(rest, parts) {
      if (rest === 0) { if (parts.length >= 2) out.push(parts.slice()); return; }
      if (parts.length >= maxK) return;
      for (var s = 1; s <= rest; s++) { parts.push(s); rec(rest - s, parts); parts.pop(); }
    }
    rec(n, []);
    out.sort(function (a, b) { return spreadOf(a) - spreadOf(b); });
    return out;
  }
  function spreadOf(parts) {
    var m = 0, i; for (i = 0; i < parts.length; i++) m += parts[i];
    m /= parts.length;
    var v = 0; for (i = 0; i < parts.length; i++) v += (parts[i] - m) * (parts[i] - m);
    return v / parts.length + parts.length * 0.01;
  }

  function generator() {
    var memo = {};
    function gen(i, j, o, d) {
      var n = j - i;
      if (n === 1) return [{ t: 'leaf', i: i }];
      var key = i + ',' + j + ',' + o + ',' + d;
      if (memo[key]) return memo[key];
      var res = [], comps = compositions(n, Math.min(n, MAX_GROUPS));
      for (var c = 0; c < comps.length && res.length < MEMO_CAP; c++) {
        var parts = comps[c], options = [], ok = true, start = i;
        for (var g = 0; g < parts.length; g++) {
          var s = parts[g];
          if (s === 1) options.push([{ t: 'leaf', i: start }]);
          else if (d > 0) {
            var sub = gen(start, start + s, other(o), d - 1);
            if (!sub.length) { ok = false; break; }
            options.push(sub);
          } else { ok = false; break; }
          start += s;
        }
        if (!ok) continue;
        var acc = [[]];
        for (var k = 0; k < options.length; k++) {
          var next = [];
          outer: for (var a = 0; a < acc.length; a++) {
            for (var b = 0; b < options[k].length; b++) {
              next.push(acc[a].concat([options[k][b]]));
              if (next.length > MEMO_CAP) break outer;
            }
          }
          acc = next;
        }
        for (var z = 0; z < acc.length && res.length < MEMO_CAP; z++) res.push({ t: o, c: acc[z] });
      }
      memo[key] = res;
      return res;
    }
    return gen;
  }

  // ---------- posizionamento di un albero qualsiasi ----------
  // opts: { W, H, gap, mode, align, ar(leaf) }
  function placeTree(tree, opts) {
    var gap = opts.gap, lins = new Map();
    function lin(node) {
      var r;
      if (node.t === 'leaf') r = { p: opts.ar(node) || 1.5, q: 0 };
      else if (node.t === 'h' || node.t === 'pages') {
        var p = 0, q = (node.c.length - 1) * gap;
        node.c.forEach(function (c) { var l = lin(c); p += l.p; q += l.q; });
        r = { p: p, q: q };
      } else {
        var S = 0, T = 0;
        node.c.forEach(function (c) { var l = lin(c); S += 1 / l.p; T += l.q / l.p; });
        r = { p: 1 / S, q: (T - (node.c.length - 1) * gap) / S };
      }
      lins.set(node, r);
      return r;
    }
    var rects = [], dividers = [];
    function place(node, x, y, w, h, fill, path) {
      if (node.t === 'leaf') { rects.push({ leaf: node, x: x, y: y, w: w, h: h }); return; }
      var n = node.c.length, sizes = [], k;
      var horiz = node.t !== 'v';
      if (fill || node.w) {
        var avail = (horiz ? w : h) - (n - 1) * gap, wts = [], sum = 0;
        for (k = 0; k < n; k++) {
          var l = lins.get(node.c[k]);
          var wt = node.w && node.w[k] > 0 ? node.w[k] : Math.max(0.01, horiz ? l.p * h + l.q : (w - l.q) / l.p);
          wts.push(wt); sum += wt;
        }
        for (k = 0; k < n; k++) sizes.push(wts[k] / sum * avail);
      } else {
        for (k = 0; k < n; k++) {
          var ll = lins.get(node.c[k]);
          sizes.push(horiz ? ll.p * h + ll.q : (w - ll.q) / ll.p);
        }
      }
      var childFill = fill || !!node.w, pos = horiz ? x : y;
      for (k = 0; k < n; k++) {
        if (horiz) place(node.c[k], pos, y, sizes[k], h, childFill, path.concat([k]));
        else place(node.c[k], x, pos, w, sizes[k], childFill, path.concat([k]));
        pos += sizes[k];
        if (k < n - 1) {
          dividers.push(horiz
            ? { path: path, k: k, axis: 'h', x: pos, y: y, w: gap, h: h, sizes: sizes.slice() }
            : { path: path, k: k, axis: 'v', x: x, y: pos, w: w, h: gap, sizes: sizes.slice() });
        }
        pos += gap;
      }
    }
    var W = opts.W, H = opts.H;
    // Due pagine composte ognuna per conto suo (nodo 'pages' in cima): ogni pagina
    // ha il suo riquadro e le foto non attraversano la piega.
    if (tree.t === 'pages' && tree.c.length === 2 && opts.fold != null) {
      var g2 = (opts.foldGap != null ? opts.foldGap : gap) / 2;
      var boxes = [[0, Math.max(0.5, opts.fold - g2)], [opts.fold + g2, Math.max(0.5, W - opts.fold - g2)]];
      var bx = { x: W, y: H, x2: 0, y2: 0 }, Hp = H;
      if (tree.eq) {   // stessa altezza per i due blocchi: la piu' bassa delle due
        Hp = Math.min.apply(null, tree.c.map(function (child, k) { return placeTree(child, Object.assign({}, opts, { W: boxes[k][1], fold: null })).box.h; }));
      }
      var oy0 = tree.eq ? (opts.align === 'top' ? 0 : opts.align === 'bottom' ? H - Hp : (H - Hp) / 2) : 0;
      tree.c.forEach(function (child, k) {
        var sub = placeTree(child, Object.assign({}, opts, { W: boxes[k][1], H: Hp, fold: null }));
        if (oy0) { sub.rects.forEach(function (r) { r.y += oy0; }); sub.dividers.forEach(function (d) { d.y += oy0; }); }
        sub.rects.forEach(function (r) { r.x += boxes[k][0]; rects.push(r); bx.x = Math.min(bx.x, r.x); bx.y = Math.min(bx.y, r.y); bx.x2 = Math.max(bx.x2, r.x + r.w); bx.y2 = Math.max(bx.y2, r.y + r.h); });
        sub.dividers.forEach(function (d) { d.x += boxes[k][0]; d.path = [k].concat(d.path); dividers.push(d); });
      });
      return { rects: rects, dividers: dividers, box: { x: bx.x, y: bx.y, w: bx.x2 - bx.x, h: bx.y2 - bx.y } };
    }
    var L = lin(tree);
    if (opts.mode === 'fill') {
      place(tree, 0, 0, W, H, true, []);
      return { rects: rects, dividers: dividers, box: { x: 0, y: 0, w: W, h: H } };
    }
    var h = Math.min(H, (W - L.q) / L.p), w = L.p * h + L.q;
    if (!(h > 0) || !(w > 0)) { h = H; w = W; }
    var ox = (W - w) / 2, oy = (H - h) / 2;
    if (opts.align === 'left') ox = 0;
    if (opts.align === 'right') ox = W - w;
    if (opts.align === 'top') oy = 0;
    if (opts.align === 'bottom') oy = H - h;
    place(tree, ox, oy, w, h, false, []);
    return { rects: rects, dividers: dividers, box: { x: ox, y: oy, w: w, h: h } };
  }

  function signature(rects) {
    return rects.map(function (r) {
      return r.leaf.i + ':' + Math.round(r.x * 4) + ',' + Math.round(r.y * 4) + ',' + Math.round(r.w * 4) + ',' + Math.round(r.h * 4);
    }).join('|');
  }

  // Combinazioni automatiche ordinate per qualita'.
  var cache = {}, cacheSize = 0;
  function combos(opts) {
    var ars = opts.ars, n = ars.length;
    if (!n) return [{ rects: [], score: 0, tree: null }];
    var v1 = !!opts.v1; // criterio delle versioni fino alla 0.4.2 (tavole gia' impaginate)
    var v2 = !!opts.v2; // criterio delle versioni 0.4.3 - 0.4.6
    // neo = criterio dalla 0.8.0: piu' varieta' con tante foto (protagonista, fasce, pagine diverse). v3 = versioni 0.4.7 - 0.7.4
    var neo = !v1 && !v2 && !opts.v3, old3 = neo ? undefined : true;
    var key = JSON.stringify([ars.map(function (a) { return Math.round(a * 1000); }), opts.width, opts.height, opts.gap, opts.mode, opts.align, opts.fold, opts.foldGap, v1, v2, neo]);
    if (cache[key]) return cache[key];
    if (cacheSize > 400) { cache = {}; cacheSize = 0; }

    var W = opts.width, H = opts.height;
    var gen = generator();
    var depth = n <= 7 ? 2 : (neo && n <= 10 && opts.fold == null) ? 2 : 1;
    var trees = n === 1 ? [{ t: 'leaf', i: 0 }] : gen(0, n, 'h', depth).concat(gen(0, n, 'v', depth));
    var nWhole = trees.length;
    // Foto protagonista con le altre piccole attorno: di lato, in fascia sopra/sotto, o in mezzo a due fasce.
    // La protagonista puo' essere una foto qualsiasi; le altre restano nel loro ordine.
    if (neo && n >= 4 && n <= 16 && opts.mode !== 'fill') {
      var lf = function (q) { return { t: 'leaf', i: q }; };
      var grp = function (o, arr) { return arr.length === 1 ? lf(arr[0]) : { t: o, c: arr.map(lf) }; };
      var cut = function (arr, k) { var out = [], per = Math.ceil(arr.length / k); for (var z = 0; z < arr.length; z += per) out.push(arr.slice(z, z + per)); return out; };
      var multi = function (o, arr, k) { var parts = cut(arr, k); return parts.length === 1 ? grp(o, parts[0]) : { t: other(o), c: parts.map(function (pp) { return grp(o, pp); }) }; };
      for (var hh = 0; hh < n; hh++) {
        var others = []; for (var q0 = 0; q0 < n; q0++) if (q0 !== hh) others.push(q0);
        var H0 = lf(hh), m = others.length, blocks = [];
        blocks.push(['h', grp('v', others)], ['v', grp('h', others)]);                    // una colonna di lato, una fascia sopra/sotto
        if (m >= 4) blocks.push(['h', multi('v', others, 2)], ['v', multi('h', others, 2)], ['h', multi('h', others, 2)], ['v', multi('v', others, 2)]);
        if (m >= 6) blocks.push(['h', multi('h', others, 3)], ['v', multi('v', others, 3)], ['h', multi('v', others, 3)], ['v', multi('h', others, 3)]);
        if (m >= 8) blocks.push(['h', multi('h', others, 4)], ['v', multi('v', others, 4)]);
        blocks.forEach(function (b) {
          trees.push({ t: b[0], c: [H0, b[1]], st: 'hero' }, { t: b[0], c: [b[1], H0], st: 'hero' });
        });
        if (m >= 2) {   // protagonista in mezzo a due fasce / due colonne
          var two = cut(others, 2);
          trees.push({ t: 'v', c: [grp('h', two[0]), H0, grp('h', two[1])], st: 'hero' }, { t: 'h', c: [grp('v', two[0]), H0, grp('v', two[1])], st: 'hero' });
          if (m >= 6) trees.push({ t: 'h', c: [multi('v', two[0], 2), H0, multi('v', two[1], 2)], st: 'hero' });
        }
      }
    }
    // Composizioni pagina per pagina: le foto, nel loro ordine, divise fra pagina sinistra e destra.
    if (!v1 && opts.fold != null && n >= 2 && opts.mode !== 'fill') {
      var fg = opts.foldGap != null ? opts.foldGap : opts.gap;
      var wl = opts.fold - fg / 2, wr = W - opts.fold - fg / 2;
      for (var k = 1; k < n; k++) {
        if (neo ? (k > 12 || n - k > 12) : (k > 9 || n - k > 9)) continue;
        var cl = combos({ ars: ars.slice(0, k), width: wl, height: H, gap: opts.gap, mode: opts.mode, align: opts.align, fold: null, v3: old3 });
        var cr = combos({ ars: ars.slice(k), width: wr, height: H, gap: opts.gap, mode: opts.mode, align: opts.align, fold: null, v3: old3 });
        var top = v2 ? 3 : neo ? 6 : 4;
        for (var a1 = 0; a1 < Math.min(top, cl.length); a1++) {
          for (var a2 = 0; a2 < Math.min(top, cr.length); a2++) {
            if (!cl[a1].tree || !cr[a2].tree) continue;
            pushPages(cl[a1].tree, shiftTree(cr[a2].tree, k));
          }
          // tavola a specchio: la pagina destra ripete rovesciato lo schema della sinistra
          if (!v2 && cl[a1].tree && n - k === k) {
            var mir = mirrorTree(cl[a1].tree), slots = leafOrder(mir);
            var okM = slots.every(function (lf, j) { return orient(ars[lf.i]) === orient(ars[k + j]); });
            if (okM) { var j2 = 0; pushPages(cl[a1].tree, relabel(mir, function () { return k + (j2++); }), true); }
          }
        }
      }
      // foto protagonista: una foto da sola su una pagina, le altre (in ordine) sull'altra
      if (!v2 && n >= 3 && n <= (neo ? 13 : 9)) {
        for (var hi = 0; hi < n; hi++) {
          var rest = []; for (var q = 0; q < n; q++) if (q !== hi) rest.push(q);
          var heroLeft = hi < n / 2;
          var cRest = combos({ ars: rest.map(function (q) { return ars[q]; }), width: heroLeft ? wr : wl, height: H, gap: opts.gap, mode: opts.mode, align: opts.align, fold: null, v3: old3 });
          for (var a3 = 0; a3 < Math.min(neo ? 3 : 2, cRest.length); a3++) {
            if (!cRest[a3].tree) continue;
            var restTree = relabel(cRest[a3].tree, function (lf) { return rest[lf.i]; });
            var hero = { t: 'leaf', i: hi };
            pushPages(heroLeft ? hero : restTree, heroLeft ? restTree : hero);
          }
        }
      }
    }
    function pushPages(a, b, mirror) {
      trees.push({ t: 'pages', c: [a, b], mirror: mirror ? 1 : undefined });
      if (!v2) trees.push({ t: 'pages', eq: 1, c: [a, b], mirror: mirror ? 1 : undefined }); // variante con le due pagine alla stessa altezza
    }
    var results = [], seen = {};
    var arOf = function (leaf) { return ars[leaf.i]; };
    for (var t = 0; t < trees.length; t++) {
      var tree = trees[t];
      var res = placeTree(tree, { W: W, H: H, gap: opts.gap, mode: opts.mode, align: opts.align, ar: arOf, fold: v1 ? null : opts.fold, foldGap: opts.foldGap });
      var rects = res.rects, score, r, bad = false;
      var minA = Infinity, maxA = 0, area = 0;
      for (r = 0; r < rects.length; r++) {
        var R = rects[r];
        if (R.w <= 0.3 || R.h <= 0.3) { bad = true; break; }
        var A = R.w * R.h; area += A; minA = Math.min(minA, A); maxA = Math.max(maxA, A);
      }
      if (bad) continue;
      if (opts.mode === 'fill') {
        var keep = 1, sumKeep = 0;
        for (r = 0; r < rects.length; r++) {
          var cellAr = rects[r].w / rects[r].h, a = ars[rects[r].leaf.i];
          var kf = Math.min(cellAr / a, a / cellAr);
          keep = Math.min(keep, kf); sumKeep += kf;
        }
        score = (0.6 * keep + 0.4 * (sumKeep / rects.length)) * (0.5 + 0.5 * Math.sqrt(minA / maxA));
      } else {
        // copertura x uniformita' delle misure (foto simili = composizione ordinata)
        score = v1 ? (area / (W * H)) * (0.4 + 0.6 * Math.sqrt(minA / maxA)) : (area / (W * H)) * (0.3 + 0.7 * Math.sqrt(minA / maxA));
      }
      if (v1 && opts.fold != null) {
        for (r = 0; r < rects.length; r++) {
          var f1 = rects[r];
          if (f1.x < opts.fold - 0.2 && f1.x + f1.w > opts.fold + 0.2 && f1.w < W * 0.7) score *= 0.55;
        }
      } else if (opts.fold != null) {
        var cross = 0, aL = 0, aR = 0, nL = 0, nR = 0;
        for (r = 0; r < rects.length; r++) {
          var fr = rects[r];
          if (fr.x < opts.fold - 0.2 && fr.x + fr.w > opts.fold + 0.2) cross++;
          if (fr.x + fr.w / 2 < opts.fold) { aL += fr.w * fr.h; nL++; } else { aR += fr.w * fr.h; nR++; }
        }
        if (n >= 4 && opts.mode !== 'fill') score *= 0.7 + 0.3 * (Math.min(nL, nR) / Math.max(nL, nR, 1)); // stesso numero di foto per pagina
        if (opts.mode === 'fill') { if (cross && n > 1) score *= 0.55; }
        else if (cross && n > 1) score *= 0.3;           // foto a cavallo della piega: da evitare
        if (n > 1 && opts.mode !== 'fill') score *= 0.7 + 0.3 * (Math.min(aL, aR) / Math.max(aL, aR, 1e-6)); // pagine bilanciate
        if (!v2 && tree.t === 'pages' && nL && nR) {
          // bordi alti e bassi dei due blocchi allineati = composizione piu' ordinata
          var tL = Infinity, bL = 0, tR = Infinity, bR = 0;
          for (r = 0; r < rects.length; r++) {
            var g = rects[r];
            if (g.x + g.w / 2 < opts.fold) { tL = Math.min(tL, g.y); bL = Math.max(bL, g.y + g.h); }
            else { tR = Math.min(tR, g.y); bR = Math.max(bR, g.y + g.h); }
          }
          var mis = (Math.abs(tL - tR) + Math.abs(bL - bR)) / H;
          score *= 1 - Math.min(0.18, mis * 0.6);
          if (tree.mirror) score *= 1.06;
          // la sequenza del racconto conta: una foto spostata fuori ordine vale un po' meno
          var seq = leafOrder(tree), inOrder = true;
          for (var sq = 1; sq < seq.length; sq++) if (seq[sq].i < seq[sq - 1].i) { inOrder = false; break; }
          if (!inOrder) score *= 0.95;
        }
      }
      var sig = signature(rects);
      if (seen[sig]) continue;
      seen[sig] = true;
      var one = { rects: rects.map(function (q) { return { i: q.leaf.i, x: q.x, y: q.y, w: q.w, h: q.h }; }), score: score, tree: tree };
      if (neo) {
        // stile della composizione, per proporre alternative diverse fra loro e non 100 varianti della stessa
        var areas = rects.map(function (q) { return q.w * q.h; }).sort(function (x, y) { return x - y; });
        var med = areas[Math.floor((areas.length - 1) / 2)];
        var cnt = [0, 0];
        if (opts.fold != null) rects.forEach(function (q) { cnt[q.x + q.w / 2 < opts.fold ? 0 : 1]++; });
        one.cov = area / (W * H);
        one.st = (opts.fold != null && n >= 4 && Math.min(cnt[0], cnt[1]) === 1) ? 'page'
          : maxA / med >= 2.4 ? 'hero' : maxA / minA <= 1.7 ? 'grid' : 'mix';
        one.shape = one.st + ':' + cnt.join('-') + ':' + shapeOf(tree);
        if (tree.st) delete tree.st;
      }
      results.push(one);
    }
    results.sort(function (a, b) { return b.score - a.score; });
    if (neo && n >= 3) results = diversify(results, 120);
    var maxC = v1 || v2 ? MAX_COMBOS : neo ? 120 : 100;
    if (results.length > maxC) results.length = maxC;
    if (!results.length) results.push({ rects: [], score: 0, tree: null });
    cache[key] = results; cacheSize++;
    return results;
  }

  // Forma dell'albero senza guardare quali foto ci sono dentro
  function shapeOf(t) { return t.t === 'leaf' ? 'x' : t.t.charAt(0) + '(' + t.c.map(shapeOf).join('') + ')'; }
  // Ordina le combinazioni alternando gli stili (griglia, mista, protagonista, pagina con una foto sola):
  // la migliore resta prima; le altre si alternano, scartando quelle che lasciano troppa carta vuota.
  function diversify(list, max) {
    if (list.length < 3) return list;
    var bestCov = 0; list.forEach(function (r) { if (r.cov > bestCov) bestCov = r.cov; });
    var by = { grid: [], mix: [], hero: [], page: [] }, low = [];
    list.forEach(function (r) { (r.cov >= bestCov * 0.82 ? by[r.st] : low).push(r); });
    // dentro ogni stile: prima forme diverse, poi le varianti della stessa forma
    Object.keys(by).forEach(function (k) {
      var seen = {}, rank = by[k].map(function (r, i) { var c = seen[r.shape] || 0; seen[r.shape] = c + 1; return { r: r, key: r.score / (1 + 0.45 * c), i: i }; });
      rank.sort(function (a, b) { return b.key - a.key || a.i - b.i; });
      by[k] = rank.map(function (x) { return x.r; });
    });
    var out = [list[0]], used = {}; used[list[0].shape + '|' + list[0].score] = 1;
    var order = ['grid', 'hero', 'mix', 'page', 'grid', 'mix', 'hero'], ptr = { grid: 0, mix: 0, hero: 0, page: 0 }, idle = 0, o = 0;
    while (out.length < max && idle < order.length) {
      var k2 = order[o++ % order.length], arr = by[k2];
      while (ptr[k2] < arr.length && arr[ptr[k2]] === list[0]) ptr[k2]++;
      if (ptr[k2] < arr.length) { out.push(arr[ptr[k2]++]); idle = 0; } else idle++;
    }
    for (var i = 0; i < low.length && out.length < max; i++) out.push(low[i]);
    return out;
  }

  function orient(a) { return a > 1.15 ? 'h' : a < 0.87 ? 'v' : 'q'; }
  function mirrorTree(t) {
    if (t.t === 'leaf') return { t: 'leaf', i: t.i };
    var c = t.c.map(mirrorTree);
    if (t.t === 'h') c.reverse();
    return { t: t.t, c: c };
  }
  function leafOrder(t, out) { out = out || []; if (t.t === 'leaf') out.push(t); else t.c.forEach(function (c) { leafOrder(c, out); }); return out; }
  function relabel(t, f) {
    if (t.t === 'leaf') return { t: 'leaf', i: f(t) };
    return { t: t.t, c: t.c.map(function (c) { return relabel(c, f); }) };
  }
  function shiftTree(t, k) {
    if (t.t === 'leaf') return { t: 'leaf', i: t.i + k };
    return { t: t.t, c: t.c.map(function (c) { return shiftTree(c, k); }) };
  }

  function defaultStyle() {
    return { gap: 0.5, margin: 1, fmargin: 0, border: 0, borderColor: '#ffffff', mode: 'fit', align: 'center' };
  }

  // ---------- operazioni sugli alberi (con id delle foto in pagina) ----------
  function clone(t) { return t ? JSON.parse(JSON.stringify(t)) : t; }
  function toIdTree(gtree, items) {
    if (!gtree) return null;
    if (gtree.t === 'leaf') return { t: 'leaf', id: items[gtree.i].id };
    var o = { t: gtree.t, c: gtree.c.map(function (c) { return toIdTree(c, items); }) };
    if (gtree.eq) o.eq = 1;
    return o;
  }
  function leafIds(tree, out) {
    out = out || [];
    if (!tree) return out;
    if (tree.t === 'leaf') out.push(tree.id); else tree.c.forEach(function (c) { leafIds(c, out); });
    return out;
  }
  function sameIds(tree, items) {
    var ids = leafIds(tree);
    if (ids.length !== items.length) return false;
    var set = {}; items.forEach(function (it) { set[it.id] = 1; });
    for (var i = 0; i < ids.length; i++) if (!set[ids[i]]) return false;
    return true;
  }
  function findParent(node, id, parent, idx) {
    if (node.t === 'leaf') return node.id === id ? { parent: parent, index: idx, node: node } : null;
    for (var k = 0; k < node.c.length; k++) {
      var r = findParent(node.c[k], id, node, k);
      if (r) return r;
    }
    return null;
  }
  function nodeAt(tree, path) {
    var n = tree;
    for (var i = 0; i < path.length; i++) n = n.c[path[i]];
    return n;
  }
  // Semplifica: nodi con un solo figlio spariscono, nodi uguali annidati si fondono.
  function normalize(node) {
    if (!node || node.t === 'leaf') return node;
    var kids = [], wts = [], hasW = !!node.w;
    node.c.forEach(function (c, k) {
      c = normalize(c);
      if (!c) return;
      if (c.t === node.t && !c.w && !hasW) { c.c.forEach(function (g) { kids.push(g); }); }
      else { kids.push(c); if (hasW) wts.push(node.w[k]); }
    });
    if (!kids.length) return null;
    if (kids.length === 1) return kids[0];
    var out = { t: node.t, c: kids };
    if (node.eq) out.eq = 1;
    if (hasW && wts.length === kids.length) out.w = wts;
    return out;
  }
  function removeLeaf(tree, id) {
    if (!tree) return null;
    if (tree.t === 'leaf') return tree.id === id ? null : tree;
    var t = clone(tree), f = findParent(t, id, null, -1);
    if (!f) return t;
    f.parent.c.splice(f.index, 1);
    if (f.parent.w) f.parent.w.splice(f.index, 1);
    return normalize(t);
  }
  // Inserisce nuove foto accanto a una foto: dir = left | right | top | bottom
  function insertAt(tree, targetId, dir, newIds) {
    var leaves = newIds.map(function (id) { return { t: 'leaf', id: id }; });
    var orient = dir === 'left' || dir === 'right' ? 'h' : 'v';
    var before = dir === 'left' || dir === 'top';
    var group = leaves.length === 1 ? leaves[0] : { t: other(orient), c: leaves };
    if (!tree) return group;
    var t = clone(tree);
    if (t.t === 'leaf') {
      if (t.id !== targetId) return normalize({ t: 'h', c: [t, group] });
      return { t: orient, c: before ? [group, t] : [t, group] };
    }
    var f = findParent(t, targetId, null, -1);
    if (!f) return normalize({ t: 'h', c: [t, group] });
    var p = f.parent;
    if (p.t === orient) {
      var at = before ? f.index : f.index + 1;
      p.c.splice(at, 0, group);
      if (p.w) { var avg = p.w.reduce(function (a, b) { return a + b; }, 0) / p.w.length; p.w.splice(at, 0, avg); }
    } else {
      p.c[f.index] = { t: orient, c: before ? [group, f.node] : [f.node, group] };
    }
    return normalize(t);
  }
  function appendLeaves(tree, newIds) {
    var leaves = newIds.map(function (id) { return { t: 'leaf', id: id }; });
    if (!tree) return leaves.length === 1 ? leaves[0] : { t: 'h', c: leaves };
    var t = clone(tree);
    if (t.t === 'h' && !t.w) { leaves.forEach(function (l) { t.c.push(l); }); return t; }
    return normalize({ t: 'h', c: [t].concat(leaves) });
  }
  function swapLeaves(tree, a, b) {
    var t = clone(tree);
    (function walk(n) {
      if (n.t === 'leaf') { if (n.id === a) n.id = b; else if (n.id === b) n.id = a; return; }
      n.c.forEach(walk);
    })(t);
    return t;
  }
  function replaceLeaf(tree, oldId, newId) {
    var t = clone(tree);
    (function walk(n) { if (n.t === 'leaf') { if (n.id === oldId) n.id = newId; return; } n.c.forEach(walk); })(t);
    return t;
  }

  /*
   * Calcola la tavola intera.
   * spread: { items:[{id,pid,side,crop,bw}], split, s,sL,sR, combo,comboL,comboR, tree,treeL,treeR }
   * Ritorna { placed:[{item,x,y,w,h}], regions:[{key,count,index,custom,tree,x,y,w,h,m}], dividers:[...] }
   */
  function layoutSpread(spread, size, arOf) {
    var placed = [], regions = [], dividers = [];
    function region(key, items, st, x0, y0, w0, h0, comboIdx, fold, custom) {
      var m = st.mode === 'fill' ? (st.fmargin || 0) : st.margin;
      var fIn = fold == null ? null : fold - m, fGap = Math.max(st.gap, 2 * m);
      var W = w0 - 2 * m, H = h0 - 2 * m;
      if (W <= 0 || H <= 0) return;
      var byId = {}; items.forEach(function (it) { byId[it.id] = it; });
      // un ritaglio da un lato cambia la forma della foto (crop.a)
      function arIt(it) { return (it.crop && it.crop.a) || arOf(it.pid) || 1.5; }
      var ars = items.map(arIt);
      var list = combos({ ars: ars, width: W, height: H, gap: st.gap, mode: st.mode, align: st.align, fold: fIn, foldGap: fGap, v1: !spread.eng, v2: spread.eng === 2, v3: spread.eng === 3 });
      var idx = ((comboIdx || 0) % list.length + list.length) % list.length;
      var tree, isCustom = false;
      if (custom && items.length && sameIds(custom, items)) { tree = custom; isCustom = true; }
      else tree = toIdTree(list[idx].tree, items);
      if (tree) {
        var res = placeTree(tree, { W: W, H: H, gap: st.gap, mode: st.mode, align: st.align, fold: fIn, foldGap: fGap, ar: function (leaf) { var it = byId[leaf.id]; return it ? arIt(it) : 1.5; } });
        res.rects.forEach(function (r) {
          var it = byId[r.leaf.id]; if (!it) return;
          placed.push({ item: it, region: key, x: x0 + m + r.x, y: y0 + m + r.y, w: r.w, h: r.h });
        });
        res.dividers.forEach(function (d) {
          dividers.push({ region: key, path: d.path, k: d.k, axis: d.axis, x: x0 + m + d.x, y: y0 + m + d.y, w: d.w, h: d.h, sizes: d.sizes });
        });
      }
      regions.push({ key: key, count: list.length, index: idx, custom: isCustom, tree: tree, x: x0, y: y0, w: w0, h: h0, m: m });
    }
    var half = size.w / 2;
    if (spread.split) {
      var L = spread.items.filter(function (it) { return it.side !== 'R'; });
      var R = spread.items.filter(function (it) { return it.side === 'R'; });
      region('L', L, spread.sL || spread.s, 0, 0, half, size.h, spread.comboL, null, spread.treeL);
      region('R', R, spread.sR || spread.s, half, 0, half, size.h, spread.comboR, null, spread.treeR);
    } else {
      region('S', spread.items, spread.s, 0, 0, size.w, size.h, spread.combo, half, spread.tree);
    }
    // Modalita' professionale: la tavola ha posizioni libere (cm) per ogni foto, nell'ordine dei livelli.
    // Valgono solo se coprono esattamente le foto della tavola; altrimenti si torna all'impaginazione automatica.
    var fr = freeRects(spread);
    if (fr) {
      var byId2 = {}; spread.items.forEach(function (it) { byId2[it.id] = it; });
      placed = fr.map(function (r) {
        var it = byId2[r.id];
        return { item: it, region: spread.split ? (it.side === 'R' ? 'R' : 'L') : 'S', x: r.x, y: r.y, w: r.w, h: r.h, free: true };
      });
      regions.forEach(function (rg) { rg.free = true; });
      return { placed: placed, regions: regions, dividers: [], free: true };
    }
    return { placed: placed, regions: regions, dividers: dividers };
  }
  function freeRects(spread) {
    var f = spread && spread.free;
    if (!f || !f.rects || f.rects.length !== spread.items.length || !spread.items.length) return null;
    var ids = {}; spread.items.forEach(function (it) { ids[it.id] = 1; });
    for (var i = 0; i < f.rects.length; i++) { var r = f.rects[i]; if (!ids[r.id] || !(r.w > 0) || !(r.h > 0)) return null; delete ids[r.id]; }
    return f.rects;
  }

  var api = {
    combos: combos, layoutSpread: layoutSpread, freeRects: freeRects, placeTree: placeTree, defaultStyle: defaultStyle, _compositions: compositions,
    ops: { clone: clone, toIdTree: toIdTree, leafIds: leafIds, sameIds: sameIds, nodeAt: nodeAt, normalize: normalize,
      removeLeaf: removeLeaf, insertAt: insertAt, appendLeaves: appendLeaves, swapLeaves: swapLeaves, replaceLeaf: replaceLeaf }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Layout = api;
})(this);
