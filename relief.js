"use strict";
/* 3DR: 3D reliéf okolo tvojej polohy. Výšky z voľného modelu terénu, snímka Esri, ovládanie dotykom. */
const Relief = (() => {
  const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
  const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
  let map = null, loading = null, open = false, centre = null, exaggeration = 1.5;

  const box = () => document.getElementById("relief");
  const say = (text) => { const el = document.getElementById("relief-note"); if (el) el.textContent = text; };

  function load() {
    if (window.maplibregl) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = "vendor/maplibre-gl.css";
      document.head.appendChild(css);
      const js = document.createElement("script");
      js.src = "vendor/maplibre-gl.js";
      js.onload = resolve;
      js.onerror = () => { loading = null; reject(new Error("maplibre")); };
      document.head.appendChild(js);
    });
    return loading;
  }

  function circle(lat, lon, radius) {
    const ring = [];
    for (let i = 0; i <= 72; i++) {
      const a = i / 72 * 2 * Math.PI;
      ring.push([lon + radius * Math.sin(a) / (111320 * Math.cos(lat * Math.PI / 180)), lat + radius * Math.cos(a) / 110540]);
    }
    return { type: "Feature", geometry: { type: "LineString", coordinates: ring } };
  }

  /* Stred 3D mapy: miesto dolet dronu, inak vyznacene miesto, inak moja poloha. */
  function point() {
    if (typeof flight !== "undefined" && flight) return { lat: flight.lat, lon: flight.lon };
    const spot = (typeof marks !== "undefined" && marks) || (typeof lastSpot !== "undefined" && lastSpot);
    return spot && spot.lat ? spot : me;
  }
  const reach = () => (typeof flight !== "undefined" && flight ? flight.radius : 0);

  function frame(animated) {
    const spot = point();
    if (!map || !spot) return;
    const radius = reach();
    if (radius) {
      const high = radius * 1.25 / 110540, wide = radius * 1.25 / (111320 * Math.cos(spot.lat * Math.PI / 180));
      map.fitBounds([[spot.lon - wide, spot.lat - high], [spot.lon + wide, spot.lat + high]],
        { pitch: 70, bearing: 0, padding: { top: 70, bottom: 90, left: 10, right: 10 }, duration: animated ? 900 : 0, maxZoom: 17 });
    } else {
      map.easeTo({ center: [spot.lon, spot.lat], zoom: 14.2, pitch: 70, bearing: 0, duration: animated ? 900 : 0 });
    }
  }

  /* ---- vysky vrchov: len kopce aspon 50 m nad miestom, velmi strucne ---- */
  let peakMarks = [], peakKey = "", peakJob = 0;
  async function loadPeaks() {
    const spot = point();
    if (!map || !spot || typeof Lookup === "undefined") return;
    const span = Math.max(reach() * 1.3, 3000);
    const key = `${spot.lat.toFixed(3)},${spot.lon.toFixed(3)},${Math.round(span)}`;
    if (key === peakKey) return;
    peakKey = key;
    const mine = ++peakJob;
    const zoom = 12;
    const numbers = Lookup.tileNumbers(spot.lat, spot.lon, span, zoom).slice(0, 25);
    const lists = await Promise.all(numbers.map(([x, y]) => Lookup.loadTile("vrch", x, y, { mountain_peak: [1] },
      (features) => features.filter((f) => f.lines[0] && Number.isFinite(Number(f.ele)))
        .map((f) => ({ name: f.name || "", lat: f.lines[0][0][0], lon: f.lines[0][0][1], ele: Number(f.ele) })), zoom)
      .catch(() => [])));
    if (mine !== peakJob || !map) return;
    const ground = map.queryTerrainElevation([spot.lon, spot.lat]);
    const base = Number.isFinite(ground) ? ground / exaggeration : null;
    const flat = lists.flat().filter((p) => Lookup.distance(spot.lat, spot.lon, p.lat, p.lon) <= span);
    const seen = new Map();
    flat.forEach((p) => seen.set(`${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, p));
    let list = [...seen.values()];
    if (base !== null) list = list.filter((p) => p.ele - base >= 50);
    list.sort((a, b) => b.ele - a.ele);
    const chosen = [];
    list.forEach((p) => {                           // nie hustejsie ako 1,1 km a najviac 12
      if (chosen.length < 12 && chosen.every((c) => Lookup.distance(c.lat, c.lon, p.lat, p.lon) > 1100)) chosen.push(p);
    });
    peakMarks.forEach((m) => m.remove());
    peakMarks = chosen.map((p) => {
      const el = document.createElement("div");
      el.className = "relief-peak";
      el.innerHTML = `<b>${p.name ? `<span>${p.name.replace(/[<>&]/g, "")}</span>` : ""}${Math.round(p.ele)}</b><i></i>`;
      el.addEventListener("click", (event) => { event.stopPropagation(); say(`${p.name || "Vrch"} · ${Math.round(p.ele)} m n. m.`); });
      return new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([p.lon, p.lat]).addTo(map);
    });
  }

  function build(spot) {
    map = new maplibregl.Map({
      container: "relief-map",
      style: {
        version: 8,
        sources: {
          sat: { type: "raster", tiles: [SAT], tileSize: 256, maxzoom: 19,
            attribution: "© Esri, Maxar" },
          dem: { type: "raster-dem", tiles: [DEM], tileSize: 256, maxzoom: 15, encoding: "terrarium",
            attribution: "Terrain: Mapzen / AWS" },
        },
        layers: [{ id: "sat", type: "raster", source: "sat" }],
        terrain: { source: "dem", exaggeration },
      },
      center: [spot.lon, spot.lat], zoom: 14.2, pitch: 70, bearing: 0, maxPitch: 85, maxZoom: 18,
      attributionControl: { compact: true }, pitchWithRotate: true, touchPitch: true,
    });
    map.on("load", () => {
      map.addSource("me", { type: "geojson", data: { type: "Point", coordinates: [spot.lon, spot.lat] } });
      map.addLayer({ id: "me-halo", type: "circle", source: "me",
        paint: { "circle-radius": 14, "circle-color": "#4cc3ff", "circle-opacity": .3, "circle-pitch-alignment": "map" } });
      map.addLayer({ id: "me-dot", type: "circle", source: "me",
        paint: { "circle-radius": 6, "circle-color": "#2f8cff", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      map.addSource("range", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "range", type: "line", source: "range",
        paint: { "line-color": "#f5b342", "line-width": 2.5, "line-dasharray": [2, 2] } });
      refresh();
      frame(false);
      map.once("idle", loadPeaks);
    });
    map.on("error", () => say("Časť mapy sa nenačítala. Skontroluj signál."));
  }

  function refresh() {
    if (!map || !map.getSource("me")) return;
    const spot = point();
    if (spot) map.getSource("me").setData({ type: "Point", coordinates: [spot.lon, spot.lat] });
    const features = [];
    if (typeof flight !== "undefined" && flight) features.push(circle(flight.lat, flight.lon, flight.radius));
    map.getSource("range").setData({ type: "FeatureCollection", features });
  }

  function recentre() {
    const spot = point();
    if (!map || !spot) { say("Poloha zatiaľ nie je známa."); return; }
    refresh();
    frame(true);
    loadPeaks();
    say("");
  }

  function setExaggeration(value) {
    exaggeration = value;
    if (map) map.setTerrain({ source: "dem", exaggeration });
  }

  async function show() {
    const spot = point();
    if (!spot) { toast("Poloha zatiaľ nie je známa. Zapni GPS alebo vyznač miesto na mape."); return; }
    box().hidden = false;
    document.body.classList.add("relief-on");
    open = true;
    say("Načítavam 3D reliéf…");
    try { await load(); } catch (error) { say("3D knižnica sa nenačítala. Skús s internetom."); return; }
    if (!open) return;
    if (!map) build(spot); else { map.resize(); refresh(); frame(false); loadPeaks(); }
    setTimeout(() => say(""), 2500);
  }

  function hide() {
    open = false;
    box().hidden = true;
    document.body.classList.remove("relief-on");
  }

  function action(name, button) {
    if (name === "relief") show();
    if (name === "relief-close") hide();
    if (name === "relief-here") recentre();
    if (name === "relief-north" && map) map.easeTo({ bearing: 0, pitch: map.getPitch(), duration: 500 });
    if (name === "relief-tilt-up" && map) map.easeTo({ pitch: Math.min(85, map.getPitch() + 8), duration: 300 });
    if (name === "relief-tilt-down" && map) map.easeTo({ pitch: Math.max(0, map.getPitch() - 8), duration: 300 });
    if (name === "relief-height") {
      const next = exaggeration >= 3 ? 1 : exaggeration + 0.75;
      setExaggeration(next);
      if (button) button.dataset.level = String(Math.round(next * 10) / 10);
      say(`Prevýšenie ×${Math.round(next * 10) / 10}`);
    }
  }

  return { action, show, hide };
})();
