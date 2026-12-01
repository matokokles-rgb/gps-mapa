// Farebna mapa: zelena, oranzova a cervena vnutri kruhu akcneho radiusu a vrstva vsetkych uradnych zon.
// Cita uradne zony (airspace.js), mapove dlazdice (OpenFreeMap) a z Overpass letiska, vaznice a stat.
// Iba radi. Zelena sa kresli iba tam, kde su vsetky udaje nacitane a overene; vsetko ostatne je oranzove.
"use strict";

const Zones = (() => {
  const GREEN = "#12d65a";
  const ORANGE = "#ff9500";
  const RED = "#ff1744";
  const LAYERS = { landuse: [3], landcover: [3], park: [3], building: [3], aeroway: [2, 3], boundary: [2] };
  // obytne, priemyselne, obchodne a rekreacne uzemia (odstup 150 m v A3)
  const BUILT = new Set(["residential", "commercial", "industrial", "retail", "garages", "school", "university",
    "college", "kindergarten", "hospital", "stadium", "pitch", "playground", "track", "theme_park", "zoo",
    "bus_station", "quarry"]);
  const PEOPLE = new Set(["park", "garden", "allotments", "golf_course", "recreation_ground", "village_green"]);
  const RETRY = [20, 45, 90, 180, 300, 300];  // s: dalsie pokusy, ked sa cast mapy nenacita
  const MOST_TILES = 48;

  let layer = null;
  let overview = null;                // vrstva vsetkych uradnych zon
  let area = null;                    // prave zobrazeny kruh a jeho udaje
  let notify = () => {};

  const round = (n) => Math.round(n * 1e5) / 1e5;
  const radians = (n) => n * Math.PI / 180;

  /* [farba, odstup v metroch] podla skupiny a podkategorie; null = nekresli sa. */
  function style(name, sub) {
    if (name === "built") {
      if (sub === "A3") return [RED, 150];
      return sub ? null : [ORANGE, 150];
    }
    if (name === "house") return sub === "A3" || !sub ? [ORANGE, 150] : null;
    const orange = { reserve: 0, military: 100, air: 100, airfield: 5500, heliport: 500, prison: 150,
      border: Airspace.BORDER };
    return name in orange ? [ORANGE, orange[name]] : null;
  }

  /* Do ktorej skupiny patri prvok z dlazdice; "" = nezaujima nas. */
  function group({ layer: name, className, subclass, level, maritime }) {
    const kind = String(className || "");
    if (name === "building") return "house";
    if (name === "aeroway") return "air";
    if (name === "boundary") return Number(level) === 2 && !Number(maritime) ? "border" : "";
    if (name === "landcover") return PEOPLE.has(subclass) ? "built" : "";
    if (name === "landuse") {
      if (kind === "military") return "military";
      return BUILT.has(kind) ? "built" : "";
    }
    if (/vodohosp|vodn|water|hygien/i.test(kind)) return "";            // ochrana vod sa letu netyka
    return "reserve";
  }

  /* Z dlazdice ostane iba to, co sa kresli. Toto sa uklada v telefone. */
  function compact(features) {
    return features.flatMap((f) => {
      const g = group(f);
      if (!g) return [];
      return [{ g, open: f.layer === "boundary",
        l: f.lines.map((line) => line.map(([lat, lon]) => [round(lat), round(lon)])) }];
    });
  }

  /* Letiska, heliporty a vaznice z Overpass. */
  function objects(elements) {
    return elements.flatMap((e) => {
      const tags = e.tags || {};
      if (e.type === "area") return [];
      const g = tags.amenity === "prison" ? "prison" : tags.aeroway === "aerodrome" ? "airfield" : "heliport";
      let parts;
      if (e.type === "node") parts = [[e]];
      else if (e.type === "way") parts = [e.geometry || []];
      else parts = (e.members || []).map((m) => m.geometry || []);
      const l = parts.map((p) => p.filter(Boolean).map((q) => [round(q.lat), round(q.lon)])).filter((p) => p.length);
      return l.length ? [{ g, open: false, code: tags.icao || "", l }] : [];
    });
  }

  /* Doplni obdlznik okolo prvku, aby sa pri kresleni dali preskocit vzdialene. */
  function boxed(items) {
    return items.map((item) => {
      const box = [90, 180, -90, -180];
      item.l.forEach((line) => line.forEach(([lat, lon]) => {
        box[0] = Math.min(box[0], lat);
        box[1] = Math.min(box[1], lon);
        box[2] = Math.max(box[2], lat);
        box[3] = Math.max(box[3], lon);
      }));
      return { ...item, box };
    });
  }

  const lonOf = (x, size) => x / size * 360 - 180;
  const latOf = (y, size) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / size))) * 180 / Math.PI;

  /* Cisla dlazdic, ktore zasahuju do kruhu. */
  function tilesIn(lat, lon, radius, zoom) {
    const size = 2 ** zoom;
    return Lookup.tileNumbers(lat, lon, radius, zoom).filter(([x, y]) => {
      const nearLat = Math.min(Math.max(lat, latOf(y + 1, size)), latOf(y, size));
      const nearLon = Math.min(Math.max(lon, lonOf(x, size)), lonOf(x + 1, size));
      return Lookup.distance(lat, lon, nearLat, nearLon) <= radius;
    });
  }

  /* Smie sa v tomto kruhu vobec ukazat zelena? */
  const trusted = () => area.country === "SK" && Airspace.status().ok;

  /* Prepocita, ktore casti kruhu su na nasej strane hranice a maju nacitanu mapu. */
  function connect() {
    if (!area || !trusted()) {
      if (area) area.reach = null;
      return;
    }
    const size = 2 ** area.zoom;
    const done = new Set(area.tiles.filter((t) => t.data).map((t) => `${t.x}/${t.y}`));
    const known = (lat, lon) => done.has(`${Math.floor((lon + 180) / 360 * size)}/`
      + `${Math.floor((1 - Math.asinh(Math.tan(radians(lat))) / Math.PI) / 2 * size)}`);
    const borders = area.tiles.flatMap((t) => (t.data || []).filter((i) => i.g === "border").flatMap((i) => i.l));
    area.reach = Airspace.reach(area.lat, area.lon, area.radius, borders, known);
  }

  /* Nakresli jednu dlazdicu farebnej vrstvy. */
  function paint(canvas) {
    const ctx = canvas.getContext("2d");
    const ratio = canvas.width / 256;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, 256, 256);
    if (!area) return;
    const { x, y, z } = canvas.coords;
    const size = 2 ** z;
    const scale = 256 * size;
    const px = (lon) => (lon + 180) / 360 * scale - x * 256;
    const py = (lat) => (1 - Math.asinh(Math.tan(radians(lat))) / Math.PI) / 2 * scale - y * 256;
    const perMetre = scale / (40075017 * Math.cos(radians(area.lat)));
    const cx = px(area.lon);
    const cy = py(area.lat);
    const r = area.radius * perMetre;
    // dlazdica mimo kruhu ostane prazdna
    if (Math.hypot(Math.max(-cx, 0, cx - 256), Math.max(-cy, 0, cy - 256)) > r) return;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.clip();
    ctx.fillStyle = Airspace.height(area.height) > Airspace.OPEN_MAX ? RED : ORANGE;
    ctx.fillRect(0, 0, 256, 256);
    if (Airspace.height(area.height) > Airspace.OPEN_MAX) {
      ctx.restore();
      return;
    }
    if (area.reach) {                           // zelena iba na overenych stvorcekoch, po riadkoch
      const { n, south, west, stepLat, stepLon, open } = area.reach;
      ctx.fillStyle = GREEN;
      for (let row = 0; row < n; row++) {
        const top = py(south + (row + 1) * stepLat);
        const bottom = py(south + row * stepLat);
        if (bottom < 0 || top > 256) continue;
        for (let from = 0; from < n; from++) {
          if (!open[row * n + from]) continue;
          let to = from;
          while (to + 1 < n && open[row * n + to + 1]) to++;
          const left = px(west + from * stepLon);
          ctx.fillRect(left, top - 0.3, px(west + (to + 1) * stepLon) - left, bottom - top + 0.6);
          from = to;
        }
      }
    }

    const south = latOf(y + 1, size);
    const north = latOf(y, size);
    const west = lonOf(x, size);
    const east = lonOf(x + 1, size);
    // lezi obdlznik (aj so svojim odstupom v metroch) v tejto dlazdici?
    const visible = (box, metres) => {
      const high = metres / 110540;
      const wide = metres / (111320 * Math.cos(radians(area.lat)));
      return !(box[2] < south - high || box[0] > north + high || box[3] < west - wide || box[1] > east + wide);
    };
    const trace = (path, line) => {
      path.moveTo(px(line[0][1]), py(line[0][0]));
      if (line.length === 1) path.lineTo(px(line[0][1]) + 0.01, py(line[0][0]));
      else for (let i = 1; i < line.length; i++) path.lineTo(px(line[i][1]), py(line[i][0]));
    };
    const surfaces = {};
    const strokes = {};
    const add = (item) => {
      const rule = style(item.g, area.sub);
      if (!rule || !visible(item.box, rule[1] + 30)) return;
      // letiska zo zoznamu uz pokryvaju uradne zony
      if (item.g === "airfield" && Airspace.zones().length && Preflight.AIRPORTS.some((a) => a.code === item.code)) {
        return;
      }
      item.l.forEach((line) => {
        const first = line[0];
        const last = line[line.length - 1];
        const closed = !item.open && line.length > 3 && first[0] === last[0] && first[1] === last[1];
        const target = closed ? surfaces : strokes;
        trace(target[item.g] || (target[item.g] = new Path2D()), line);
      });
    };
    area.tiles.forEach((t) => (t.data || []).forEach(add));
    (area.extra || []).forEach(add);

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const draw = (color) => {
      const names = new Set([...Object.keys(surfaces), ...Object.keys(strokes)]);
      names.forEach((name) => {
        const [own, keep] = style(name, area.sub);
        if (own !== color) return;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        if (surfaces[name]) {
          ctx.fill(surfaces[name]);
          if (keep) {
            ctx.lineWidth = 2 * keep * perMetre;
            ctx.stroke(surfaces[name]);
          }
        }
        if (strokes[name]) {
          ctx.lineWidth = Math.max(2, 2 * (keep || 20) * perMetre);
          ctx.stroke(strokes[name]);
        }
      });
    };

    const official = Airspace.zones().flatMap((zone) => {
      const color = visible(zone.box, 100) ? Airspace.active(zone, area) : "";
      if (!color) return [];
      const paths = zone.shapes.map((rings) => {
        const path = new Path2D();
        rings.forEach((ring) => { trace(path, ring); path.closePath(); });
        return path;
      });
      return [{ color, paths }];
    });
    const fill = (color) => {
      ctx.fillStyle = color === "red" ? RED : ORANGE;
      official.filter((o) => o.color === color).forEach((o) => o.paths.forEach((p) => ctx.fill(p, "evenodd")));
    };

    draw(ORANGE);
    ctx.strokeStyle = ORANGE;                   // pas tesne za hranicou uradnej zony
    ctx.lineWidth = Math.max(2, 100 * perMetre);
    official.forEach((o) => o.paths.forEach((p) => ctx.stroke(p)));
    fill("orange");
    draw(RED);
    fill("red");
    // bez uradnych zon aspon pasma letisk zo zoznamu
    ctx.fillStyle = RED;
    area.airports.forEach((a) => {
      if (Airspace.zones().length) return;
      ctx.beginPath();
      ctx.arc(px(a.lon), py(a.lat), a.circle * perMetre, 0, 2 * Math.PI);
      ctx.fill();
    });
    ctx.restore();
  }

  function repaint() {
    connect();
    if (area) area.picture = null;
    if (layer && layer.getContainer()) layer.getContainer().querySelectorAll("canvas").forEach((c) => paint(c));
  }

  /* Cely kruh nakresleny do jedneho obrazka tymi istymi pravidlami ako mapa; cita z neho kompas. */
  function picture() {
    if (area.picture) return area.picture;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    // priblizenie, pri ktorom ma polomer kruhu 128 z 256 bodov dlazdice
    const z = Math.log2(128 * 40075017 * Math.cos(radians(area.lat)) / area.radius / 256);
    const size = 2 ** z;
    const x = (area.lon + 180) / 360 * size - 0.5;
    const y = (1 - Math.asinh(Math.tan(radians(area.lat))) / Math.PI) / 2 * size - 0.5;
    canvas.coords = { x, y, z };
    paint(canvas);
    area.picture = { data: ctx.getImageData(0, 0, 512, 512).data, x, y, size };
    return area.picture;
  }

  /* Farby na priamke od bodu danym smerom (stupne od severu) po okraj kruhu.
     Vrati [{color, from, to}] v metroch; prazdne pole = bod je mimo kruhu. */
  function ahead(lat, lon, bearing) {
    if (!area) return [];
    const { data, x, y, size } = picture();
    const step = area.radius / 256;                       // jeden bod obrazka
    const north = Math.cos(radians(bearing)) / 110540;
    const east = Math.sin(radians(bearing)) / (111320 * Math.cos(radians(lat)));
    const parts = [];
    for (let metres = 0; metres <= 2 * area.radius; metres += step) {
      const a = lat + metres * north;
      const o = lon + metres * east;
      if (Lookup.distance(area.lat, area.lon, a, o) > area.radius - step) break;
      const column = Math.floor(((o + 180) / 360 * size - x) * 512);
      const row = Math.floor(((1 - Math.asinh(Math.tan(radians(a))) / Math.PI) / 2 * size - y) * 512);
      const at = (row * 512 + column) * 4;
      if (!(data[at + 3] > 127)) break;
      const color = data[at + 1] > data[at] ? "green" : data[at + 1] > 90 ? "orange" : "red";
      const last = parts[parts.length - 1];
      if (last && last.color === color) last.to = metres + step;
      else parts.push({ color, from: metres, to: metres + step });
    }
    // jediny bod na rozhrani dvoch farieb je iba rozmazany okraj: pripoji sa k prisnejsiemu susedovi
    const weight = { green: 0, orange: 1, red: 2 };
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts.length < 2 || parts[i].to - parts[i].from > step * 1.5) continue;
      const before = parts[i - 1];
      const after = parts[i + 1];
      if (before && (!after || weight[before.color] >= weight[after.color])) before.to = parts[i].to;
      else after.from = parts[i].from;
      parts.splice(i, 1);
    }
    return parts.reduce((all, part) => {
      const last = all[all.length - 1];
      if (last && last.color === part.color) last.to = part.to;
      else all.push(part);
      return all;
    }, []);
  }

  function report() {
    if (!area) return;
    const status = Airspace.status();
    const start = Airspace.at(area.lat, area.lon, area);
    area.airports.filter((a) => a.inside && !Airspace.zones().length)
      .forEach((a) => start.push({ color: "red", zone: { id: a.title, ban: false } }));
    notify({
      loading: area.loading,
      done: area.tiles.filter((t) => t.data).length,
      total: area.tiles.length,
      failed: area.tiles.filter((t) => t.failed).length,
      extra: area.extraState,
      retry: Boolean(area.timer),
      country: area.country,
      rough: area.zoom < 13,
      border: area.tiles.some((t) => (t.data || []).some((i) => i.g === "border")),
      status,
      start,
      sub: area.sub,
      height: Airspace.height(area.height),
    });
  }

  async function loadExtra(current) {
    current.extraState = "busy";
    const at = `${current.lat.toFixed(5)},${current.lon.toFixed(5)}`;
    const metres = Math.round(current.radius);
    const around = (more) => `(around:${metres + more},${at})`;
    const data = `[out:json][timeout:20];(nwr${around(5500)}[aeroway=aerodrome];`
      + `nwr${around(500)}[aeroway~"^(heliport|helipad)$"];nwr${around(150)}[amenity=prison];);out geom;`
      + `is_in(${at})->.a;area.a["ISO3166-1"="SK"];out ids;`;
    try {
      const found = await Store.cached(`zon2x:${at}:${metres}`, async () => {
        const answer = await Lookup.overpass(data, { limit: 25000 });
        const elements = answer.elements || [];
        return { country: elements.some((e) => e.type === "area") ? "SK" : "other", items: objects(elements) };
      });
      current.extra = boxed(found.items);
      current.country = found.country;
      current.extraState = "ok";
    } catch (error) {
      current.extraState = "failed";
    }
    if (area !== current) return;
    later(current);
    repaint();
    report();
  }

  const missing = (current) => current.extraState === "failed" || current.tiles.some((t) => t.failed);

  /* Ked sa cast mapy nenacitala, appka to o chvilu skusi sama a farby doplni. */
  function later(current) {
    if (area !== current || current.timer || current.loading || current.extraState === "busy") return;
    if (!missing(current)) {
      current.tries = 0;
      return;
    }
    const wait = RETRY[current.tries];
    if (!wait) return;
    current.timer = setTimeout(() => {
      current.timer = null;
      if (area !== current) return;
      if (document.hidden) {                    // kym appka nie je na obrazovke, pocka
        later(current);
        return;
      }
      current.tries += 1;
      load(current);
    }, wait * 1000);
  }

  /* Stiahne chybajuce dlazdice, vzdy najviac sest naraz. */
  async function load(current) {
    if (current.loading) return;
    clearTimeout(current.timer);
    current.timer = null;
    current.loading = true;
    const queue = current.tiles.filter((t) => !t.data);
    queue.forEach((t) => { t.failed = false; });
    if (!current.extra && current.extraState !== "busy") loadExtra(current);
    Airspace.load().then(() => {
      if (area !== current) return;
      repaint();
      report();
    });
    report();
    let count = 0;
    const worker = async () => {
      while (queue.length && area === current) {
        const t = queue.shift();
        try {
          t.data = boxed(await Lookup.loadTile("zon2", t.x, t.y, LAYERS, compact, current.zoom));
        } catch (error) {
          t.failed = true;
        }
        if (area !== current) return;
        report();
        if (++count % 8 === 0) repaint();
      }
    };
    await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
    if (area !== current) return;
    current.loading = false;
    later(current);
    repaint();
    report();
  }

  function pane(map) {
    if (map.getPane("zones")) return;
    const box = map.createPane("zones");        // nad podkladom, pod ciarami a znackami
    box.style.zIndex = 350;
    box.style.pointerEvents = "none";
  }

  function create(map) {
    pane(map);
    const Colors = L.GridLayer.extend({
      createTile(coords) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 256 * Math.min(2, window.devicePixelRatio || 1);
        canvas.coords = coords;
        paint(canvas);
        return canvas;
      },
    });
    layer = new Colors({ pane: "zones", opacity: .42, maxZoom: 19, keepBuffer: 1, updateWhenZooming: false })
      .addTo(map);
  }

  /* flight = {lat, lon, radius}; options = {sub, height, from}; onChange dostane stav kontroly. */
  function show(map, flight, options, onChange) {
    notify = onChange;
    const { lat, lon, radius } = flight;
    const key = [lat.toFixed(5), lon.toFixed(5), Math.round(radius)].join(",");
    if (!layer) create(map);
    if (area && area.key === key) {             // to iste miesto: staci prekreslit pre novu vysku a dron
      Object.assign(area, options);
      repaint();
      report();
      return;
    }
    // co najpodrobnejsie dlazdice, ale nie viac nez MOST_TILES
    // dlazdice sa beru aj kusok za kruhom, aby bolo vidno hranicu, ktora do pasu pri nom zasahuje
    const reach = radius + Airspace.BORDER;
    let zoom = 14;
    let numbers = tilesIn(lat, lon, reach, zoom);
    while (numbers.length > MOST_TILES && zoom > 10) {
      zoom -= 1;
      numbers = tilesIn(lat, lon, reach, zoom);
    }
    if (area) clearTimeout(area.timer);
    area = { key, lat, lon, radius, ...options, zoom, extra: null, extraState: "", country: "", reach: null,
      loading: false, timer: null, tries: 0, airports: Preflight.airports(lat, lon, radius),
      tiles: numbers.map(([x, y]) => ({ x, y, data: null, failed: false })) };
    repaint();
    load(area);
  }

  function retry() {
    if (area && !area.loading) {
      area.tries = 0;
      Airspace.load(true);
      load(area);
    }
  }

  function clear() {
    if (area) clearTimeout(area.timer);
    area = null;
    if (layer) layer.remove();
    layer = null;
  }

  /* Vsetky uradne zony na celom Slovensku. Funguje aj bez signalu, ked su zony ulozene.
     Vrati text pre pouzivatela; druhe zavolanie vrstvu skryje. */
  async function toggleAll(map, options) {
    if (overview) {
      overview.remove();
      overview = null;
      return { on: false, text: "Úradné zóny sú skryté." };
    }
    await Airspace.load();
    if (!Airspace.zones().length) return { on: false, text: Airspace.status().text };
    if (overview) return { on: true, text: "" };
    pane(map);
    const renderer = L.canvas({ pane: "zones", padding: .3 });
    overview = L.layerGroup();
    Airspace.zones().map((zone) => ({ zone, color: Airspace.active(zone, options) })).filter((z) => z.color)
      .sort((a, b) => Number(a.color === "red") - Number(b.color === "red"))
      .forEach(({ zone, color }) => {
        const paint_ = color === "red" ? RED : ORANGE;
        zone.shapes.forEach((rings) => {
          L.polygon(rings, { renderer, color: paint_, weight: 1.5, fillColor: paint_, fillOpacity: .22,
            interactive: false }).addTo(overview);
        });
      });
    overview.addTo(map);
    return { on: true, text: `Úradné zóny do ${Airspace.height(options.height)} m. Nezafarbené miesto ešte nie je `
      + `zelené. ${Airspace.status().text}` };
  }

  /* Po zmene vysky prekresli vrstvu vsetkych zon, ak je zapnuta. */
  function refreshAll(map, options) {
    if (!overview) return;
    overview.remove();
    overview = null;
    toggleAll(map, options);
  }

  return { show, retry, clear, toggleAll, refreshAll, ahead };
})();
