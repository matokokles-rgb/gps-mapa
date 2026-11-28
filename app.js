// Obrazovka appky: poloha telefonu, mapa, karta po tuknuti, "Kde som" a baliky.
"use strict";

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name, extra = "", style = "") =>
  `<svg class="icon ${extra}" style="${style}"><use href="#i-${name}"/></svg>`;
const BEARING = { "sever": 0, "severovýchod": 45, "východ": 90, "juhovýchod": 135,
  "juh": 180, "juhozápad": 225, "západ": 270, "severozápad": 315 };
const arrow = (dir) => icon("arrow", "", `transform:rotate(${BEARING[dir] || 0}deg)`);
const skeletons = '<div class="skeleton big"></div><div class="skeleton"></div><div class="skeleton short"></div>';

function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* nie je nutne */ }
}
function recall(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (error) { return null; }
}

let toastTimer = null;
function toast(text) {
  const box = $("#toast");
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 3200);
}

/* ================= mapa ================= */
const map = L.map("map", { zoomControl: false, attributionControl: false, maxZoom: 19 });
const lastView = recall("view");
map.setView(lastView ? lastView.center : [48.7, 19.5], lastView ? lastView.zoom : 7);
L.control.attribution({ prefix: false, position: "topleft" }).addTo(map);

const OSM_CREDIT = '<a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors</a>';
const ESRI_CREDIT = '<a href="https://www.esri.com/en-us/legal/terms/data-attributions" target="_blank">Esri, Maxar, Earthstar Geographics</a>';
const LAYERS = {
  pack: new Draw.PackLayer({ maxZoom: 19, attribution: OSM_CREDIT, keepBuffer: 1, updateWhenZooming: false }),
  osm: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 19, attribution: OSM_CREDIT, referrerPolicy: "strict-origin-when-cross-origin" }),
  sat: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 19, maxNativeZoom: 18, attribution: ESRI_CREDIT }),
};
let activeLayer = null;

const outlineGroup = L.layerGroup().addTo(map);
const labelGroup = L.layerGroup().addTo(map);
const riverGroup = L.layerGroup().addTo(map);
const arrowGroup = L.layerGroup().addTo(map);
const pickGroup = L.layerGroup().addTo(map);
const meGroup = L.layerGroup().addTo(map);

function showLayer(name) {
  if (!LAYERS[name]) name = "pack";
  if (activeLayer) map.removeLayer(LAYERS[activeLayer]);
  activeLayer = name;
  LAYERS[name].addTo(map);
  document.querySelectorAll("#layers button").forEach(
    (b) => b.classList.toggle("active", b.dataset.layer === name));
  drawOutlines();
  drawLabels();
  remember("layer", name);
}

function drawOutlines() {
  outlineGroup.clearLayers();
  if (activeLayer !== "pack") return;
  Store.list().forEach((p) => L.rectangle([[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]],
    { color: "#4cc3ff", weight: 1.5, opacity: .55, dashArray: "6 8", fill: false, interactive: false })
    .addTo(outlineGroup));
}

function drawLabels() {
  if (activeLayer !== "pack") {
    labelGroup.clearLayers();
    return;
  }
  Draw.labels(map, labelGroup).catch((error) => console.error(error));
}

function marker(latlng, html, size, anchor, className = "") {
  return L.marker(latlng, { icon: L.divIcon({ className, html, iconSize: size, iconAnchor: anchor }),
    keyboard: false, interactive: false });
}

/* Cast obrazovky, ktoru zakryva spodny panel. Na sirku je panel vlavo a dole nezakryva nic. */
const sidePanel = () => $("#sheet").offsetWidth < map.getSize().x * 0.8;
const covered = () => $("#sheet").hidden || sidePanel() ? 0 : $("#sheet").offsetHeight;

/* Vystredi bod do volnej casti mapy nad panelom. */
function centerOn(latlng, zoom, animate = true) {
  const point = map.project(latlng, zoom).add([0, covered() / 2]);
  map.setView(map.unproject(point, zoom), zoom, { animate });
}

function fit(points, maxZoom = 17) {
  follow = false;
  updateLocateButton();
  map.fitBounds(L.latLngBounds(points),
    { paddingTopLeft: [40, 110], paddingBottomRight: [60, covered() + 40], maxZoom });
}

/* ================= moja poloha ================= */
let me = null;            // {lat, lon, accuracy, altitude, time}
let watch = null;
let follow = true;
let centred = false;
let gpsDenied = false;

function updateLocateButton() {
  $("#locate").classList.toggle("active", follow && Boolean(me));
}

function updateFix() {
  const box = $("#fix");
  let text = "Hľadám GPS…";
  let state = "wait";
  if (gpsDenied) {
    text = "Poloha je zakázaná";
    state = "bad";
  } else if (me) {
    text = `GPS ±${Math.round(me.accuracy)} m`;
    state = me.accuracy <= 30 ? "good" : "wait";
  }
  if (!navigator.onLine) text += " · bez signálu";
  box.className = `glass fix ${state}`;
  box.querySelector("span").textContent = text;
}

function drawMe() {
  meGroup.clearLayers();
  const here = [me.lat, me.lon];
  L.circle(here, { radius: me.accuracy, color: "#4cc3ff", weight: 1, opacity: .5, fillOpacity: .1,
    interactive: false }).addTo(meGroup);
  marker(here, '<div class="me"><span></span></div>', [22, 22], [11, 11]).addTo(meGroup);
}

function onFix(position) {
  const c = position.coords;
  gpsDenied = false;
  me = { lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, altitude: c.altitude,
    time: new Date(position.timestamp) };
  drawMe();
  updateFix();
  if (follow) {
    if (!centred) {
      centerOn([me.lat, me.lon], 16, false);
      centred = true;
    } else {
      // mapa sa posunie az ked bodka odide zo stredu, aby sa neprekreslovala kazdu sekundu
      const free = L.point(map.getSize().x / 2, (map.getSize().y - covered()) / 2);
      if (map.latLngToContainerPoint([me.lat, me.lon]).distanceTo(free) > 30) {
        centerOn([me.lat, me.lon], map.getZoom());
      }
    }
  }
  updateLocateButton();
  if (mode === "here" && (!shown || Lookup.distance(shown.lat, shown.lon, me.lat, me.lon) > 5
    || Math.abs(shown.accuracy - me.accuracy) > 5)) renderHere();
  if (mode === "here" || showRiver) refreshHere(false);
}

function onGpsError(error) {
  gpsDenied = error.code === 1;
  updateFix();
  if (gpsDenied) {
    toast("Povoľ polohu: Nastavenia iPhonu → Súkromie a bezpečnosť → Lokalizačné služby");
  }
  if (mode === "here") renderHere();
}

function startGps() {
  if (!navigator.geolocation) {
    toast("Tento prehliadač nevie zistiť polohu");
    return;
  }
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = navigator.geolocation.watchPosition(onFix, onGpsError,
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}

/* ================= spodny panel ================= */
let mode = null;          // "pick", "here" alebo null

function openSheet(next) {
  mode = next;
  drawArrows();
  $("#sheet").hidden = false;
  document.body.classList.add("has-sheet");
}

function closeSheet() {
  clearTimeout(clickTimer);
  mode = null;
  pick = null;
  paintRun += 1;
  pickGroup.clearLayers();
  drawArrows();
  $("#sheet").hidden = true;
  $("#sheet").classList.remove("tall");
  document.body.classList.remove("has-sheet");
}

function fillSheet(iconName, type, title, where, body, foot, key) {
  const old = $("#sheet-body");
  const scroll = $("#sheet").dataset.shown === key ? old.scrollTop : 0;
  $("#sheet-head").innerHTML = `<span class="object-icon">${icon(iconName)}</span>`
    + `<div class="object-title"><small>${esc(type)}</small><h2>${esc(title)}</h2>`
    + (where ? `<p class="where">${icon("pin")}<span>${esc(where)}</span></p>` : "") + "</div>"
    + `<button class="icon-button" data-act="close" aria-label="Zavrieť">${icon("close")}</button>`;
  old.innerHTML = body + `<footer class="object-foot">${foot}</footer>`;
  $("#sheet").dataset.shown = key;
  old.scrollTop = scroll;
}

const link = (url, iconName, label) =>
  `<a class="button" href="${esc(url)}" target="_blank" rel="noopener">${icon(iconName)}${esc(label)}</a>`;
const mapLinks = (lat, lon) => {
  const point = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return link(`https://www.google.com/maps/search/?api=1&query=${point}`, "pin", "Google Maps")
    + link(`https://maps.apple.com/?ll=${point}&q=${point}`, "pin", "Apple Mapy");
};
const FOOT = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">'
  + "© OpenStreetMap contributors (ODbL)</a> · OpenFreeMap © OpenMapTiles";
const coordsRow = (lat, lon, big) => {
  const text = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  return `<div class="coords${big ? " big" : ""}"><strong>${text}</strong>`
    + `<button class="icon-button" data-act="copy" data-text="${text}" aria-label="Kopírovať súradnice">${icon("copy")}</button></div>`;
};

function whereText(place, areas) {
  let where = "";
  if (place) {
    where = place.distance_text ? `pri: ${place.type} ${place.name} (stred ${place.distance_text})`
      : `${place.type} ${place.name}`;
  }
  const town = areas.find((a) => a.type === "obec");
  if (town) where += `${where ? " · " : ""}obec ${town.name}`;
  return where;
}

/* ================= karta po tuknuti ================= */
let pick = null;
let pickNumber = 0;
let paintRun = 0;
let clickTimer = null;

async function findAt(latlng, wanted) {
  const { lat, lng } = latlng;
  const pack = Store.packAt(lat, lng);
  const notes = [];
  if (pack) {
    try {
      const answer = await Lookup.details(pack, lat, lng);
      if (answer.items.length || answer.areas.length) return { ...answer, local: true, pack, notes };
    } catch (error) {
      notes.push(`Balík sa nepodarilo prečítať: ${error.message}`);
    }
  }
  const empty = { items: [], areas: [], place: null, local: false, pack: null, notes };
  const reason = pack ? "V balíku tu nie je nič zakreslené." : "Toto miesto nie je v žiadnom balíku.";
  try {
    const answer = await Lookup.quick(lat, lng, wanted);
    let found = answer.items.length
      ? "Ukazujem, čo je na tomto mieste podľa internetu." : "Ani na internete som tu nič nenašiel.";
    if (answer.partial) {
      found = "Server s objektmi mapy neodpovedal, preto môže niečo chýbať (napríklad vodný tok). "
        + "Skús ťuknúť znova o chvíľu.";
    }
    notes.push(`${reason} ${found}`);
    return { ...empty, ...answer };
  } catch (error) {
    notes.push(reason, navigator.onLine ? `Vyhľadávanie na internete zlyhalo: ${error.message}`
      : "Telefón je bez signálu, na internete hľadať nemôžem.");
    return { ...empty, failed: true };
  }
}

async function startPick(latlng) {
  const current = { number: ++pickNumber, latlng, result: null, selected: 0, wiki: {} };
  pick = current;
  follow = false;
  updateLocateButton();
  openSheet("pick");
  renderPick();
  makeRoom(latlng);
  const result = await findAt(latlng, () => pick === current);
  if (pick !== current) return;      // medzitym sa tuklo inam
  current.result = result;
  renderPick();
}

/* Ak by panel zakryl tuknute miesto, posunie mapu. */
function makeRoom(latlng) {
  const at = map.latLngToContainerPoint(latlng);
  if (sidePanel()) {
    const width = $("#sheet").offsetWidth;
    if (at.x < width + 30) map.panBy([at.x - (map.getSize().x + width) / 2, 0]);
    return;
  }
  const free = map.getSize().y / 2;          // panel moze narast az do polovice obrazovky
  if (at.y > free - 30) map.panBy([0, at.y - free / 2]);
}

async function askWiki(item) {
  const current = pick;
  current.wiki[item.id] = "pending";
  let answer;
  try {
    answer = { ok: true, wiki: await Lookup.wiki(item.wikidata, item.wikipedia) };
  } catch (error) {
    answer = { ok: false, error: navigator.onLine ? error.message : "potrebuje signál" };
  }
  if (pick !== current) return;
  current.wiki[item.id] = answer;
  renderPick();
}

function wikiBlock(item) {
  if (!item.wikidata && !item.wikipedia) return "";
  const answer = pick.wiki[item.id];
  if (!answer || answer === "pending") return `<div class="wiki">${skeletons}</div>`;
  if (!answer.ok) return `<div class="note">Opis z Wikipédie sa nenačítal: ${esc(answer.error)}</div>`;
  const wiki = answer.wiki;
  if (!wiki) return "";
  if (!wiki.title) return `<div class="wiki">${esc(wiki.description)}</div>`;
  const image = navigator.onLine && String(wiki.image || "").startsWith("https://")
    ? `<img src="${esc(wiki.image)}" alt="">` : "";
  const language = wiki.language === "slovensky" ? ""
    : `<div class="note">Článok je ${esc(wiki.language)}, slovenský som nenašiel.</div>`;
  const more = String(wiki.url || "").startsWith("https://")
    ? `<div class="actions">${link(wiki.url, "external", "Celý článok")}</div>` : "";
  return `<div class="wiki">${image}<div class="wiki-title">${icon("book")}${esc(wiki.title)}</div>`
    + `<p>${esc(wiki.text || wiki.description)}</p>${language}${more}</div>`;
}

function renderPick() {
  const { latlng, result } = pick;
  const items = result ? result.items : [];
  const areas = result ? result.areas : [];
  const place = result ? result.place : null;
  const item = items[pick.selected] || items[0] || null;
  if (item && (item.wikidata || item.wikipedia) && !pick.wiki[item.id]) askWiki(item);

  let type = "Miesto v mape";
  let title = !result ? "Zisťujem, čo tu je…" : result.failed ? "Nepodarilo sa to zistiť" : "Nič som tu nenašiel";
  if (item) {
    type = item.type;
    title = item.name || item.address || "bez názvu v mape";
  }

  let body = "";
  if (item && item.others) body += `<div class="note">Iné názvy: ${esc(item.others)}</div>`;
  let chips = "";
  if (item) {
    chips += `<span class="chip">${icon("pin")}${item.inside ? "ťukol si priamo naň"
      : `${esc(item.distance_text)} od ťuknutia`}</span>`;
  }
  if (item && item.flow) chips += `<span class="chip">${arrow(item.flow)}tečie na ${esc(item.flow)}</span>`;
  if (me) {
    const metres = Lookup.distance(me.lat, me.lon, latlng.lat, latlng.lng);
    chips += `<span class="chip">${icon("target")}${esc(Lookup.formatDistance(metres))} od teba</span>`;
  }
  if (chips) body += `<div class="chips">${chips}</div>`;
  body += coordsRow(latlng.lat, latlng.lng);

  if (!result) {
    body += skeletons;
  } else {
    body += result.notes.map((note) => `<div class="note">${esc(note)}</div>`).join("");
    if (result.local && !item) body += '<div class="note">Presne tu nie je nič zakreslené.</div>';
    if (result.failed || result.partial) {
      body += `<div class="actions"><button class="button" data-act="retry">${icon("search")}Skúsiť znova</button></div>`;
    }
  }

  if (areas.length) {
    body += '<h3>Leží v</h3><div class="rows">'
      + areas.map((a) => `<span>${esc(a.type)}</span><b>${esc(a.name)}</b>`).join("") + "</div>";
  }
  if (item && item.details.length) {
    body += '<h3>Čo sa o ňom vie</h3><div class="rows">' + item.details.map((row) =>
      `<span>${esc(row.label)}</span>` + (row.url
        ? `<a href="${esc(row.url)}" target="_blank" rel="noopener">${esc(row.value)}</a>`
        : `<b>${esc(row.value)}</b>`)).join("") + "</div>";
  }
  if (item) body += wikiBlock(item);

  body += '<div class="actions">';
  if (item && item.osm) body += link(item.osm, "external", "OpenStreetMap");
  if (item && item.name) {
    const near = place ? place.name : areas.length ? areas[0].name : "";
    const words = [item.name, near === item.name ? "" : near].join(" ").trim();
    body += link(`https://www.google.com/search?q=${encodeURIComponent(words)}`, "search", "Hľadať na webe");
  }
  body += mapLinks(latlng.lat, latlng.lng) + "</div>";

  if (items.length > 1) {
    body += "<h3>Ďalšie objekty tu</h3>" + items.map((other, index) => other === item ? "" :
      `<button class="place" data-act="select" data-index="${index}">`
      + `<span class="place-icon violet">${icon(other.icon)}</span>`
      + `<div><b>${esc(other.name || other.type)}</b><small>${esc(other.name ? other.type : "bez názvu")}</small></div>`
      + `<span class="place-distance">${esc(other.inside ? "tu" : other.distance_text)}</span></button>`).join("");
  }

  fillSheet(item ? item.icon : "search", type, title, whereText(place, areas), body,
    (result && result.local ? "Hľadané v telefóne · " : "") + FOOT + " · Wikipédia (CC BY-SA)",
    `pick:${pick.number}:${pick.selected}`);

  const run = ++paintRun;
  Draw.highlight(pickGroup, item, result ? result.pack : null, latlng, () => run === paintRun)
    .catch((error) => console.error(error));
  pick.course = (item && item.course) || null;
  drawArrows();
}

/* ================= kde som, rieka a miesta ================= */
let here = null;          // posledny vypocet pre moju polohu
let shown = null;         // poloha vypisana v paneli "Kde som"
let hereBusy = false;
let showRiver = false;

async function refreshHere(force) {
  if (!me || hereBusy) return;
  if (!force && here && Lookup.distance(here.lat, here.lon, me.lat, me.lon) < 30) return;
  hereBusy = true;
  const next = { lat: me.lat, lon: me.lon, pack: Store.packAt(me.lat, me.lon),
    spot: null, places: [], river: null, closer: null, error: "" };
  try {
    if (next.pack) {
      next.spot = await Lookup.details(next.pack, next.lat, next.lon);
      next.places = await Lookup.nearby(next.pack, next.lat, next.lon);
      const rivers = await Lookup.rivers(next.pack, next.lat, next.lon);
      next.river = rivers.main;
      next.closer = rivers.closer;
    }
  } catch (error) {
    next.error = error.message;
  }
  here = next;
  hereBusy = false;
  drawRiver();
  if (mode === "here") renderHere();
}

function drawRiverLine(river, main, group = riverGroup) {
  river.lines.forEach((line) => {
    if (main) L.polyline(line, { color: "#4cc3ff", weight: 13, opacity: .2, interactive: false }).addTo(group);
    L.polyline(line, { color: "#35b4f5", weight: main ? 3.5 : 2.5, opacity: main ? .95 : .75,
      interactive: false }).addTo(group);
    L.polyline(line, { color: "#eaf8ff", weight: main ? 2.5 : 1.5, opacity: .95, className: "flow",
      interactive: false }).addTo(group);
  });
}

function drawRiver() {
  riverGroup.clearLayers();
  if (showRiver && here) {
    if (here.river) drawRiverLine(here.river, true);
    if (here.closer) drawRiverLine(here.closer, false);
  }
  $("#river-button").classList.toggle("active", showRiver);
  drawArrows();
}

/* Sipky po prude pozdlz ciar; visit dostane kazdy viditelny bod. */
function chevrons(lines, visit) {
  const spacing = 100;
  const view = map.getBounds().pad(0.05);
  let travelled = 0;
  let next = spacing / 2;

  lines.forEach((line) => {
    for (let i = 1; i < line.length; i++) {
      const a = map.latLngToLayerPoint(line[i - 1]);
      const b = map.latLngToLayerPoint(line[i]);
      const length = a.distanceTo(b);
      if (visit && view.contains(line[i])) visit(line[i], b);
      while (length > 0 && next <= travelled + length) {
        const t = (next - travelled) / length;
        const at = map.layerPointToLatLng([a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)]);
        next += spacing;
        if (!view.contains(at)) continue;
        const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
        marker(at, `<svg viewBox="0 0 18 18" style="transform:rotate(${angle}deg)">`
          + '<path d="M6 3l7 6-7 6" stroke="#fff" stroke-width="2.800"/></svg>',
          [18, 18], [9, 9], "chevron").addTo(arrowGroup);
      }
      travelled += length;
    }
  });
}

/* Sipky po prude, nazov rieky a meracia ciara. Prepocitaju sa po posune a priblizeni. */
function drawArrows() {
  arrowGroup.clearLayers();
  if (mode === "pick" && pick && pick.course) {      // tok, na ktory si tukol
    drawRiverLine({ lines: pick.course }, false, arrowGroup);
    chevrons(pick.course);
  }
  const river = showRiver && here && here.river;
  if (!river) return;
  const from = me ? [me.lat, me.lon] : [here.lat, here.lon];
  const mine = map.latLngToLayerPoint(from);
  let label = null;
  chevrons(river.lines, (at, point) => {
    const score = Math.abs(point.distanceTo(mine) - 130);
    if (!label || score < label.score) label = { score, at };
  });

  if (label) {
    marker(label.at, `<div class="map-label river-label">${esc(river.name)}</div>`, [0, 0], [0, 0]).addTo(arrowGroup);
  }
  if (mine.distanceTo(map.latLngToLayerPoint(river.point)) > 70) {
    L.polyline([from, river.point], { color: "#fff", weight: 1.5, opacity: .8, dashArray: "2 6",
      interactive: false }).addTo(arrowGroup);
  }
}

function riverCard() {
  const river = here.river;
  if (!river) {
    return '<section class="card river"><div class="card-head">' + icon("waves") + "Najbližšia rieka</div>"
      + '<div class="note">V balíku nie je v okolí pomenovaná rieka (10 km) ani potok (2 km).</div></section>';
  }
  const isRiver = river.kind === "rieka";
  let chips = `<span class="chip">${icon("pin")}${esc(river.distance_text)} od teba</span>`;
  if (river.flow) chips += `<span class="chip">${arrow(river.flow)}tečie na ${esc(river.flow)}</span>`;
  if (!isRiver) chips += `<span class="chip">${esc(river.kind)}</span>`;
  const closer = here.closer ? `<div class="note">Bližšie je ${esc(here.closer.kind)} <b>${esc(here.closer.name)}</b>: `
    + `${esc(here.closer.distance_text)}.</div>` : "";
  return `<section class="card river"><div class="card-head">${icon("waves")}`
    + `${isRiver ? "Najbližšia rieka" : "Najbližší vodný tok"}</div><div class="river-name">${esc(river.name)}</div>`
    + `<div class="chips">${chips}</div>${closer}<button class="button full" data-act="river">${icon("waves")}`
    + 'Ukázať v mape</button><div class="note">Meria sa k stredu toku.</div></section>';
}

function renderHere() {
  if (!me) {
    fillSheet("target", "Kde som", gpsDenied ? "Poloha je zakázaná" : "Čakám na GPS…", "",
      gpsDenied ? '<div class="note">Povoľ polohu v Nastaveniach iPhonu (Súkromie a bezpečnosť → Lokalizačné služby) '
        + "a appku otvor znova.</div>" : skeletons + '<div class="note">Pod holou oblohou to býva rýchlejšie.</div>',
      FOOT, "here");
    return;
  }
  shown = me;
  const spot = here && here.spot;
  const where = spot ? whereText(spot.place, spot.areas) : "";
  const title = spot && spot.place
    ? (spot.place.distance_text ? `pri: ${spot.place.name}` : spot.place.name) : "Moja poloha";
  let body = coordsRow(me.lat, me.lon, true) + '<div class="stats">'
    + `<div class="stat"><span>${icon("target")}Presnosť</span><b>±${Math.round(me.accuracy)} m</b></div>`
    + `<div class="stat"><span>${icon("mountain")}Nadm. výška (GPS)</span><b>`
    + `${typeof me.altitude === "number" ? `${Math.round(me.altitude)} m` : "—"}</b></div></div>`;
  if (!here) {
    body += skeletons;
  } else if (!here.pack) {
    body += '<div class="note">Tvoja poloha nie je v žiadnom balíku, preto neviem určiť miesta ani rieku. '
      + "Priprav v PC balík pre toto okolie.</div>";
  } else if (here.error) {
    body += `<div class="note">Balík sa nepodarilo prečítať: ${esc(here.error)}</div>`;
  } else {
    body += riverCard();
    if (here.places.length) {
      body += "<h3>Najbližšie miesta</h3>" + here.places.map((p, i) =>
        `<button class="place" data-act="place" data-index="${i}"><span class="place-icon">${icon(p.icon)}</span>`
        + `<div><b>${esc(p.name)}</b><small>${esc(p.kind)}</small></div>`
        + `<span class="place-distance">${esc(p.distance_text)}<small>${arrow(p.direction)}${esc(p.direction)}</small></span></button>`).join("")
        + '<div class="note">Šípka: ktorým smerom od teba miesto leží. Vzdušnou čiarou.</div>';
    }
    if (spot && spot.areas.length) {
      body += '<h3>Si v</h3><div class="rows">'
        + spot.areas.map((a) => `<span>${esc(a.type)}</span><b>${esc(a.name)}</b>`).join("") + "</div>";
    }
  }
  body += `<div class="actions">${mapLinks(me.lat, me.lon)}</div>`;
  fillSheet("target", "Kde som", title, where, body, FOOT, "here");
}

/* ================= baliky ================= */
let importing = false;

function renderPacks() {
  const packs = Store.list();
  $("#pack-list").innerHTML = packs.length ? packs.map((p) =>
    `<div class="card pack"><b>${esc(p.name)}</b><small>okolie ${esc(p.radius_km)} km · údaje z ${esc(p.created)}`
    + ` · ${(p.size / 1e6).toFixed(1).replace(".", ",")} MB</small><div class="actions">`
    + `<button class="button" data-act="show-pack" data-id="${esc(p.id)}">${icon("pin")}Ukázať</button>`
    + `<button class="button danger" data-act="delete-pack" data-id="${esc(p.id)}">${icon("close")}Vymazať</button>`
    + "</div></div>").join("")
    : '<div class="hint">Zatiaľ tu nie je žiadny balík. Bez balíka funguje mapa a ťukanie iba so signálom.</div>';
}

function openPacks() {
  renderPacks();
  $("#packs").hidden = false;
}

function packsChanged() {
  here = null;
  riverGroup.clearLayers();
  arrowGroup.clearLayers();
  if (map.hasLayer(LAYERS.pack)) LAYERS.pack.redraw();
  drawOutlines();
  drawLabels();
  renderPacks();
  if (showRiver || mode === "here") refreshHere(true);
}

$("#pack-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || importing) return;
  importing = true;
  const status = $("#import-status");
  status.hidden = false;
  status.textContent = "Ukladám balík do telefónu… 0 %";
  try {
    const pack = await Store.importPack(file, (percent) => {
      status.textContent = `Ukladám balík do telefónu… ${percent} %`;
    });
    status.textContent = `Hotovo: ${pack.name}. Funguje aj bez signálu.`;
    packsChanged();
    if (!me || !Store.packAt(me.lat, me.lon)) {
      follow = false;
      updateLocateButton();
      map.setView(pack.center, 14);
    }
  } catch (error) {
    status.textContent = `Balík sa nepodarilo pridať: ${error.message}`;
  }
  importing = false;
});

/* ================= ovladanie ================= */
map.on("click", (event) => {
  clearTimeout(clickTimer);       // pri dvojitom tuknuti (priblizenie) sa nic nehlada
  clickTimer = setTimeout(() => {
    if (map.getZoom() < 14) {
      toast("Priblíž mapu, aby bolo jasné, na čo ťukáš.");
      return;
    }
    startPick(event.latlng.wrap());
  }, 280);
});
map.on("dblclick zoomstart", () => clearTimeout(clickTimer));
map.on("dragstart", () => { follow = false; updateLocateButton(); });
map.on("moveend zoomend", () => {
  const c = map.getCenter();
  remember("view", { center: [c.lat, c.lng], zoom: map.getZoom() });
  drawLabels();
  drawArrows();
});

function copyText(text) {
  const done = () => toast("Súradnice sú skopírované");
  const fail = () => toast("Kopírovanie sa nepodarilo");
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, fail);
  else fail();
}

document.body.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-act]");
  if (!button) return;
  const action = button.dataset.act;
  if (action === "close") closeSheet();
  if (action === "copy") copyText(button.dataset.text);
  if (action === "retry" && pick) startPick(pick.latlng);
  if (action === "select" && pick) {
    pick.selected = Number(button.dataset.index);
    renderPick();
    $("#sheet-body").scrollTop = 0;
  }
  if (action === "river" && here && here.river) {
    showRiver = true;
    $("#sheet").classList.remove("tall");
    drawRiver();
    fit([[here.lat, here.lon], here.river.point], 16);
  }
  if (action === "place" && here) {
    const place = here.places[Number(button.dataset.index)];
    $("#sheet").classList.remove("tall");
    if (place) fit([[place.lat, place.lon], [here.lat, here.lon]], 16);
  }
  if (action === "show-pack") {
    const pack = Store.list().find((p) => p.id === button.dataset.id);
    if (!pack) return;
    $("#packs").hidden = true;
    follow = false;
    updateLocateButton();
    map.fitBounds([[pack.bbox[0], pack.bbox[1]], [pack.bbox[2], pack.bbox[3]]]);
  }
  if (action === "delete-pack") {
    if (!button.dataset.sure) {              // druhe tuknutie potvrdi
      button.dataset.sure = "1";
      button.textContent = "Naozaj vymazať?";
      return;
    }
    try {
      closeSheet();
      await Store.removePack(button.dataset.id);
      packsChanged();
    } catch (error) {
      toast(`Vymazanie zlyhalo: ${error.message}`);
    }
  }
});

$("#sheet-handle").addEventListener("click", () => $("#sheet").classList.toggle("tall"));
$("#packs-button").addEventListener("click", openPacks);
$("#packs-close").addEventListener("click", () => { $("#packs").hidden = true; });
$("#layers").addEventListener("click", (event) => {
  const name = event.target.dataset.layer;
  if (!name) return;
  showLayer(name);
  if (name !== "pack" && !navigator.onLine) toast("Táto mapa potrebuje signál. Bez neho prepni na Offline.");
});
$("#locate").addEventListener("click", () => {
  follow = true;
  if (me) centerOn([me.lat, me.lon], Math.max(map.getZoom(), 16));
  else {
    startGps();
    toast("Zisťujem polohu…");
  }
  updateLocateButton();
});
$("#river-button").addEventListener("click", () => {
  showRiver = !showRiver;
  drawRiver();
  if (!showRiver) return;
  if (!me) toast("Rieku ukážem, keď budem poznať tvoju polohu.");
  else if (!Store.packAt(me.lat, me.lon)) toast("Tvoja poloha nie je v žiadnom balíku.");
  refreshHere(true);
});
$("#here-button").addEventListener("click", () => {
  closeSheet();
  showRiver = true;
  openSheet("here");
  renderHere();
  drawRiver();
  refreshHere(true);
  if (me) {
    follow = true;
    centerOn([me.lat, me.lon], Math.max(map.getZoom(), 15));
    updateLocateButton();
  }
});

window.addEventListener("online", updateFix);
window.addEventListener("offline", updateFix);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") startGps();      // iPhone po prebudeni GPS zastavi
});

/* Uvodna obrazovka zmizne sama (app.css), tuknutim hned. */
const splash = $("#splash");
splash.addEventListener("click", () => splash.remove());
splash.addEventListener("animationend", () => splash.remove());

async function start() {
  updateFix();
  try {
    await Store.loadPacks();
  } catch (error) {
    toast(`Úložisko telefónu nie je dostupné: ${error.message}`);
  }
  showLayer(recall("layer") || "pack");
  if (!lastView && Store.list().length) map.setView(Store.list()[0].center, 14);
  if (!Store.list().length) openPacks();
  startGps();

  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent);
  $("#install-hint").hidden = !iphone || navigator.standalone === true;
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("sw.js");
      await navigator.serviceWorker.ready;
      $("#offline-state").textContent = "Appka je uložená v telefóne, spustí sa aj bez signálu.";
    } catch (error) {
      $("#offline-state").textContent = `Appku sa nepodarilo uložiť na použitie bez signálu: ${error.message}`;
    }
  } else {
    $("#offline-state").textContent = "Tento prehliadač nevie appku uložiť na použitie bez signálu.";
  }
}

start();
