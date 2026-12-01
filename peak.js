// PEAK: obzor z miesta, kde stojis (alebo z vysky drona), s nazvami vrchov a vzdialenostou od GPS.
// Vysky terenu: Terrain Tiles (AWS Open Data). Nazvy vrchov: mapove dlazdice OpenFreeMap (OpenStreetMap).
// Pouziva premenne z app.js: me, flight, lastSpot, map.
"use strict";

const Peak = (() => {
  const EARTH = 6371000;
  const BEND = 0.13;                        // ohyb svetla v ovzdusi
  const COLUMNS = 2880;                     // stlpec obzoru kazdych 0,125 stupna
  const STEP = 360 / COLUMNS;
  const NEAREST = 80;                       // m: blizsi teren sa do obzoru nerata
  const HEIGHTS = [[2, "Zo zeme"], [30, "30 m"], [50, "50 m"], [120, "120 m"]];
  const RANGES = [30000, 60000, 120000];
  const BANDS = [3000, 7000, 12000, 20000, 35000, 60000, 120001];
  const SHADES = ["#0c2620", "#113229", "#163f36", "#1b4b50", "#245a6d", "#306a86", "#417b99"];
  const MOVED = 60;                         // m: o tolko sa musis posunut, aby sa obzor prepocital
  const NAMES = ["sever", "severovýchod", "východ", "juhovýchod", "juh", "juhozápad", "západ", "severozápad"];
  const SHORT = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];
  const TERRAIN = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
  const MEMORY = 160;                       // najviac tolko stvorcov terenu ostava v telefone

  const rad = (degrees) => degrees * Math.PI / 180;
  const deg = (radians) => radians * 180 / Math.PI;
  const wrap = (angle) => ((angle % 360) + 360) % 360;
  const turn = (from, to) => ((to - from) % 360 + 540) % 360 - 180;
  const far = (metres) => Lookup.formatDistance(metres);
  const whole = (value) => Math.round(value).toLocaleString("sk-SK");

  /* ================= geometria ================= */
  /* Bod vo vzdialenosti d (m) smerom az (stupne od severu). */
  function destination(lat, lon, az, d) {
    const p1 = rad(lat);
    const a = rad(az);
    const s = d / EARTH;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(s) + Math.cos(p1) * Math.sin(s) * Math.cos(a));
    const l2 = rad(lon) + Math.atan2(Math.sin(a) * Math.sin(s) * Math.cos(p1),
      Math.cos(s) - Math.sin(p1) * Math.sin(p2));
    return [deg(p2), deg(l2)];
  }

  /* Smer od prveho bodu k druhemu v stupnoch. */
  function bearing(lat1, lon1, lat2, lon2) {
    const a = rad(lat1);
    const b = rad(lat2);
    const d = rad(lon2 - lon1);
    return wrap(deg(Math.atan2(Math.sin(d) * Math.cos(b),
      Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d))));
  }

  /* Pod akym uhlom (stupne nad vodorovnou) je vidno vysku h vo vzdialenosti d z vysky oka. */
  const elevation = (h, eye, d) => deg(Math.atan2(h - eye - d * d * (1 - BEND) / (2 * EARTH), d));

  /* Vzdialenosti, v ktorych sa na luci cita teren: blizko husto, dalej redsie. */
  function samples(reach) {
    const out = [];
    for (let d = NEAREST; d <= reach; d += Math.max(35, d * 0.004)) out.push(d);
    return out;
  }

  /* ================= teren ================= */
  /* PNG bez prekladania, 8 bitov RGB alebo RGBA -> vysky v metroch (kodovanie Terrarium).
     Cita sa priamo, nie cez canvas: niektore prehliadace pri citani z canvasu pridavaju sum. */
  async function decodeTerrain(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const parts = [];
    let width = 0;
    let height = 0;
    let channels = 0;
    for (let at = 8; at + 8 <= bytes.length;) {
      const length = view.getUint32(at);
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const data = bytes.subarray(at + 8, at + 8 + length);
      if (type === "IHDR") {
        width = view.getUint32(at + 8);
        height = view.getUint32(at + 12);
        channels = { 2: 3, 6: 4 }[data[9]];
        if (data[8] !== 8 || !channels || data[12]) throw new Error("neznámy formát terénu");
      }
      if (type === "IDAT") parts.push(data);
      if (type === "IEND") break;
      at += 12 + length;
    }
    if (width !== 256 || height !== 256 || !parts.length) throw new Error("neúplný súbor terénu");
    const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate"));
    const raw = new Uint8Array(await new Response(stream).arrayBuffer());
    const line = width * channels;
    if (raw.length < (line + 1) * height) throw new Error("neúplný súbor terénu");
    const pixels = new Uint8Array(line * height);
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (line + 1)];
      const from = y * (line + 1) + 1;
      const to = y * line;
      for (let x = 0; x < line; x++) {
        const left = x >= channels ? pixels[to + x - channels] : 0;
        const up = y ? pixels[to + x - line] : 0;
        let guess = 0;
        if (filter === 1) guess = left;
        else if (filter === 2) guess = up;
        else if (filter === 3) guess = (left + up) >> 1;
        else if (filter === 4) {
          const corner = y && x >= channels ? pixels[to + x - line - channels] : 0;
          const p = left + up - corner;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - corner);
          guess = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
        }
        pixels[to + x] = (raw[from + x] + guess) & 255;
      }
    }
    const out = new Int16Array(width * height);
    for (let i = 0; i < out.length; i++) {
      const p = i * channels;
      out[i] = Math.round(pixels[p] * 256 + pixels[p + 1] + pixels[p + 2] / 256 - 32768);
    }
    return out;
  }

  /* Ktore stvorce terenu a mien treba pre dany dosah: {zoom, od, do} v metroch. */
  const terrainPlan = (reach) => [{ zoom: 11, from: 0, to: Math.min(reach, 25000) },
    { zoom: 9, from: 25000, to: reach }].filter((p) => p.to > p.from);
  const namePlan = (reach) => [{ zoom: 12, from: 0, to: 12000 }, { zoom: 11, from: 12000, to: 30000 },
    { zoom: 9, from: 30000, to: Math.min(reach, 60000) }, { zoom: 8, from: 60000, to: reach }]
    .filter((p) => p.to > p.from);

  /* Cisla stvorcov, ktore zasahuju do prstenca medzi vzdialenostami from a to; blizsie su prve. */
  function ring(lat, lon, { zoom, from, to }) {
    const size = 2 ** zoom;
    const edge = (x, y) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / size))) * 180 / Math.PI,
      x / size * 360 - 180];
    return Lookup.tileNumbers(lat, lon, to, zoom).map(([x, y]) => {
      const [north, west] = edge(x, y);
      const [south, east] = edge(x + 1, y + 1);
      const nearest = Lookup.distance(lat, lon, Math.min(north, Math.max(south, lat)),
        Math.min(east, Math.max(west, lon)));
      const farthest = Math.max(...[[north, west], [north, east], [south, west], [south, east]]
        .map(([a, b]) => Lookup.distance(lat, lon, a, b)));
      return { zoom, x, y, nearest, farthest };
    }).filter((t) => t.nearest <= to && t.farthest >= from).sort((a, b) => a.nearest - b.nearest);
  }

  /* Spusti najviac `width` uloh naraz. */
  async function pool(list, width, work) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(width, list.length) }, async () => {
      while (next < list.length) await work(list[next++]);
    }));
  }

  const kept = new Map();                   // stvorce terenu v pamati: "z/x/y" -> Int16Array

  async function terrainTile({ zoom, x, y }) {
    const key = `${zoom}/${x}/${y}`;
    if (kept.has(key)) return;
    const data = await Store.cached(`vyska:${key}`, async () => {
      const response = await fetch(`${TERRAIN}/${key}.png`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`server odpovedal chybou ${response.status}`);
      return decodeTerrain(await response.arrayBuffer());
    });
    if (kept.size >= MEMORY) kept.delete(kept.keys().next().value);
    kept.set(key, data);
  }

  /* Vyska terenu v bode z daneho priblizenia (medzi styrmi susednymi bodmi), alebo null. */
  function heightAt(lat, lon, zoom) {
    const size = 256 * 2 ** zoom;
    const px = (lon + 180) / 360 * size - 0.5;
    const py = (1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2 * size - 0.5;
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const fx = px - x0;
    const fy = py - y0;
    let sum = 0;
    for (let i = 0; i < 4; i++) {
      const x = x0 + (i & 1);
      const y = y0 + (i >> 1);
      const tile = kept.get(`${zoom}/${x >> 8}/${y >> 8}`);
      if (!tile) return null;
      sum += tile[(y & 255) * 256 + (x & 255)] * (i & 1 ? fx : 1 - fx) * (i >> 1 ? fy : 1 - fy);
    }
    return sum;
  }

  /* Vyska v bode d metrov od pozorovatela: blizko z jemnych stvorcov, dalej z hrubsich. */
  const terrain = (lat, lon, d) => (d <= 25000 ? heightAt(lat, lon, 11) ?? heightAt(lat, lon, 9)
    : heightAt(lat, lon, 9) ?? heightAt(lat, lon, 11));

  /* ================= nazvy vrchov ================= */
  async function nameTile({ zoom, x, y }) {
    return Lookup.loadTile("vrch", x, y, { mountain_peak: [1] }, (features) => features
      .filter((f) => f.name && f.lines[0])
      .map((f) => ({ name: f.name, lat: f.lines[0][0][0], lon: f.lines[0][0][1], ele: f.ele, rank: f.rank }))
      // body za okrajom stvorca patria susednemu
      .filter((p) => Math.floor((p.lon + 180) / 360 * 2 ** zoom) === x
        && Math.floor((1 - Math.asinh(Math.tan(rad(p.lat))) / Math.PI) / 2 * 2 ** zoom) === y), zoom);
  }

  /* Ten isty vrch byva vo viacerych priblizeniach: rovnake meno do 400 m sa pocita raz. */
  function addName(names, peak) {
    const same = names.get(peak.name);
    if (!same) names.set(peak.name, [peak]);
    else if (same.every((p) => Lookup.distance(p.lat, p.lon, peak.lat, peak.lon) > 400)) same.push(peak);
  }

  /* Je vrch z miesta vidiet? Vrati ho so vzdialenostou, smerom a uhlom, alebo null. */
  function place(peak, from, eye, reach) {
    const d = Lookup.distance(from.lat, from.lon, peak.lat, peak.lon);
    if (d < 200 || d > reach) return null;
    const ground = terrain(peak.lat, peak.lon, d);
    const ele = Number.isFinite(peak.ele) ? peak.ele : ground;
    if (ele === null || ele === undefined) return null;
    const az = bearing(from.lat, from.lon, peak.lat, peak.lon);
    const angle = elevation(Math.max(ele, ground ?? ele), eye, d);
    const stop = d - Math.max(300, d * 0.03);       // tesne pred vrcholom je jeho vlastny svah
    let before = -90;
    for (let s = NEAREST; s < stop; s += Math.max(35, s * 0.004)) {
      const [lat, lon] = destination(from.lat, from.lon, az, s);
      const h = terrain(lat, lon, s);
      if (h !== null) before = Math.max(before, elevation(h, eye, s));
    }
    if (angle < before - 0.08) return null;
    const score = angle + (peak.rank === 1 ? 0.6 : 0) + Math.min(0.5, Math.max(0, angle - before));
    return { ...peak, ele: Math.round(ele), d, az, angle, score };
  }

  /* Popisy bez prekrytia: najvyraznejsie vrchy maju prednost, rozostup aspon `gap` stupnov. */
  function pickLabels(peaks, gap) {
    const chosen = [];
    [...peaks].sort((a, b) => b.score - a.score).forEach((peak) => {
      if (chosen.every((c) => Math.abs(turn(c.az, peak.az)) >= gap)) chosen.push(peak);
    });
    return chosen;
  }

  /* ================= stav ================= */
  let open = false;
  let from = null;                          // {lat, lon, mine}
  let source = "gps";                       // gps = moja poloha, map = miesto vyznacene v mape
  let wanted = null;                        // zdroj, ktory si pouzivatel vybral sam
  let above = 2;
  let reach = 60000;
  let world = null;                         // vypocitany obzor
  let peaks = [];                           // viditelne vrchy
  let raw = [];                             // vsetky stiahnute vrchy
  let job = 0;                              // cislo poslednej prace; starsia sa zahodi
  let busy = "";
  let problems = {};
  let heading = 0;                          // smer stredu obrazovky
  let fov = 0;                              // sirka zaberu v stupnoch
  let linked = true;                        // obzor sa toci s mobilom
  let sensor = null;                        // smer zo senzora
  let sensorState = "wait";                 // wait, ok, flat, denied
  let offset = null;                        // iPhone: rozdiel medzi uhlom alpha a kompasom
  let fix = 0;                              // rucne dorovnanie kompasu
  let chosen = null;                        // vybrany vrch alebo bod terenu
  let labels = [];                          // popisy pre aktualne priblizenie
  let labelKey = "";
  let hits = [];                            // plochy popisov na obrazovke na tuknutie
  let listOpen = false;
  let frame = 0;
  let dirty = true;
  let shown = "";
  let written = 0;                          // kedy sa naposledy kreslilo
  let opened = 0;
  let lock = null;
  let watch = null;
  let before = null;

  /* ================= kompas ================= */
  const EVENTS = ["deviceorientationabsolute", "deviceorientation"];

  /* Smer a naklonenie zadnej kamery z uhlov telefonu (stupne). Plati na vysku aj na sirku. */
  function camera(alpha, beta, gamma) {
    const [a, b, g] = [rad(alpha), rad(beta), rad(gamma)];
    const east = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
    const north = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
    const up = -Math.cos(b) * Math.cos(g);
    return { az: wrap(deg(Math.atan2(east, north))), level: Math.hypot(east, north), up };
  }

  function onOrientation(event) {
    const { alpha, beta, gamma } = event;
    if (alpha === null || beta === null || gamma === null) return;
    let correction = null;
    if (typeof event.webkitCompassHeading === "number") {
      // iPhone: alpha ma nahodnu nulu; kompas je spolahlivy, kym mobil nie je zvislo
      if (event.webkitCompassAccuracy >= 0 && Math.abs(beta) < 60 && Math.abs(gamma) < 60) {
        const next = wrap(event.webkitCompassHeading + alpha);
        offset = offset === null ? next : wrap(offset + turn(offset, next) * 0.08);
      }
      correction = offset;
    } else if (event.absolute || event.type === "deviceorientationabsolute") {
      correction = 0;
    }
    if (correction === null) {
      if (typeof event.webkitCompassHeading === "number") sensorState = "flat";
      return;
    }
    const view = camera(alpha, beta, gamma);
    // mobil lezi naplocho: smer je tam, kam mieri horny okraj obrazovky
    const turned = (screen.orientation ? screen.orientation.angle : window.orientation) || 0;
    const az = view.level > 0.35 ? view.az : wrap(turned - alpha);
    const next = wrap(az + correction);
    if (sensor === null && linked) heading = wrap(next + fix);
    sensor = next;
    sensorState = "ok";
  }

  function askSensor() {
    // iPhone sa na senzor pyta iba priamo po tuknuti
    const Sensor = window.DeviceOrientationEvent;
    const asked = Sensor && typeof Sensor.requestPermission === "function"
      ? Sensor.requestPermission().catch(() => "denied") : Promise.resolve("granted");
    asked.then((answer) => {
      if (!open) return;
      if (answer !== "granted") {
        sensorState = "denied";
        linked = false;
      } else EVENTS.forEach((type) => window.addEventListener(type, onOrientation));
      dirty = true;
    });
  }

  /* ================= vypocet obzoru ================= */
  const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

  /* Prejde luce do vsetkych smerov; zacne tym, na ktory sa prave pozeras, a priebezne kresli. */
  async function scan(mine) {
    const ground = terrain(from.lat, from.lon, 0);
    if (ground === null) throw new Error("teren pre toto miesto chýba");
    const eye = ground + above;
    const bands = BANDS.filter((limit, i) => i === 0 || BANDS[i - 1] < reach);
    const next = { ground, eye, bands: bands.map(() => ({ angle: new Float32Array(COLUMNS).fill(-90),
      far: new Float32Array(COLUMNS) })), top: new Float32Array(COLUMNS).fill(-90),
      topFar: new Float32Array(COLUMNS), done: new Uint8Array(COLUMNS), highest: 1, missing: 0 };
    const distances = samples(reach);
    const start = Math.round(wrap(heading) / STEP);
    let slice = performance.now();
    for (let n = 0; n < COLUMNS; n++) {
      const column = (start + (n % 2 ? 1 : -1) * Math.ceil(n / 2) + COLUMNS * 2) % COLUMNS;
      const az = column * STEP;
      let band = 0;
      for (const d of distances) {
        while (d >= BANDS[band] && band < bands.length - 1) band++;
        const [lat, lon] = destination(from.lat, from.lon, az, d);
        const h = terrain(lat, lon, d);
        if (h === null) {
          next.missing++;
          continue;
        }
        const angle = elevation(h, eye, d);
        const layer = next.bands[band];
        if (angle > layer.angle[column]) {
          layer.angle[column] = angle;
          layer.far[column] = d;
        }
        if (angle > next.top[column]) {
          next.top[column] = angle;
          next.topFar[column] = d;
        }
      }
      next.done[column] = 1;
      next.highest = Math.max(next.highest, next.top[column]);
      if (performance.now() - slice > 14) {
        if (mine !== job) return false;
        if (!world || world.partial) world = Object.assign(next, { partial: true });
        busy = `Počítam obzor ${Math.round(n / COLUMNS * 100)} %`;
        dirty = true;
        await pause();
        slice = performance.now();
      }
    }
    if (mine !== job) return false;
    next.partial = false;
    world = next;
    dirty = true;
    return true;
  }

  async function placeAll(mine) {
    const found = [];
    let slice = performance.now();
    for (const peak of raw) {
      const seen = place(peak, from, world.eye, reach);
      if (seen) found.push(seen);
      if (performance.now() - slice > 14) {
        if (mine !== job) return;
        await pause();
        slice = performance.now();
      }
    }
    if (mine !== job) return;
    peaks = found.sort((a, b) => a.d - b.d);
    labelKey = "";
    if (chosen && chosen.name) chosen = peaks.find((p) => p.name === chosen.name && p.lat === chosen.lat) || null;
    dirty = true;
  }

  /* Stiahne teren a mena a vypocita obzor pre aktualne miesto, vysku a dosah. */
  async function compute() {
    const mine = ++job;
    problems = {};
    if (!from) {
      busy = "";
      dirty = true;
      return;
    }
    const squares = terrainPlan(reach).flatMap((p) => ring(from.lat, from.lon, p));
    let got = 0;
    let lost = 0;
    let reason = "";
    busy = `Sťahujem terén 0/${squares.length}`;
    dirty = true;
    await pool(squares, 6, async (square) => {
      if (mine !== job) return;
      try {
        await terrainTile(square);
      } catch (error) {
        lost++;
        reason = error.message;
      }
      got++;
      if (mine === job) busy = `Sťahujem terén ${got}/${squares.length}`;
      dirty = true;
    });
    if (mine !== job) return;
    try {
      if (lost === squares.length) throw new Error(reason);
      if (!await scan(mine)) return;
      if (raw.length) await placeAll(mine);               // pri zmene vysky su mena uz po ruke
    } catch (error) {
      busy = "";
      world = null;
      peaks = [];
      const offline = /fetch|network|abort|timed|load failed/i.test(error.message);
      const why = offline ? "server je nedostupný" : error.message;
      problems.terrain = `Terén sa nepodarilo načítať: ${why}. Skús to so signálom.`;
      dirty = true;
      return;
    }
    if (lost) problems.terrain = `Časť terénu chýba (${lost} z ${squares.length} štvorcov).`;

    const tiles = namePlan(reach).flatMap((p) => ring(from.lat, from.lon, p));
    const names = new Map();
    let missed = 0;
    got = 0;
    busy = `Sťahujem názvy vrchov 0/${tiles.length}`;
    dirty = true;
    let refreshed = performance.now();
    await pool(tiles, 6, async (tile) => {
      if (mine !== job) return;
      try {
        (await nameTile(tile)).forEach((p) => addName(names, p));
      } catch (error) {
        missed++;
      }
      got++;
      if (mine === job) busy = `Sťahujem názvy vrchov ${got}/${tiles.length}`;
      dirty = true;
      if (performance.now() - refreshed > 1500 && mine === job) {      // blizke vrchy hned, dalsie pribudaju
        refreshed = performance.now();
        raw = [...names.values()].flat();
        await placeAll(mine);
      }
    });
    if (mine !== job) return;
    raw = [...names.values()].flat();
    await placeAll(mine);
    if (mine !== job) return;
    if (missed) {
      problems.names = missed === tiles.length ? "Názvy vrchov neprišli. Skús to so signálom."
        : "Časť názvov vrchov chýba.";
    }
    busy = "";
    dirty = true;
    Store.trim("vyska:", MEMORY);
  }

  /* ================= miesto ================= */
  const mapPlace = () => lastSpot || (flight && { lat: flight.lat, lon: flight.lon })
    || { lat: before.center.lat, lon: before.center.lng };

  function origin() {
    if (source === "gps") return me ? { lat: me.lat, lon: me.lon, mine: true } : null;
    return { ...mapPlace(), mine: false };
  }

  /* Prepocita, ked sa zmeni miesto (prva poloha, posun, prepnutie). */
  function relocate(force) {
    const next = origin();
    if (!next) return;
    if (!force && from && from.mine === next.mine
      && Lookup.distance(from.lat, from.lon, next.lat, next.lon) < MOVED) return;
    const jumped = !from || Lookup.distance(from.lat, from.lon, next.lat, next.lon) > 500;
    from = next;
    if (jumped) {
      world = null;
      peaks = [];
      raw = [];
      chosen = null;
    }
    compute();
  }

  /* ================= kreslenie ================= */
  const canvas = () => $("#peak-canvas");

  /* Rozmery sceny podla displeja. */
  function scene() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const top = $("#peak-top").getBoundingClientRect().bottom;
    const bottom = $("#peak-panel").getBoundingClientRect().top;
    const room = Math.max(160, bottom - top);
    const labelY = top + Math.max(room * 0.56, Math.min(room - 110, 175));
    // pod horizontom ostane miesto na svetove strany
    const horizon = Math.min(bottom - 34, Math.max(labelY + 70, bottom - Math.max(26, room * 0.14)));
    const perDegree = width / fov;
    // nizke kopce sa zvyraznia, vysoke ostanu ako v skutocnosti
    const highest = world ? world.highest : 3;
    const stretch = Math.min(5, Math.max(1, Math.round((horizon - labelY - 18) / (highest * perDegree) * 2) / 2));
    return { width, height, top, bottom, labelY, horizon, perDegree, stretch };
  }

  const xOf = (s, az) => s.width / 2 + turn(heading, az) * s.perDegree;
  const yOf = (s, angle) => Math.min(s.height + 5, s.horizon - angle * s.perDegree * s.stretch);

  function ridge(g, s, values, done) {
    const left = Math.floor((heading - fov / 2) / STEP) - 1;
    const count = Math.ceil(fov / STEP) + 3;
    g.beginPath();
    g.moveTo(xOf(s, left * STEP), s.height + 5);
    for (let i = 0; i < count; i++) {
      const column = ((left + i) % COLUMNS + COLUMNS) % COLUMNS;
      const x = s.width / 2 + ((left + i) * STEP - heading) * s.perDegree;
      g.lineTo(x, yOf(s, done[column] ? Math.max(values[column], -4) : -4));
    }
    g.lineTo(s.width / 2 + ((left + count - 1) * STEP - heading) * s.perDegree, s.height + 5);
  }

  function draw() {
    const element = canvas();
    const s = scene();
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    if (element.width !== Math.round(s.width * ratio) || element.height !== Math.round(s.height * ratio)) {
      element.width = Math.round(s.width * ratio);
      element.height = Math.round(s.height * ratio);
    }
    const g = element.getContext("2d");
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const sky = g.createLinearGradient(0, 0, 0, s.horizon);
    sky.addColorStop(0, "#060d15");
    sky.addColorStop(1, "#1a3d57");
    g.fillStyle = sky;
    g.fillRect(0, 0, s.width, s.height);
    hits = [];
    if (world) {
      for (let b = world.bands.length - 1; b >= 0; b--) {
        ridge(g, s, world.bands[b].angle, world.done);
        g.closePath();
        g.fillStyle = SHADES[b];
        g.fill();
        g.strokeStyle = "rgba(150, 225, 255, .35)";
        g.lineWidth = 1;
        g.stroke();
      }
      ridge(g, s, world.top, world.done);
      g.strokeStyle = "#7fe3ff";
      g.lineWidth = 1.8;
      g.stroke();
      drawPeaks(g, s);
      drawChosen(g, s);
    }
    drawScale(g, s);
  }

  function drawPeaks(g, s) {
    const gap = 25 / s.perDegree;
    const key = `${gap.toFixed(3)}|${peaks.length}`;
    if (key !== labelKey) {
      labelKey = key;
      labels = pickLabels(peaks, gap);
    }
    const margin = fov / 2 + 2;
    g.fillStyle = "rgba(255, 194, 71, .6)";
    peaks.forEach((p) => {                        // bodka pri kazdom viditelnom vrchu, aj bez popisu
      if (Math.abs(turn(heading, p.az)) > margin) return;
      const [x, y] = [xOf(s, p.az), yOf(s, p.angle)];
      g.beginPath();
      g.arc(x, y, 2.2, 0, 7);
      g.fill();
      hits.push({ x, y, radius: 16, peak: p });
    });
    const tilt = -Math.PI * 0.31;                 // popisy sikmo dohora
    const room = Math.max(70, (s.labelY - s.top - 6) / Math.sin(-tilt));
    labels.forEach((p) => {
      const x = xOf(s, p.az);
      if (x < -150 || x > s.width + 10) return;
      const picked = chosen && chosen.name === p.name && chosen.lat === p.lat;
      g.strokeStyle = picked ? "#ffc247" : "rgba(255, 255, 255, .38)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, s.labelY);
      g.lineTo(x, Math.max(s.labelY, yOf(s, p.angle)));
      g.stroke();
      g.save();
      g.translate(x, s.labelY - 3);
      g.rotate(tilt);
      const distance = far(p.d);
      const high = `${whole(p.ele)} m`;
      g.font = "700 13px -apple-system, system-ui, sans-serif";
      const distanceWidth = g.measureText(distance).width;
      g.font = "600 13px -apple-system, system-ui, sans-serif";
      let name = p.name;
      while (name.length > 4 && g.measureText(name).width + distanceWidth + 12 > room) name = `${name.slice(0, -2)}…`;
      g.textBaseline = "middle";
      g.fillStyle = picked ? "#ffc247" : "#ffffff";
      g.fillText(name, 4, 2);
      let at = 4 + g.measureText(name).width + 7;
      g.font = "700 13px -apple-system, system-ui, sans-serif";
      g.fillStyle = "#ffc247";
      g.fillText(distance, at, 2);
      at += distanceWidth + 6;
      g.font = "11px -apple-system, system-ui, sans-serif";
      if (at + g.measureText(high).width <= room) {
        g.fillStyle = "#9fb8c9";
        g.fillText(high, at, 2);
      }
      g.restore();
      // tuknutie na sikmy popis: niekolko bodov pozdlz textu
      for (let along = 8; along <= Math.min(room, at + 20); along += 22) {
        hits.push({ x: x + Math.cos(tilt) * along, y: s.labelY - 3 + Math.sin(tilt) * along, radius: 15, peak: p });
      }
      hits.push({ x, y: s.labelY + 14, radius: 14, peak: p });
    });
  }

  function drawChosen(g, s) {
    if (!chosen) return;
    const x = xOf(s, chosen.az);
    const y = yOf(s, chosen.angle);
    g.strokeStyle = "#ffc247";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, 8, 0, 7);
    g.stroke();
  }

  function drawScale(g, s) {
    const y = s.bottom - 5;
    g.textAlign = "center";
    g.textBaseline = "bottom";
    const step = fov > 70 ? 15 : fov > 35 ? 10 : 5;
    const first = Math.ceil((heading - fov / 2) / step) * step;
    for (let a = first; a <= heading + fov / 2; a += step) {
      const x = s.width / 2 + (a - heading) * s.perDegree;
      const az = wrap(a);
      const letter = az % 45 === 0 ? SHORT[az / 45] : null;
      g.fillStyle = letter ? "#ffffff" : "#9fc3d8";
      g.font = `${letter ? "800 14px" : "600 11px"} -apple-system, system-ui, sans-serif`;
      g.fillText(letter || `${az}°`, x, y - 7);
      g.fillRect(x - 0.5, y - 5, 1, 5);
    }
    g.fillStyle = "#ffc247";                          // stred zaberu
    g.beginPath();
    g.moveTo(s.width / 2, y - 1);
    g.lineTo(s.width / 2 - 5, y + 5);
    g.lineTo(s.width / 2 + 5, y + 5);
    g.fill();
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
  }

  /* ================= texty okolo ================= */
  const set = (selector, html) => {
    const element = $(selector);
    if (element.dataset.html !== html) {            // bez zbytocnych prepisov, nech sa da tukat
      element.dataset.html = html;
      element.innerHTML = html;
    }
  };

  function compassNote() {
    if (sensorState === "denied") return "Kompas nie je povolený: obzor otáčaj prstom.";
    if (!linked) return "Obzor otáčaš prstom.";
    if (sensor !== null) return fix ? `Kompas s dorovnaním ${fix > 0 ? "+" : "−"}${Math.abs(Math.round(fix))}°`
      : "Mier mobilom na obzor. Ak nesedí, dorovnaj ho prstom.";
    if (sensorState === "flat") return "Nakloň mobil ako pri čítaní, nech sa zorientuje kompas.";
    return Date.now() - opened > 3000 ? "Zariadenie smer neposiela: otáčaj prstom." : "Hľadám kompas…";
  }

  const choice = (act, value, label, active) =>
    `<button data-act="${act}" data-value="${value}" class="${active ? "active" : ""}">${label}</button>`;

  function chips() {
    const heights = HEIGHTS.map(([value, label]) => choice("peak-height", value, label, value === above)).join("");
    return `<div class="peak-row" role="group" aria-label="Výška pohľadu">${heights}</div><div class="peak-row">`
      + choice("peak-source", "gps", "Moja poloha", source === "gps")
      + choice("peak-source", "map", "Miesto v mape", source === "map")
      + `<button data-act="peak-range" aria-label="Dosah">Do ${reach / 1000} km</button></div>`;
  }

  function card() {
    if (!chosen) return "";
    const close = '<button class="icon-button" data-act="peak-unpick" aria-label="Zrušiť výber">'
      + `${icon("close")}</button>`;
    const dir = `${NAMES[Math.round(chosen.az / 45) % 8]} ${Math.round(chosen.az) % 360}°`;
    const gps = `${chosen.lat.toFixed(6)}, ${chosen.lon.toFixed(6)}`;
    const actions = '<div class="peak-actions"><button data-act="peak-map">Na mape</button>'
      + `<button data-act="copy" data-text="${gps}">Kopírovať GPS</button></div>`;
    let title = "Hrebeň v tomto mieste";
    let about = `${dir} · výška asi ${whole(chosen.ele)} m n. m.`;
    if (chosen.name) {
      const rise = chosen.ele - world.eye;
      title = `${chosen.name} · ${whole(chosen.ele)} m n. m.`;
      about = `${dir} · o ${whole(Math.abs(rise))} m ${rise >= 0 ? "vyššie" : "nižšie"} ako `
        + `${above > 2 ? "dron" : "ty"}`;
    }
    return `<div class="peak-card"><div><small>${esc(title)}</small><b>${esc(far(chosen.d))}</b>`
      + `<p>${about} · vzdušnou čiarou</p>${actions}</div>${close}</div>`;
  }

  function list() {
    if (!listOpen) return "";
    const inView = peaks.filter((p) => Math.abs(turn(heading, p.az)) <= fov / 2);
    const rows = inView.map((p) => `<button data-act="peak-pick" data-index="${peaks.indexOf(p)}">`
      + `<span>${esc(p.name)}</span><b>${esc(far(p.d))}</b>`
      + `<small>${whole(p.ele)} m · ${Math.round(p.az) % 360}°</small></button>`);
    return `<header><b>Vrchy v zábere (${inView.length})</b><button class="icon-button" data-act="peak-list" `
      + `aria-label="Zavrieť zoznam">${icon("close")}</button></header><div>${rows.join("")
      || "<p>V tomto smere appka nevidí žiadny pomenovaný vrch.</p>"}</div>`;
  }

  function write() {
    const at = Math.round(wrap(heading)) % 360;
    set("#peak-dir", `<b>${SHORT[Math.round(at / 45) % 8]} ${at}°</b><small>${esc(compassNote())}</small>`);
    $("#peak-follow").classList.toggle("active", linked && sensorState !== "denied");
    const notes = [];
    if (!from) notes.push(source === "gps" ? "Čakám na GPS polohu… Alebo ťukni na Miesto v mape." : "");
    if (busy) notes.push(busy);
    Object.values(problems).forEach((text) => notes.push(text));
    const retry = Object.keys(problems).length && !busy ? ' <button data-act="peak-retry">Skúsiť znova</button>' : "";
    const note = notes.filter(Boolean).join(" ");
    set("#peak-note", note ? `<span>${esc(note)}</span>${retry}` : "");
    $("#peak-note").hidden = !note;
    const where = from ? `${from.lat.toFixed(5)}° N, ${from.lon.toFixed(5)}° E`
      + (world ? ` · ${whole(world.ground)} m + ${above} m` : "")
      + (from.mine && me ? ` · GPS ±${whole(me.accuracy)} m` : "") : "";
    set("#peak-where", esc(where));
    set("#peak-card", card());
    $("#peak-chips").hidden = Boolean(chosen);
    set("#peak-chips", chips());
    set("#peak-list", list());
    $("#peak-list").hidden = !listOpen;
    const stretch = world ? scene().stretch : 1;
    set("#peak-credit", `${stretch > 1 ? `Kopce zvýraznené ${String(stretch).replace(".", ",")}×. ` : ""}`
      + "Orientačné. Výšky: Terrain Tiles (Mapzen, AWS) · Názvy: © OpenStreetMap, OpenFreeMap");
  }

  function tick(time) {
    if (!open) return;
    frame = requestAnimationFrame(tick);
    if (linked && sensor !== null) {
      const goal = wrap(sensor + fix);
      const step = turn(heading, goal);
      if (Math.abs(step) > 0.05) {
        heading = wrap(heading + step * 0.2);
        dirty = true;
      }
    }
    const state = `${sensorState}|${me ? me.time : 0}`;
    if (!dirty && state === shown && time - written < 700) return;
    shown = state;
    written = time;
    dirty = false;
    write();
    draw();
  }

  /* ================= dotyk ================= */
  const fingers = new Map();
  let drag = null;

  const spread = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  function zoomTo(next) {
    fov = Math.min(110, Math.max(15, next));
    dirty = true;
  }

  /* S kompasom prst obzor dorovnava, bez neho ho otaca. */
  function rotate(degrees) {
    if (linked && sensor !== null) {
      fix = turn(0, fix + degrees);
      heading = wrap(sensor + fix);
    } else heading = wrap(heading + degrees);
    dirty = true;
  }

  /* Bod hrebena v smere az, ktory je vidno pod uhlom angle vo vzdialenosti d. */
  function ridgePoint(az, angle, d) {
    const [lat, lon] = destination(from.lat, from.lon, az, d);
    const ele = world.eye + Math.tan(rad(angle)) * d + d * d * (1 - BEND) / (2 * EARTH);
    return { az, angle, d, ele, lat, lon };
  }

  /* Tuknutie do obrazu: vrch, inak hreben pod prstom. */
  function tap(x, y) {
    const hit = hits.map((h) => ({ ...h, gap: Math.hypot(h.x - x, h.y - y) }))
      .filter((h) => h.gap <= h.radius).sort((a, b) => a.gap - b.gap)[0];
    if (hit) {
      chosen = hit.peak;
    } else if (world) {
      const s = scene();
      const az = wrap(heading + (x - s.width / 2) / s.perDegree);
      const column = Math.round(az / STEP) % COLUMNS;
      // najblizsia vrstva, ktora v tomto mieste zakryva obraz
      const layer = world.bands.find((b) => b.angle[column] > -80 && y >= yOf(s, b.angle[column]) - 6);
      chosen = layer && y < s.bottom ? ridgePoint(az, layer.angle[column], layer.far[column]) : null;
    }
    dirty = true;
  }

  function setup() {
    const element = canvas();
    element.addEventListener("pointerdown", (event) => {
      element.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      drag = fingers.size === 1 ? { x: event.clientX, y: event.clientY, moved: false }
        : { pinch: spread(), fov, moved: true };
    });
    element.addEventListener("pointermove", (event) => {
      if (!fingers.has(event.pointerId) || !drag) return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (drag.pinch) {
        if (fingers.size > 1) zoomTo(drag.fov * drag.pinch / Math.max(20, spread()));
        return;
      }
      const dx = event.clientX - drag.x;
      if (!drag.moved && Math.hypot(dx, event.clientY - drag.y) < 8) return;
      drag.moved = true;
      drag.x = event.clientX;
      rotate(-dx * fov / window.innerWidth);
    });
    const release = (event) => {
      if (!fingers.delete(event.pointerId)) return;
      if (drag && !drag.moved && event.type === "pointerup") tap(event.clientX, event.clientY);
      drag = null;
    };
    element.addEventListener("pointerup", release);
    element.addEventListener("pointercancel", release);
    element.addEventListener("wheel", (event) => {
      event.preventDefault();
      zoomTo(fov * (event.deltaY > 0 ? 1.1 : 0.9));
    }, { passive: false });
    window.addEventListener("resize", () => {
      if (!open) return;
      fov = window.innerWidth > window.innerHeight ? 80 : 50;
      dirty = true;
    });
    window.addEventListener("online", () => { if (open && Object.keys(problems).length && !busy) compute(); });
    document.addEventListener("visibilitychange", () => {
      if (open && document.visibilityState === "visible") keepAwake();
    });
  }

  async function keepAwake() {
    try {
      lock = navigator.wakeLock ? await navigator.wakeLock.request("screen") : null;
      if (!open && lock) lock.release();
    } catch (error) {
      lock = null;
    }
  }

  /* ================= ovladanie ================= */
  let ready = false;
  let mark = null;                          // ciara k vrchu na mape

  function unmark() {
    if (mark) mark.remove();
    mark = null;
  }

  function start() {
    if (open) return;
    open = true;
    askSensor();                            // musi byt hned po tuknuti
    if (!ready) {
      setup();
      ready = true;
    }
    if (pick) markSpot(pick.latlng.lat, pick.latlng.lng);     // otvorena karta: to je "miesto v mape"
    closeSheet();
    unmark();
    before = { center: map.getCenter(), zoom: map.getZoom() };
    fov = window.innerWidth > window.innerHeight ? 80 : 50;
    linked = true;
    sensor = null;
    sensorState = "wait";
    offset = null;
    fix = 0;
    chosen = null;
    listOpen = false;
    opened = Date.now();
    source = wanted || (me || !(lastSpot || flight) ? "gps" : "map");
    document.body.classList.add("peak-on");
    $("#peak").hidden = false;
    from = null;
    world = null;
    peaks = [];
    raw = [];
    problems = {};
    busy = "";
    relocate(true);
    watch = setInterval(() => { if (source === "gps") relocate(false); }, 2000);
    keepAwake();
    dirty = true;
    frame = requestAnimationFrame(tick);
  }

  function stop() {
    if (!open) return;
    open = false;
    job++;
    cancelAnimationFrame(frame);
    clearInterval(watch);
    EVENTS.forEach((type) => window.removeEventListener(type, onOrientation));
    if (lock) lock.release().catch(() => {});
    lock = null;
    fingers.clear();
    drag = null;
    document.body.classList.remove("peak-on");
    $("#peak").hidden = true;
  }

  /* Zavrie obzor a ukaze vybrany vrch na mape s ciarou a vzdialenostou. */
  function showOnMap() {
    if (!chosen || !from) return;
    const peak = chosen;
    const start = [from.lat, from.lon];
    stop();
    unmark();
    follow = false;                         // mapa prestane sledovat polohu (premenne z app.js)
    updateLocateButton();
    const end = [peak.lat, peak.lon];
    const line = L.polyline([start, end], { color: "#ffc247", weight: 3, dashArray: "8 8", interactive: false });
    const point = L.circleMarker(end, { radius: 8, color: "#ffc247", weight: 3, fillColor: "#04131c", fillOpacity: .8 })
      .bindTooltip(`${esc(peak.name || "Hrebeň")} · ${esc(far(peak.d))}`, { permanent: true, direction: "top",
        offset: [0, -8], className: "peak-tip", interactive: true });
    point.on("click", unmark);
    mark = L.layerGroup([line, point]).addTo(map);
    map.fitBounds([start, end], { padding: [60, 90], maxZoom: 15 });
    toast("Ťukni na žltý bod, čiara zmizne.");
  }

  function action(name, button) {
    if (name === "peak") start();
    if (!open) return;
    if (name === "peak-close") stop();
    if (name === "peak-height" && Number(button.dataset.value) !== above) {
      above = Number(button.dataset.value);
      compute();
    }
    if (name === "peak-range") {
      reach = RANGES[(RANGES.indexOf(reach) + 1) % RANGES.length];
      world = null;
      compute();
    }
    if (name === "peak-source" && button.dataset.value !== source) {
      source = button.dataset.value;
      wanted = source;
      from = null;
      world = null;
      peaks = [];
      raw = [];
      chosen = null;
      job++;
      busy = "";
      relocate(true);
    }
    if (name === "peak-follow") {
      if (sensorState === "denied") {
        toast("Kompas nie je povolený. Zavri appku úplne, otvor ju znova a povoľ Pohyb a orientáciu.");
      } else {
        linked = !linked || Boolean(fix);
        fix = 0;
        if (linked && sensor !== null) heading = sensor;
      }
    }
    if (name === "peak-in") zoomTo(fov / 1.35);
    if (name === "peak-out") zoomTo(fov * 1.35);
    if (name === "peak-list") listOpen = !listOpen;
    if (name === "peak-pick") {
      chosen = peaks[Number(button.dataset.index)] || null;
      listOpen = false;
      if (chosen) {
        linked = false;
        heading = chosen.az;
      }
    }
    if (name === "peak-unpick") chosen = null;
    if (name === "peak-retry") compute();
    if (name === "peak-map") showOnMap();
    dirty = true;
  }

  /* Pre skusky. */
  const debug = () => ({ open, from, source, above, reach, heading, fov, linked, sensor, sensorState, fix, busy,
    problems: { ...problems }, peaks, labels, chosen, hits,
    world: world && { ground: world.ground, eye: world.eye, partial: world.partial, highest: world.highest,
      missing: world.missing, top: world.top, topFar: world.topFar },
    screen: world ? scene() : null });

  return { action, start, stop, debug, camera, decodeTerrain, destination, bearing, elevation, pickLabels, ring,
    terrainPlan, namePlan };
})();
