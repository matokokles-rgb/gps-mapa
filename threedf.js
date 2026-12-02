/* 3DF – 3D okolie GPS bodu: terén, schematické domy z OpenStreetMap, satelitná textúra
   a 3D dráha letu dronu (SRT / GPX / CSV / JSON). Martin Kokles 1971 · GPS mapa
   Samostatný modul: <script src="threedf.js"></script>  (+ vendor/three.module.min.js)
   Použitie:  ThreeDF.open({lat, lon, radius})   alebo   ThreeDF.attach()  (pridá tlačidlo 3DF) */
(function () {
  'use strict';
  var VERSION = '1.0';
  var BASE = (document.currentScript && document.currentScript.src) ? document.currentScript.src.replace(/[^\/]*$/, '') : './';
  var THREE = null, ui = null, st = null;
  var OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter'];
  var DEG = Math.PI / 180;

  /* ---------- pomocné funkcie ---------- */
  function mkGeo(lat0, lon0) {
    var ky = DEG * 6378137, kx = ky * Math.cos(lat0 * DEG);
    return {
      toLocal: function (lat, lon) { return [(lon - lon0) * kx, (lat - lat0) * ky]; },   // [východ, sever] v metroch
      toLL: function (x, y) { return [lat0 + y / ky, lon0 + x / kx]; }
    };
  }
  function mercPx(lat, lon, z) {
    var n = 256 * Math.pow(2, z), s = Math.sin(lat * DEG);
    return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function getResp(url) {
    return (async function () {
      var cache = null;
      try { cache = await caches.open('tdf-v1'); } catch (e) {}
      if (cache) { try { var h = await cache.match(url); if (h) return h; } catch (e) {} }
      var r = await fetch(url);
      if (!r.ok) throw new Error(url.split('/')[2] + ' ' + r.status);
      if (cache) { try { await cache.put(url, r.clone()); } catch (e) {} }
      return r;
    })();
  }
  async function stitch(urlFn, z, x0, y0, x1, y1) {
    var W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d', { willReadFrequently: true });
    var jobs = [], fails = 0, total = 0;
    for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) (function (x, y) {
      total++;
      jobs.push((async function () {
        try { var b = await (await getResp(urlFn(z, x, y))).blob(); var bm = await createImageBitmap(b); g.drawImage(bm, (x - x0) * 256, (y - y0) * 256); }
        catch (e) { fails++; }
      })());
    })(x, y);
    await Promise.all(jobs);
    return { c: c, g: g, W: W, H: H, fails: fails, total: total };
  }
  function setStatus(key, text, bad) {
    if (!st) return;
    st.status[key] = { t: text, bad: !!bad };
    var parts = [];
    for (var k in st.status) parts.push((st.status[k].bad ? '⚠ ' : '') + st.status[k].t);
    if (ui) ui.status.textContent = parts.join(' · ');
  }

  /* ---------- terén (AWS Terrarium) ---------- */
  async function loadTerrain() {
    setStatus('ter', 'terén…');
    var S = st.S, lat0 = st.lat, ll = st.geo.toLL(-S, S), ll2 = st.geo.toLL(S, -S);
    var mpp14 = 156543.03 * Math.cos(lat0 * DEG);
    var z = clamp(Math.ceil(Math.log(mpp14 * 200 / (2 * S)) / Math.LN2), 9, 14);
    var a = mercPx(ll[0], ll[1], z), b = mercPx(ll2[0], ll2[1], z);
    var x0 = Math.floor(a[0] / 256), y0 = Math.floor(a[1] / 256), x1 = Math.floor(b[0] / 256), y1 = Math.floor(b[1] / 256);
    var t = await stitch(function (z, x, y) { return 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + z + '/' + x + '/' + y + '.png'; }, z, x0, y0, x1, y1);
    if (t.fails) throw new Error('chýba ' + t.fails + ' z ' + t.total + ' dlaždíc terénu');
    var d = t.g.getImageData(0, 0, t.W, t.H).data, W = t.W, H = t.H, e = new Float32Array(W * H);
    for (var i = 0; i < W * H; i++) e[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    function elev(x, y) {
      var l = st.geo.toLL(x, y), p = mercPx(l[0], l[1], z), fx = clamp(p[0] - x0 * 256, 0, W - 1.001), fy = clamp(p[1] - y0 * 256, 0, H - 1.001);
      var ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, o = iy * W + ix;
      return (e[o] * (1 - tx) + e[o + 1] * tx) * (1 - ty) + (e[o + W] * (1 - tx) + e[o + W + 1] * tx) * ty;
    }
    var h0 = elev(0, 0);
    st.h0 = h0; st.h = function (x, y) { return elev(x, y) - h0; };
    st.terrainOk = true;
    setStatus('ter', 'terén ✓');
  }
  function flatTerrain() { st.h0 = 0; st.h = function () { return 0; }; st.terrainOk = false; }

  /* ---------- satelitná textúra (Esri) ---------- */
  async function loadSat() {
    setStatus('sat', 'satelit…');
    var S = st.S, lat0 = st.lat;
    var z = clamp(Math.ceil(Math.log(156543.03 * Math.cos(lat0 * DEG) * 2048 / (2 * S)) / Math.LN2), 14, 18);
    var nw = st.geo.toLL(-S, S), se = st.geo.toLL(S, -S), a = mercPx(nw[0], nw[1], z), b = mercPx(se[0], se[1], z);
    var x0 = Math.floor(a[0] / 256), y0 = Math.floor(a[1] / 256), x1 = Math.floor(b[0] / 256), y1 = Math.floor(b[1] / 256);
    var t = await stitch(function (z, x, y) { return 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + y + '/' + x; }, z, x0, y0, x1, y1);
    if (t.fails === t.total) throw new Error('satelit nedostupný');
    var N = Math.min(2048, Math.round(b[0] - a[0])), out = document.createElement('canvas'); out.width = out.height = N;
    out.getContext('2d').drawImage(t.c, a[0] - x0 * 256, a[1] - y0 * 256, b[0] - a[0], b[1] - a[1], 0, 0, N, N);
    var tex = new THREE.CanvasTexture(out); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    st.satTex = tex;
    if (st.terrain) { st.terrain.material.map = tex; st.terrain.material.color.set(0xffffff); st.terrain.material.needsUpdate = true; }
    setStatus('sat', t.fails ? 'satelit (' + t.fails + ' dlaždíc chýba)' : 'satelit ✓', !!t.fails);
  }

  function buildTerrain() {
    var S = st.S, G = 150, geo = new THREE.PlaneGeometry(2 * S, 2 * S, G, G), p = geo.attributes.position;
    for (var i = 0; i < p.count; i++) { var x = p.getX(i), y = p.getY(i); p.setXYZ(i, x, st.h(x, y), -y); }
    geo.computeVertexNormals();
    var mat = new THREE.MeshLambertMaterial({ color: 0x6b7b6a, map: st.satTex || null });
    st.terrain = new THREE.Mesh(geo, mat); st.scene.add(st.terrain);
  }

  /* ---------- domy (OpenStreetMap / Overpass) ---------- */
  function bHeight(tags) {
    function num(v) { var n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; }
    var h = num(tags.height || tags['building:height']);
    if (h !== null && h > 0) return { h: h, est: false };
    var lv = num(tags['building:levels']);
    if (lv !== null && lv > 0) return { h: lv * 3 + 1, est: false };
    var b = tags.building || 'yes', m = { house: 6, detached: 6, residential: 8, semidetached_house: 6, terrace: 6, apartments: 15, dormitory: 15, industrial: 8, warehouse: 8, retail: 6, commercial: 10, church: 12, chapel: 6, cathedral: 20, garage: 3, garages: 3, shed: 3, roof: 3, carport: 3, hut: 3, barn: 6, farm_auxiliary: 5, greenhouse: 4, school: 10, hospital: 14, office: 14, public: 10, civic: 10, hotel: 14 };
    return { h: m[b] || 7, est: true };
  }
  /* Overpass: vsetky servery naraz, prvy platny vyhra, kazdy ma casovy limit (aby appka nevisela) */
  async function overpass(q, label) {
    var urls = OVERPASS.map(function (h) { return h + '?data=' + encodeURIComponent(q); });
    var cache = null; try { cache = await caches.open('tdf-v1'); } catch (e) {}
    if (cache) { try { var hit = await cache.match(urls[0]); if (hit) return await hit.json(); } catch (e) {} }
    var ctrls = [], t0 = Date.now(), tick = setInterval(function () { setStatus('bld', label + '… ' + Math.round((Date.now() - t0) / 1000) + ' s'); }, 1000);
    try {
      var win = await new Promise(function (resolve, reject) {
        var left = urls.length, errs = [];
        urls.forEach(function (u, i) {
          var c = new AbortController(); ctrls.push(c);
          var to = setTimeout(function () { c.abort(); }, 28000), host = OVERPASS[i].split('/')[2];
          fetch(u, { signal: c.signal }).then(function (r) {
            if (!r.ok) throw new Error(host + ' ' + r.status);
            return r.text().then(function (t) {
              var j = JSON.parse(t);
              // Overpass vracia pri preťažení aj "200 OK" s prázdnym zoznamom a poznámkou – to je chyba, nie "0 domov"
              if (j.remark && /error|timed out|out of memory/i.test(j.remark) && !(j.elements && j.elements.length)) throw new Error(host + ': ' + j.remark.slice(0, 60));
              return { j: j, text: t, i: i };
            });
          }).then(function (w) { clearTimeout(to); resolve(w); }, function (e) {
            clearTimeout(to); errs.push(e.name === 'AbortError' ? host + ' casovy limit' : (e.message || String(e)));
            if (--left === 0) reject(new Error(errs.join('; ')));
          });
        });
      });
      ctrls.forEach(function (c, i) { if (i !== win.i) { try { c.abort(); } catch (e) {} } });
      if (cache && !(win.j.remark && /error|timed out/i.test(win.j.remark))) { try { await cache.put(urls[0], new Response(win.text, { headers: { 'content-type': 'application/json' } })); } catch (e) {} }
      return win.j;
    } finally { clearInterval(tick); }
  }
  function ringsFrom(j, out) {
    (j.elements || []).forEach(function (el) {
      var tags = el.tags || {};
      if (el.type === 'way' && el.geometry) out.push({ g: el.geometry, tags: tags });
      else if (el.type === 'relation' && el.members) el.members.forEach(function (m) {
        if (m.role === 'outer' && m.geometry && m.geometry.length > 3) out.push({ g: m.geometry, tags: tags });
      });
    });
  }
  async function loadBuildings() {
    setStatus('bld', 'domy…');
    ui.retry.hidden = true;
    var S = st.S, nw = st.geo.toLL(-S, S), se = st.geo.toLL(S, -S), bb = [se[0], nw[1], nw[0], se[1]].map(function (v) { return v.toFixed(5); }).join(',');
    var rings = [];
    // 1. rychlo: iba samostatne budovy (ways)
    var j = await overpass('[out:json][timeout:25];way["building"](' + bb + ');out geom 6000;', 'domy');
    ringsFrom(j, rings); st.bData = rings.slice(); buildBuildings();
    setStatus('bld', st.buildings.length ? st.buildings.length + ' domov ✓' : 'v OSM tu nie su ziadne domy');
    // 2. na pozadi: velke budovy zapisane ako relacie (doplnia sa, ak sa podari)
    overpass('[out:json][timeout:25];relation["building"](' + bb + ');out geom 1500;', 'velke budovy').then(function (j2) {
      if (!st) return; var more = []; ringsFrom(j2, more);
      if (more.length) { st.bData = rings.concat(more); buildBuildings(); setStatus('bld', st.buildings.length + ' domov ✓'); }
    }).catch(function () { if (st) setStatus('bld', st.buildings.length + ' domov ✓'); });
  }
  function buildBuildings() {
    if (st.bMesh) { st.scene.remove(st.bMesh); st.bMesh.geometry.dispose(); st.bMesh = null; }
    st.buildings = [];
    var S = st.S, pos = [], nor = [], col = [], cMeas = new THREE.Color(0xd9d4c7), cEst = new THREE.Color(0xb7c2cf);
    (st.bData || []).slice(0, 6000).forEach(function (rg) {
      var pts = rg.g.map(function (n) { return st.geo.toLocal(n.lat, n.lon); });
      if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
      if (pts.length < 3) return;
      var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, base = 1e9;
      pts.forEach(function (p) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]); base = Math.min(base, st.h(p[0], p[1])); });
      if (maxx < -S || minx > S || maxy < -S || miny > S) return;
      if ((maxx - minx) * (maxy - miny) < 4) return;
      var hh = bHeight(rg.tags), shape = new THREE.Shape(pts.map(function (p) { return new THREE.Vector2(p[0], p[1]); }));
      var g = new THREE.ExtrudeGeometry(shape, { depth: hh.h + 2, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); g.translate(0, base - 2, 0);
      var gp = g.attributes.position.array, gn = g.attributes.normal.array, c = hh.est ? cEst : cMeas;
      for (var i = 0; i < gp.length; i += 3) { pos.push(gp[i], gp[i + 1], gp[i + 2]); nor.push(gn[i], gn[i + 1], gn[i + 2]); col.push(c.r, c.g, c.b); }
      g.dispose();
      st.buildings.push({ pts: pts, bb: [minx, miny, maxx, maxy], top: base + hh.h, est: hh.est, name: rg.tags.name || rg.tags['addr:housename'] || '' });
    });
    if (!pos.length) return;
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    st.bMesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    st.bMesh.visible = st.show.bld; st.scene.add(st.bMesh);
    if (st.track) analyse();
  }

  /* ---------- dráha letu: import ---------- */
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : null; }
  function parseSRT(txt) {
    var pts = [], blocks = txt.replace(/\r/g, '').split(/\n\s*\n/), t0 = null;
    blocks.forEach(function (b, idx) {
      var la = /latitude\s*[:=]\s*(-?\d+\.?\d*)/i.exec(b), lo = /longitude\s*[:=]\s*(-?\d+\.?\d*)/i.exec(b);
      if (!la || !lo) return;
      var rel = /rel_alt\s*[:=]\s*(-?\d+\.?\d*)/i.exec(b), abs = /abs_alt\s*[:=]\s*(-?\d+\.?\d*)/i.exec(b), alt = /[^_a-z]altitude\s*[:=]\s*(-?\d+\.?\d*)/i.exec(b);
      var tm = /(\d+):(\d+):(\d+)[,.](\d+)\s*-->/.exec(b), t = tm ? (+tm[1] * 3600 + +tm[2] * 60 + +tm[3] + +('0.' + tm[4])) : idx / 30;
      pts.push({ lat: +la[1], lon: +lo[1], rel: rel ? +rel[1] : (alt && !abs ? null : null), alt: abs ? +abs[1] : (alt ? +alt[1] : null), t: t });
    });
    return pts;
  }
  function parseGPX(txt) {
    var doc = new DOMParser().parseFromString(txt, 'application/xml'), nodes = doc.querySelectorAll('trkpt,rtept'), pts = [], t0 = null;
    if (!nodes.length) nodes = doc.querySelectorAll('wpt');
    nodes.forEach(function (n, i) {
      var e = n.querySelector('ele'), tm = n.querySelector('time'), t = tm ? Date.parse(tm.textContent) / 1000 : i;
      if (t0 === null) t0 = t;
      pts.push({ lat: +n.getAttribute('lat'), lon: +n.getAttribute('lon'), alt: e ? +e.textContent : null, rel: null, t: t - t0 });
    });
    return pts;
  }
  function parseCSV(txt) {
    var lines = txt.replace(/\r/g, '').split('\n').filter(function (l) { return l.trim(); });
    if (lines.length < 2) return [];
    var sep = lines[0].indexOf(';') > -1 && lines[0].indexOf(',') < 0 ? ';' : ',';
    var head = lines[0].split(sep).map(function (h) { return h.replace(/"/g, '').trim().toLowerCase(); });
    function find(re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; }
    var iLa = find(/^lat|latitude/), iLo = find(/^lon|^lng|longitude/), iH = find(/height_above_takeoff|rel_alt|relative/), iA = find(/^alt|altitude|^ele|height_sonar|^height/), iT = find(/^time|^sec|^t$/);
    if (iLa < 0 || iLo < 0) return [];
    var ft = iH >= 0 && /feet|\(ft\)/.test(head[iH]), tms = iT >= 0 && /millisecond|\(ms\)/.test(head[iT]), pts = [], i0 = iH >= 0 ? iH : iA;
    var altIsRel = iH >= 0, aft = i0 >= 0 && /feet|\(ft\)/.test(head[i0]);
    for (var i = 1; i < lines.length; i++) {
      var c = lines[i].split(sep).map(function (v) { return v.replace(/"/g, ''); }), la = num(c[iLa]), lo = num(c[iLo]);
      if (la === null || lo === null || (la === 0 && lo === 0)) continue;
      var a = i0 >= 0 ? num(c[i0]) : null; if (a !== null && aft) a *= 0.3048;
      var t = iT >= 0 ? num(c[iT]) : i - 1; if (t !== null && tms) t /= 1000;
      pts.push({ lat: la, lon: lo, alt: altIsRel ? null : a, rel: altIsRel ? a : null, t: t === null ? i - 1 : t });
    }
    return pts;
  }
  function parseJSON(txt) {
    var j = JSON.parse(txt), arr = [];
    if (Array.isArray(j)) arr = j; else if (j.points) arr = j.points; else if (j.track) arr = j.track;
    else if (j.type === 'FeatureCollection' && j.features && j.features.length) j = j.features[0];
    if (j.type === 'Feature') j = j.geometry;
    if (j && j.type === 'LineString') return j.coordinates.map(function (c, i) { return { lat: c[1], lon: c[0], alt: c[2] === undefined ? null : c[2], rel: null, t: i }; });
    return arr.map(function (p, i) { return { lat: p.lat !== undefined ? p.lat : p.latitude, lon: p.lon !== undefined ? p.lon : (p.lng !== undefined ? p.lng : p.longitude), alt: p.alt !== undefined ? p.alt : (p.altitude !== undefined ? p.altitude : null), rel: p.rel !== undefined ? p.rel : (p.rel_alt !== undefined ? p.rel_alt : null), t: p.t !== undefined ? p.t : i }; });
  }
  function parseTrack(name, txt) {
    var n = name.toLowerCase(), pts = [];
    if (/\.srt$/.test(n)) pts = parseSRT(txt);
    else if (/\.gpx$/.test(n) || /^\s*<\?xml|<gpx/i.test(txt.slice(0, 300))) pts = parseGPX(txt);
    else if (/\.(json|geojson)$/.test(n) || /^\s*[\[{]/.test(txt)) pts = parseJSON(txt);
    else pts = parseCSV(txt);
    pts = pts.filter(function (p) { return isFinite(p.lat) && isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && !(p.lat === 0 && p.lon === 0); });
    if (pts.length < 2) throw new Error('v súbore som nenašiel dráhu (aspoň 2 body so súradnicami)');
    return pts;
  }
  function demoTrack() {
    var pts = [];
    for (var i = 0; i <= 120; i++) {
      var a = i / 120 * 2.2 * Math.PI, r = 60 + i * 1.3, ll = st.geo.toLL(Math.sin(a) * r, Math.cos(a) * r);
      pts.push({ lat: ll[0], lon: ll[1], alt: null, rel: 12 + Math.min(i, 30) * 1.2 + 8 * Math.sin(i / 9), t: i });
    }
    return pts;
  }

  /* ---------- dráha letu: príprava a kreslenie ---------- */
  function setTrack(raw, label) {
    if (st.tr) { st.scene.remove(st.tr); st.tr.traverse(function (o) { if (o.geometry) o.geometry.dispose(); }); st.tr = null; }
    // zredukovať na max. ~700 bodov
    var step = Math.max(1, Math.ceil(raw.length / 700)), pts = [];
    for (var i = 0; i < raw.length; i += step) pts.push(raw[i]);
    if (pts[pts.length - 1] !== raw[raw.length - 1]) pts.push(raw[raw.length - 1]);
    var t0 = pts[0].t, a0 = pts[0].alt;
    st.track = { raw: pts, label: label, hasRel: pts.some(function (p) { return p.rel !== null; }), hasAlt: pts.some(function (p) { return p.alt !== null; }), t0: t0, a0: a0 };
    st.track.pts = pts.map(function (p) { var l = st.geo.toLocal(p.lat, p.lon); return { x: l[0], y: l[1], t: p.t - t0, rel: p.rel, alt: p.alt }; });
    st.playing = false; st.pos = 0;
    st.heightMode = st.track.hasRel || st.track.hasAlt ? 'agl' : 'flat';
    updateHeightButton();
    drawTrack();
    st.playing = false; st.pos = 0; ui.slider.max = st.track.pts.length - 1; ui.slider.value = 0; ui.play.textContent = '▶';
    ui.flight.hidden = false; st.show.trk = true; refreshChips();
    // zameranie kamery na dráhu
    var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    st.track.pts.forEach(function (p) { minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x); miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y); });
    var out = Math.max(Math.abs(minx), Math.abs(maxx), Math.abs(miny), Math.abs(maxy));
    if (out > st.S * 0.98) ui.status.textContent = '⚠ Dráha vybieha mimo načítanú oblasť (' + Math.round(st.S) + ' m) – mimo nej nie je terén ani domy.';
    st.cam.tx = (minx + maxx) / 2; st.cam.tz = -(miny + maxy) / 2; st.cam.dist = clamp(Math.max(maxx - minx, maxy - miny) * 1.6, 120, st.S * 2.5);
    st.follow = false; refreshChips();
    updateHud();
  }
  function pointY(p) {   // výška bodu v scéne (m nad GPS bodom)
    var T = st.track;
    if (st.heightMode === 'asl' && p.alt !== null) return p.alt - st.h0;
    if (st.heightMode === 'flat') return st.h(p.x, p.y) + 30;
    var g0 = st.h(T.pts[0].x, T.pts[0].y), rel = p.rel !== null ? p.rel : (p.alt !== null && T.a0 !== null ? p.alt - T.a0 : 0);
    return g0 + rel;
  }
  function drawTrack() {
    var T = st.track; if (!T) return;
    if (st.tr) { st.scene.remove(st.tr); st.tr.traverse(function (o) { if (o.geometry) o.geometry.dispose(); }); }
    var grp = new THREE.Group(), n = T.pts.length;
    T.v = T.pts.map(function (p) { return new THREE.Vector3(p.x, pointY(p), -p.y); });
    analyse(true);
    // trubica z valcov
    var cyl = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), mat = new THREE.MeshBasicMaterial({ color: 0xffffff }), inst = new THREE.InstancedMesh(cyl, mat, n - 1), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    T.cyl = inst;
    for (var i = 0; i < n - 1; i++) {
      var a = T.v[i], b = T.v[i + 1], d = new THREE.Vector3().subVectors(b, a), len = Math.max(d.length(), 0.01);
      q.setFromUnitVectors(up, d.clone().normalize());
      m.compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, new THREE.Vector3(1.1, len, 1.1));
      inst.setMatrixAt(i, m);
      c.set(T.risk[i] === 2 ? 0xff3b30 : T.risk[i] === 1 ? 0xff9f0a : 0x30d158); inst.setColorAt(i, c);
    }
    grp.add(inst);
    // priemet na terén + zvislice
    var gp = [], dl = [];
    T.v.forEach(function (v, i) { var g = st.h(v.x, -v.z) + 0.4; gp.push(new THREE.Vector3(v.x, g, v.z)); if (i % Math.max(1, Math.round(n / 40)) === 0) { dl.push(new THREE.Vector3(v.x, v.y, v.z), new THREE.Vector3(v.x, g, v.z)); } });
    grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(gp), new THREE.LineBasicMaterial({ color: 0x111111 })));
    grp.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(dl), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 })));
    // dron
    var drone = new THREE.Group();
    drone.add(new THREE.Mesh(new THREE.SphereGeometry(1.6, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffd60a })));
    var cone = new THREE.Mesh(new THREE.ConeGeometry(1.1, 4, 10), new THREE.MeshBasicMaterial({ color: 0xff453a })); cone.rotation.x = -Math.PI / 2; cone.position.z = -3; drone.add(cone);
    var halo = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.1, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })); halo.rotation.x = -Math.PI / 2; drone.add(halo);
    T.drone = drone; grp.add(drone);
    // štart a koniec
    function pin(v, color) { var s = new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 10), new THREE.MeshBasicMaterial({ color: color })); s.position.copy(v); s.userData.pin = true; return s; }
    grp.add(pin(T.v[0], 0x30d158), pin(T.v[n - 1], 0xff453a));
    st.tr = grp; grp.visible = st.show.trk; st.scene.add(grp);
    placeDrone();
  }
  // klasifikácia rizika: 0 OK, 1 pozor (< 10 m od budovy), 2 kolízia / < 3 m
  function analyse(silent) {
    var T = st.track; if (!T || !T.v) return;
    var n = T.v.length, risk = new Array(n).fill(0), clr = new Array(n).fill(null), worst = Infinity, worstI = -1, inside = 0;
    for (var i = 0; i < n; i++) {
      var v = T.v[i], x = v.x, y = -v.z, best = Infinity;
      for (var k = 0; k < st.buildings.length; k++) {
        var b = st.buildings[k], bb = b.bb;
        if (x < bb[0] - 60 || x > bb[2] + 60 || y < bb[1] - 60 || y > bb[3] + 60) continue;
        var hd = polyDist(b.pts, x, y), vd = v.y - b.top, d = vd > 0 ? Math.hypot(hd, vd) : hd;
        if (hd === 0 && vd <= 0) d = 0;
        if (d < best) best = d;
      }
      clr[i] = best === Infinity ? null : best;
      if (best <= 3) risk[i] = 2; else if (best <= 10) risk[i] = 1;
      if (best < worst) { worst = best; worstI = i; }
      if (best === 0) inside++;
    }
    T.risk = risk; T.clr = clr; T.worst = worst; T.worstI = worstI; T.inside = inside;
    if (!silent) drawTrack();
  }
  function polyDist(pts, x, y) {   // 0 ak je bod vo vnútri polygónu, inak vzdialenosť k hrane
    var inside = false, md = Infinity, n = pts.length;
    for (var i = 0, j = n - 1; i < n; j = i++) {
      var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
      var dx = xj - xi, dy = yj - yi, l2 = dx * dx + dy * dy, t = l2 ? clamp(((x - xi) * dx + (y - yi) * dy) / l2, 0, 1) : 0, ex = xi + t * dx - x, ey = yi + t * dy - y, d = Math.sqrt(ex * ex + ey * ey);
      if (d < md) md = d;
    }
    return inside ? 0 : md;
  }
  function placeDrone() {
    var T = st.track; if (!T || !T.drone) return;
    var i = Math.floor(st.pos), f = st.pos - i, a = T.v[i], b = T.v[Math.min(i + 1, T.v.length - 1)];
    T.drone.position.lerpVectors(a, b, f);
    var d = new THREE.Vector3().subVectors(b, a);
    if (d.lengthSq() > 1e-4) T.drone.rotation.y = Math.atan2(-d.x, -d.z);
  }
  function fmtT(s) { s = Math.max(0, Math.round(s)); var m = Math.floor(s / 60); return m + ':' + ('0' + (s % 60)).slice(-2); }
  function updateHud() {
    var T = st.track; if (!T) { ui.hud.textContent = ''; return; }
    var i = Math.floor(st.pos), f = st.pos - i, j = Math.min(i + 1, T.v.length - 1), p = T.drone ? T.drone.position : T.v[i];
    var agl = p.y - st.h(p.x, -p.z), dist = Math.hypot(p.x, p.z), t = T.pts[i].t + (T.pts[j].t - T.pts[i].t) * f, c = T.clr[Math.round(st.pos)];
    var msg = 'čas ' + fmtT(t) + ' · výška nad terénom ' + Math.round(agl) + ' m · od GPS bodu ' + Math.round(dist) + ' m';
    var cl = c === null ? 'žiadna budova do 60 m' : (c === 0 ? 'V BUDOVE!' : 'najbližšia budova ' + Math.round(c) + ' m');
    ui.hud.innerHTML = msg + '<br><b class="tdf-r' + (T.risk[Math.round(st.pos)] || 0) + '">' + cl + '</b>';
    ui.slider.value = st.pos;
    var summary = T.worst === Infinity ? 'bez domov v okolí' : (T.inside ? '⚠ ' + T.inside + ' bodov dráhy je „vnútri“ budovy' : 'najmenší odstup od budovy ' + Math.round(T.worst) + ' m');
    ui.sum.textContent = T.label + ' · ' + T.pts.length + ' bodov · ' + summary;
  }

  /* ---------- kamera, vstupy ---------- */
  function camUpdate() {
    var c = st.cam, cosE = Math.cos(c.el);
    if (st.follow && st.track && st.track.drone) { var p = st.track.drone.position; c.tx += (p.x - c.tx) * 0.2; c.ty += (p.y - c.ty) * 0.2; c.tz += (p.z - c.tz) * 0.2; }
    st.camera.position.set(c.tx + c.dist * cosE * Math.sin(c.az), c.ty + c.dist * Math.sin(c.el), c.tz - c.dist * cosE * Math.cos(c.az));
    st.camera.lookAt(c.tx, c.ty, c.tz);
    ui.compass.style.transform = 'rotate(' + (-(c.az / DEG + 180)) + 'deg)';
  }
  function bindInput(cv) {
    var ptrs = {}, last = null;
    function cnt() { return Object.keys(ptrs).length; }
    function mid() { var k = Object.keys(ptrs).map(function (i) { return ptrs[i]; }); return k.length > 1 ? { x: (k[0].x + k[1].x) / 2, y: (k[0].y + k[1].y) / 2, d: Math.hypot(k[0].x - k[1].x, k[0].y - k[1].y) } : null; }
    cv.addEventListener('pointerdown', function (e) { cv.setPointerCapture(e.pointerId); ptrs[e.pointerId] = { x: e.clientX, y: e.clientY, b: e.button }; last = mid(); });
    cv.addEventListener('pointermove', function (e) {
      var p = ptrs[e.pointerId]; if (!p) return; var c = st.cam, dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (cnt() === 1) {
        if (p.b === 2 || e.shiftKey) pan(dx, dy); else { c.az -= dx * 0.006; c.el = clamp(c.el + dy * 0.005, 0.06, 1.5); }
      } else if (cnt() === 2) {
        p.x = e.clientX; p.y = e.clientY; var m = mid(); if (last) { c.dist = clamp(c.dist * last.d / Math.max(m.d, 1), 8, 9000); pan(m.x - last.x, m.y - last.y); } last = m; return;
      }
      p.x = e.clientX; p.y = e.clientY;
    });
    function up(e) { delete ptrs[e.pointerId]; last = mid(); }
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', function (e) { e.preventDefault(); st.cam.dist = clamp(st.cam.dist * Math.exp(e.deltaY * 0.001), 8, 9000); }, { passive: false });
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    function pan(dx, dy) {
      var c = st.cam, h = c.az + Math.PI, k = c.dist * 0.0016, fx = Math.sin(h), fy = Math.cos(h), rx = Math.cos(h), ry = -Math.sin(h);
      st.follow = false; refreshChips();
      c.tx += (-rx * dx + fx * dy) * k; c.tz -= (-ry * dx + fy * dy) * k;
    }
  }

  /* ---------- UI ---------- */
  var CSS = '#tdf{position:absolute;left:0;top:0;width:100%;height:100vh;height:100dvh;z-index:99999;background:#0b1220;color:#fff;font:14px -apple-system,Segoe UI,Roboto,sans-serif;touch-action:none;user-select:none;-webkit-user-select:none;display:flex;flex-direction:column}' +
    '#tdf .vw{position:relative;flex:1 1 auto;min-height:0;overflow:hidden}' +
    '#tdf canvas{position:absolute;inset:0;width:100%;height:100%;display:block}' +
    '#tdf .tb{flex:none;padding:calc(env(safe-area-inset-top) + 40px) 10px 6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;background:#0b1220}' +
    '#tdf .ttl{font-weight:700;letter-spacing:.5px;margin-right:4px}' +
    '#tdf button,#tdf label.btn{background:#1d2a44;color:#fff;border:1px solid #3a4a6b;border-radius:18px;padding:7px 11px;font:inherit;cursor:pointer}' +
    '#tdf button.on{background:#0a84ff;border-color:#0a84ff}#tdf .x{margin-left:auto;font-size:18px;line-height:1;padding:6px 11px}' +
    '#tdf .st{flex:none;padding:0 12px 8px;font-size:12px;color:#cfe0ff;background:#0b1220;pointer-events:none}' +
    '#tdf .cmp{position:absolute;right:12px;top:12px;width:44px;height:44px;border-radius:50%;background:#0b1220;border:1px solid #3a4a6b;pointer-events:none}' +
    '#tdf .cmp i{position:absolute;inset:0;transition:none}#tdf .cmp i:before{content:"";position:absolute;left:19px;top:5px;border:3px solid transparent;border-bottom:14px solid #ff453a;border-top:0;box-sizing:border-box;width:6px;height:0;border-left-width:3px;border-right-width:3px;border-bottom-width:14px;border-left-color:transparent}' +
    '#tdf .cmp b{position:absolute;left:0;right:0;bottom:3px;text-align:center;font-size:10px}' +
    '#tdf .bt{flex:none;padding:8px 12px max(12px,env(safe-area-inset-bottom));background:#0b1220}' +
    '#tdf .bt .row{display:flex;gap:8px;align-items:center;margin-top:6px}#tdf input[type=range]{flex:1;min-width:0}' +
    '#tdf .hud{font-size:13px;line-height:1.35;min-height:36px}#tdf .sum{font-size:11px;color:#9fb3d9}' +
    '#tdf .tdf-r0{color:#30d158}#tdf .tdf-r1{color:#ff9f0a}#tdf .tdf-r2{color:#ff453a}' +
    '#tdf .leg{font-size:11px;color:#9fb3d9;margin-top:4px}#tdf .leg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin:0 3px 0 8px;vertical-align:-1px}' +
    '#tdf[hidden],#tdf [hidden]{display:none!important}' +
    'html.tdf-on,body.tdf-on{overflow:hidden!important;height:100%!important;margin:0!important;background:#0b1220!important}body.tdf-on>*:not(#tdf){display:none!important}';
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; }
  function chip(label, key) { var b = el('button', '', label); b.onclick = function () { st.show[key] = !st.show[key]; applyShow(); }; b.dataset.k = key; return b; }
  function applyShow() {
    if (st.terrain) st.terrain.material.map = st.show.sat ? (st.satTex || null) : null, st.terrain.material.color.set(st.show.sat && st.satTex ? 0xffffff : 0x6b7b6a), st.terrain.material.needsUpdate = true;
    if (st.bMesh) st.bMesh.visible = st.show.bld;
    if (st.tr) st.tr.visible = st.show.trk;
    refreshChips();
  }
  function refreshChips() {
    ['sat', 'bld', 'trk'].forEach(function (k) { ui.chips[k].classList.toggle('on', !!st.show[k]); });
    ui.follow.classList.toggle('on', !!st.follow);
  }
  function updateHeightButton() {
    var T = st.track; ui.hm.hidden = !T || !(T.hasRel || T.hasAlt);
    ui.hm.textContent = st.heightMode === 'asl' ? '⇅ výška: absolútna' : '⇅ výška: od vzletu';
  }
  function buildUI() {
    if (!document.getElementById('tdf-css')) { var s = el('style'); s.id = 'tdf-css'; s.textContent = CSS; document.head.appendChild(s); }
    var root = el('div'); root.id = 'tdf';
    var cv = el('canvas'), vw = el('div', 'vw'); vw.appendChild(cv);
    var tb = el('div', 'tb'); tb.appendChild(el('span', 'ttl', '3DF'));
    var chips = { sat: chip('🛰 Satelit', 'sat'), bld: chip('🏠 Domy', 'bld'), trk: chip('✈ Dráha', 'trk') };
    tb.appendChild(chips.sat); tb.appendChild(chips.bld); tb.appendChild(chips.trk);
    var retry = el('button', '', '↻ Domy'); retry.hidden = true; tb.appendChild(retry);
    var x = el('button', 'x', '✕'); x.onclick = close; tb.appendChild(x); root.appendChild(tb);
    var status = el('div', 'st', 'načítavam…'); root.appendChild(status);
    var compass = el('div', 'cmp'); compass.appendChild(el('i')); compass.appendChild(el('b', '', 'N')); vw.appendChild(compass); root.appendChild(vw);
    var bt = el('div', 'bt'), flight = el('div'), hud = el('div', 'hud'), sum = el('div', 'sum');
    flight.hidden = true;
    var row = el('div', 'row'), play = el('button', '', '▶'), slider = el('input'); slider.type = 'range'; slider.min = 0; slider.max = 1; slider.step = 0.01; slider.value = 0;
    var spd = el('button', '', '×4'), follow = el('button', '', '🎥'), hm = el('button', '', '⇅'); hm.hidden = true;
    row.appendChild(play); row.appendChild(slider); row.appendChild(spd); row.appendChild(follow);
    flight.appendChild(hud); flight.appendChild(row); var r2 = el('div', 'row'); r2.appendChild(hm); flight.appendChild(r2); flight.appendChild(sum);
    var row2 = el('div', 'row');
    var lab = el('label', 'btn', '📂 Načítať dráhu (SRT/GPX/CSV/JSON)'), fin = el('input'); fin.type = 'file'; fin.accept = '.srt,.gpx,.csv,.json,.geojson,.txt'; fin.style.display = 'none'; lab.appendChild(fin);
    var demo = el('button', '', '▶ Ukážka dráhy');
    row2.appendChild(lab); row2.appendChild(demo);
    var leg = el('div', 'leg'); leg.innerHTML = 'Schematické domy bez striech: <i style="background:#d9d4c7"></i>výška z OSM <i style="background:#b7c2cf"></i>odhad. Dráha: <i style="background:#30d158"></i>OK <i style="background:#ff9f0a"></i>&lt;10 m <i style="background:#ff453a"></i>&lt;3 m od domu';
    bt.appendChild(flight); bt.appendChild(row2); bt.appendChild(leg); root.appendChild(bt);
    document.body.appendChild(root); document.body.classList.add('tdf-on');document.documentElement.classList.add('tdf-on');
    ui = { vw: vw, retry: retry, root: root, cv: cv, status: status, compass: compass, chips: chips, hud: hud, sum: sum, play: play, slider: slider, flight: flight, follow: follow, hm: hm, spd: spd };
    play.onclick = function () { if (!st.track) return; if (!st.playing && st.pos >= st.track.pts.length - 1.01) st.pos = 0; st.playing = !st.playing; play.textContent = st.playing ? '⏸' : '▶'; };
    slider.oninput = function () { st.pos = +slider.value; placeDrone(); updateHud(); };
    var speeds = [1, 4, 16], si = 1; spd.onclick = function () { si = (si + 1) % speeds.length; st.speed = speeds[si]; spd.textContent = '×' + st.speed; }; st.speed = 4;
    follow.onclick = function () { st.follow = !st.follow; if (st.follow) { st.cam.dist = Math.min(st.cam.dist, 120); st.cam.el = 0.45; } refreshChips(); };
    hm.onclick = function () { st.heightMode = st.heightMode === 'asl' ? 'agl' : 'asl'; updateHeightButton(); drawTrack(); updateHud(); };
    fin.onchange = function () {
      var f = fin.files[0]; if (!f) return;
      f.text().then(function (t) { setTrack(parseTrack(f.name, t), f.name); }).catch(function (e) { ui.status.textContent = '⚠ ' + e.message; });
      fin.value = '';
    };
    demo.onclick = function () { setTrack(demoTrack(), 'ukážková dráha'); };
    retry.onclick = function () { loadBuildings().catch(function (e) { setStatus('bld', 'domy: ' + e.message, true); ui.retry.hidden = false; }); };
    bindInput(cv);
  }

  /* ---------- hlavný beh ---------- */
  function defaultState() {
    var o = {};
    try { if (typeof flight !== 'undefined' && flight && flight.lat) { o.lat = flight.lat; o.lon = flight.lon; o.radius = flight.radius; } } catch (e) {}
    try { if (o.lat === undefined && typeof lastSpot !== 'undefined' && lastSpot && lastSpot.lat) { o.lat = lastSpot.lat; o.lon = lastSpot.lon; } } catch (e) {}
    try { if (o.lat === undefined && typeof me !== 'undefined' && me && me.lat) { o.lat = me.lat; o.lon = me.lon; } } catch (e) {}
    try { if (o.lat === undefined && typeof map !== 'undefined' && map.getCenter) { var c = map.getCenter(); o.lat = c.lat; o.lon = c.lng; } } catch (e) {}
    return o;
  }
  async function open(opts) {
    if (st) close();
    opts = Object.assign(defaultState(), opts || {});
    if (!isFinite(opts.lat) || !isFinite(opts.lon)) { alert('3DF: chýba GPS miesto – najprv vyber bod na mape.'); return; }
    st = { lat: +opts.lat, lon: +opts.lon, radius: +opts.radius || 0, status: {}, show: { sat: true, bld: true, trk: true }, buildings: [], pos: 0, playing: false, follow: false, heightMode: 'agl', speed: 4 };
    st.S = clamp(Math.max(st.radius, 300) * 1.1, 350, 2000); st.geo = mkGeo(st.lat, st.lon);
    buildUI();
    try { THREE = THREE || await import(BASE + 'vendor/three.module.min.js'); } catch (e) { ui.status.textContent = '⚠ Chýba vendor/three.module.min.js (' + e.message + ')'; return; }
    var r = new THREE.WebGLRenderer({ canvas: ui.cv, antialias: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); st.renderer = r;
    st.scene = new THREE.Scene(); st.scene.background = new THREE.Color(0x9ec3e6); st.scene.fog = new THREE.Fog(0x9ec3e6, st.S * 2.2, st.S * 7);
    st.camera = new THREE.PerspectiveCamera(55, 1, 1, 30000);
    st.scene.add(new THREE.AmbientLight(0xffffff, 1.35)); var sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(-300, 600, 250); st.scene.add(sun);
    st.cam = { az: Math.PI, el: 0.75, dist: st.S * 1.3, tx: 0, ty: 0, tz: 0 };
    function resize() { var w = ui.vw.clientWidth, h = ui.vw.clientHeight; r.setSize(w, h, false); st.camera.aspect = w / h; st.camera.updateProjectionMatrix(); }
    st.onResize = resize; window.addEventListener('resize', resize); resize();
    refreshChips();
    // GPS bod a rádius doletu
    var pin = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 60, 8), new THREE.MeshBasicMaterial({ color: 0xff453a })); pin.position.y = 30; st.scene.add(pin);
    st.pin = pin;
    // načítanie dát (terén najprv, ostatné paralelne)
    try { await loadTerrain(); } catch (e) { flatTerrain(); setStatus('ter', 'terén nedostupný – plocha (' + e.message + ')', true); }
    buildTerrain();
    if (st.radius > 0) {
      var ring = []; for (var i = 0; i <= 128; i++) { var a = i / 128 * 2 * Math.PI, x = Math.sin(a) * st.radius, y = Math.cos(a) * st.radius; ring.push(new THREE.Vector3(x, st.h(x, y) + 1.5, -y)); }
      st.ringLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), new THREE.LineBasicMaterial({ color: 0xffd60a })); st.scene.add(st.ringLine);
    }
    var p1 = loadSat().catch(function (e) { setStatus('sat', 'satelit: ' + e.message, true); });
    var p2 = loadBuildings().catch(function (e) { setStatus('bld', 'domy: ' + e.message, true); ui.retry.hidden = false; });
    st.last = performance.now();
    (function loop(now) {
      if (!st) return; st.raf = requestAnimationFrame(loop);
      var dt = Math.min(0.1, (now - st.last) / 1000); st.last = now;
      if (st.playing && st.track) {
        var T = st.track, i = Math.floor(st.pos), j = Math.min(i + 1, T.pts.length - 1), seg = Math.max(T.pts[j].t - T.pts[i].t, 0.05);
        st.pos += dt * st.speed / seg; if (st.pos >= T.pts.length - 1) { st.pos = T.pts.length - 1; st.playing = false; ui.play.textContent = '▶'; }
        placeDrone(); updateHud();
      }
      if (st.track && st.track.drone) { var d = st.track.drone, dd = st.camera.position.distanceTo(d.position); d.scale.setScalar(clamp(dd / 70, 1, 25)); }
      camUpdate(); st.renderer.render(st.scene, st.camera);
    })(performance.now());
    await Promise.all([p1, p2]);
    st.ready = true;
    if (opts.track) setTrack(opts.track, opts.trackName || 'dráha');
  }
  function close() {
    if (!st) return;
    cancelAnimationFrame(st.raf); window.removeEventListener('resize', st.onResize);
    try { st.scene.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } }); st.renderer.dispose(); } catch (e) {}
    if (ui && ui.root) ui.root.remove(); document.body.classList.remove('tdf-on');document.documentElement.classList.remove('tdf-on'); ui = null; st = null;
  }
  function attach(o) {
    o = o || {};
    if (document.getElementById('tdf-btn')) return;
    var b = document.createElement('button'); b.id = 'tdf-btn'; b.textContent = '3DF'; b.title = '3D domy a dráha letu';
    b.style.cssText = 'position:fixed;z-index:9990;right:10px;top:' + (o.top || '210px') + ';padding:9px 12px;border-radius:12px;border:1px solid #ffffff55;background:#0a84ff;color:#fff;font:700 14px -apple-system,Segoe UI,sans-serif;box-shadow:0 2px 8px #0006';
    b.onclick = function () { open(o.getState ? o.getState() : {}); };
    document.body.appendChild(b);
  }
  window.ThreeDF = { version: VERSION, open: open, close: close, attach: attach, _parse: parseTrack };
})();
