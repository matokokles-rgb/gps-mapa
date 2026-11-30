// Farebny dolet drona: zelena, oranzova a cervena vnutri kruhu akcneho radiusu.
// Cita mapove dlazdice (OpenFreeMap), zoznam letisk a z Overpass elektricke vedenia a vaznice.
// Iba radi. Zelena znamena len to, ze appka v udajoch nenasla prekazku.
"use strict";

const Zones = (() => {
  const GREEN = "#12d65a";
  const ORANGE = "#ff9500";
  const RED = "#ff1744";
  const GREY = "#7d8894";
  const LAYERS = { landuse: [3], landcover: [3], park: [3], building: [3], transportation: [2], aeroway: [2, 3] };
  const BUILT = new Set(["residential", "commercial", "industrial", "retail", "garages", "school", "university",
    "college", "kindergarten", "hospital", "cemetery", "stadium", "pitch", "playground", "track", "theme_park",
    "zoo", "railway", "bus_station", "quarry", "dam"]);
  const PEOPLE = new Set(["park", "garden", "allotments", "golf_course", "recreation_ground", "village_green"]);
  const SERVERS = ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter"];
  const MOST_TILES = 48;
  // skupina: [farba, odstup v metroch okolo objektu]; poradie urcuje, co prekryje co (cervena je posledna)
  const STYLE = {
    park: [ORANGE, 0], built: [ORANGE, 30], road: [ORANGE, 40], highway: [ORANGE, 60], power: [ORANGE, 60],
    reserve: [RED, 0], military: [RED, 100], air: [RED, 300], prison: [RED, 150],
  };

  let layer = null;
  let area = null;                    // prave zobrazeny kruh a jeho udaje
  let notify = () => {};

  const round = (n) => Math.round(n * 1e5) / 1e5;
  const radians = (n) => n * Math.PI / 180;

  /* Do ktorej skupiny patri prvok z dlazdice; "" = nezaujima nas. */
  function group({ layer: name, className, subclass }) {
    const kind = String(className || "");
    if (name === "building") return "built";
    if (name === "aeroway") return "air";
    if (name === "landcover") return PEOPLE.has(subclass) ? "built" : "";
    if (name === "landuse") {
      if (kind === "military") return "military";
      return BUILT.has(kind) ? "built" : "";
    }
    if (name === "transportation") {
      if (kind === "motorway" || kind === "trunk") return "highway";
      return kind === "primary" || kind === "secondary" || kind === "rail" ? "road" : "";
    }
    if (/vodohosp|vodn|water|hygien/i.test(kind)) return "";            // ochrana vod sa letu netyka
    return /national_park|nature_reserve|rezerv|n[aá]rodn|pamiatk/i.test(kind) ? "reserve" : "park";
  }

  /* Z dlazdice ostane iba to, co sa kresli. Toto sa uklada v telefone. */
  function compact(features) {
    return features.flatMap((f) => {
      const g = group(f);
      if (!g) return [];
      return [{ g, open: f.layer === "transportation",
        l: f.lines.map((line) => line.map(([lat, lon]) => [round(lat), round(lon)])) }];
    });
  }

  /* Elektricke vedenia a vaznice z Overpass. */
  function wires(elements) {
    return elements.flatMap((e) => {
      const prison = Boolean(e.tags) && e.tags.amenity === "prison";
      let parts;
      if (e.type === "node") parts = [[e]];
      else if (e.type === "way") parts = [e.geometry || []];
      else parts = (e.members || []).map((m) => m.geometry || []);
      const l = parts.map((p) => p.filter(Boolean).map((q) => [round(q.lat), round(q.lon)])).filter((p) => p.length);
      return l.length ? [{ g: prison ? "prison" : "power", open: !prison, l }] : [];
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
    ctx.fillStyle = GREY;                       // neoverene
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = GREEN;                      // zelena iba tam, kde sa mapa nacitala
    const done = area.tiles.filter((t) => t.data);
    const own = 2 ** area.zoom;
    done.forEach((t) => {
      const left = px(lonOf(t.x, own));
      const top = py(latOf(t.y, own));
      const right = px(lonOf(t.x + 1, own));
      const bottom = py(latOf(t.y + 1, own));
      ctx.fillRect(left - 0.5, top - 0.5, right - left + 1, bottom - top + 1);
    });

    // co lezi blizsie nez 350 m od dlazdice, moze do nej svojim odstupom zasahovat
    const high = 350 / 110540;
    const wide = 350 / (111320 * Math.cos(radians(area.lat)));
    const south = latOf(y + 1, size) - high;
    const north = latOf(y, size) + high;
    const west = lonOf(x, size) - wide;
    const east = lonOf(x + 1, size) + wide;
    const surfaces = {};
    const strokes = {};
    const add = (item) => {
      const [minLat, minLon, maxLat, maxLon] = item.box;
      if (maxLat < south || minLat > north || maxLon < west || minLon > east) return;
      item.l.forEach((line) => {
        const first = line[0];
        const last = line[line.length - 1];
        const closed = !item.open && line.length > 3 && first[0] === last[0] && first[1] === last[1];
        const target = closed ? surfaces : strokes;
        const path = target[item.g] || (target[item.g] = new Path2D());
        path.moveTo(px(first[1]), py(first[0]));
        if (line.length === 1) path.lineTo(px(first[1]) + 0.01, py(first[0]));
        else for (let i = 1; i < line.length; i++) path.lineTo(px(line[i][1]), py(line[i][0]));
      });
    };
    done.forEach((t) => t.data.forEach(add));
    (area.extra || []).forEach(add);

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    Object.entries(STYLE).forEach(([name, [color, buffer]]) => {
      const keep = name === "built" ? area.keep : buffer;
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
    ctx.fillStyle = RED;                        // pasma letisk platia aj bez mapovych dlazdic
    area.airports.forEach((a) => {
      ctx.beginPath();
      ctx.arc(px(a.lon), py(a.lat), a.circle * perMetre, 0, 2 * Math.PI);
      ctx.fill();
    });
    ctx.restore();
  }

  function repaint() {
    if (layer && layer.getContainer()) layer.getContainer().querySelectorAll("canvas").forEach((c) => paint(c));
  }

  function report() {
    if (!area) return;
    notify({
      loading: area.loading,
      done: area.tiles.filter((t) => t.data).length,
      total: area.tiles.length,
      failed: area.tiles.filter((t) => t.failed).length,
      extra: area.extraState,
      rough: area.zoom < 13,
      airport: area.airports.some((a) => a.inside),
    });
  }

  async function loadExtra(current) {
    current.extraState = "busy";
    const at = `${current.lat.toFixed(5)},${current.lon.toFixed(5)}`;
    const metres = Math.round(current.radius);
    const around = `(around:${metres},${at})`;
    const data = `[out:json][timeout:20];(way${around}[power=line];nwr${around}[amenity=prison];);out geom;`;
    try {
      const items = await Store.cached(`zonx:${at}:${metres}`, async () => {
        let failure;
        for (const server of SERVERS) {
          try {
            const answer = await Lookup.getJson(`${server}?${new URLSearchParams({ data })}`, 25000);
            if (answer.remark) throw new Error("server je preťažený");
            return wires(answer.elements || []);
          } catch (error) {
            failure = error;
          }
        }
        throw failure;
      });
      current.extra = boxed(items);
      current.extraState = "ok";
    } catch (error) {
      current.extraState = "failed";
    }
    if (area !== current) return;
    repaint();
    report();
  }

  /* Stiahne chybajuce dlazdice, vzdy najviac sest naraz. */
  async function load(current) {
    current.loading = true;
    const queue = current.tiles.filter((t) => !t.data);
    queue.forEach((t) => { t.failed = false; });
    if (!current.extra && current.extraState !== "busy") loadExtra(current);
    report();
    let count = 0;
    const worker = async () => {
      while (queue.length && area === current) {
        const t = queue.shift();
        try {
          t.data = boxed(await Lookup.loadTile("zon1", t.x, t.y, LAYERS, compact, current.zoom));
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
    repaint();
    report();
  }

  function create(map) {
    if (!map.getPane("zones")) {
      const pane = map.createPane("zones");     // nad podkladom, pod ciarami a znackami
      pane.style.zIndex = 350;
      pane.style.pointerEvents = "none";
    }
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

  /* flight = {lat, lon, radius}; keep = odstup od zastavby v metroch; onChange dostane stav kontroly. */
  function show(map, flight, keep, onChange) {
    notify = onChange;
    const { lat, lon, radius } = flight;
    const key = [lat.toFixed(5), lon.toFixed(5), Math.round(radius), keep].join(",");
    if (!layer) create(map);
    if (area && area.key === key) {
      report();
      return;
    }
    // co najpodrobnejsie dlazdice, ale nie viac nez MOST_TILES
    let zoom = 14;
    let numbers = tilesIn(lat, lon, radius, zoom);
    while (numbers.length > MOST_TILES && zoom > 10) {
      zoom -= 1;
      numbers = tilesIn(lat, lon, radius, zoom);
    }
    area = { key, lat, lon, radius, keep, zoom, extra: null, extraState: "", loading: true,
      airports: Preflight.airports(lat, lon, radius),
      tiles: numbers.map(([x, y]) => ({ x, y, data: null, failed: false })) };
    repaint();
    load(area);
  }

  function retry() {
    if (area && !area.loading) load(area);
  }

  function clear() {
    area = null;
    if (layer) layer.remove();
    layer = null;
  }

  return { show, retry, clear };
})();
