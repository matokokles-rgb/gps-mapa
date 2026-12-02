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
const waterGroup = L.layerGroup().addTo(map);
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
  closeAi();
  mode = null;
  pick = null;
  paintRun += 1;
  pickGroup.clearLayers();
  drawArrows();
  Wind.untarget();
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
    + '<button class="icon-button ai-open" data-act="ai" aria-label="Opýtať sa AI">AI</button>'
    + `<button class="icon-button" data-act="close" aria-label="Zavrieť">${icon("close")}</button>`;
  const spot = mode === "here" ? me : pick && pick.latlng;       // pri polozke zo zoznamu je to jej poloha
  const lon = spot && (spot.lon === undefined ? spot.lng : spot.lon);
  $("#sheet-drone").innerHTML = spot ? `${droneButton(spot.lat, lon)}<div id="sheet-wind"></div>` : "";
  if (spot) Wind.card(spot.lat, lon);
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

const APP_VERSION = "3.16";        // rovnake cislo ako v sw.js
document.querySelectorAll("[data-version]").forEach((box) => { box.textContent = `verzia ${APP_VERSION}`; });

/* Tlacidlo pripnute na karte miesta (neodroluje sa): radius dronu presne z tychto suradnic. */
const droneButton = (lat, lon) =>
  `<button class="drone-start" data-act="drone-spot" data-lat="${lat}" data-lon="${lon}">`
  + `${icon("drone")}<span>Rádius dronu odtiaľto<small>zadaj batériu a vyznač kruh na mape</small></span><em>v${APP_VERSION}</em></button>`;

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

/* ================= zaujimavosti v okoli ================= */
const SIGHTS_SHOWN = 20;          // kolko poloziek jednej skupiny sa vypise
let hereSights = null;            // zoznam otvoreny v paneli "Kde som"
let sightNumber = 0;

/* Nazov dediny alebo mesta pre nadpis zoznamu. */
function townName(place, areas) {
  if (place && place.type !== "miesto") return place.name;
  const area = areas.find((a) => /^(obec|dedina|mesto)/.test(a.type));
  return area ? area.name : place ? place.name : "";
}

const currentSights = () => mode === "pick" ? pick && pick.sights : mode === "here" ? hereSights : null;

/* Prekresli panel, ak je v nom tento zoznam. */
function sightsChanged(list) {
  if (currentSights() !== list) return;
  if (mode === "pick") renderPick();
  else renderHere();
}

function newSights(lat, lon, town, fromTap) {
  const list = { id: ++sightNumber, lat, lon, town, fromTap, open: true, groups: new Set(),
    loading: true, items: [], note: "", error: "", info: null };
  Sights.around(lat, lon).then((answer) => {
    list.items = answer.items;
    list.note = answer.note;
  }, (error) => {
    list.error = navigator.onLine ? error.message : "Telefón je bez signálu a toto miesto nemáš v balíku.";
  }).then(() => {
    list.loading = false;
    sightsChanged(list);
  });
  if (town) {
    Sights.town(town, lat, lon).then((info) => {
      list.info = info;
      if (info) sightsChanged(list);
    });
  }
  return list;
}

/* Tlacidlo "Zaujimavosti": otvori, zavrie alebo nacita zoznam. */
function toggleSights() {
  if (mode === "pick" && pick && pick.result) {
    if (pick.sights) pick.sights.open = !pick.sights.open;
    else {
      pick.sights = newSights(pick.latlng.lat, pick.latlng.lng,
        townName(pick.result.place, pick.result.areas), true);
    }
    renderPick();
  } else if (mode === "here" && me) {
    const moved = hereSights && Lookup.distance(hereSights.lat, hereSights.lon, me.lat, me.lon) > 300;
    if (hereSights && !(moved && !hereSights.open)) hereSights.open = !hereSights.open;
    else {
      const spot = here && here.spot;
      hereSights = newSights(me.lat, me.lon, spot ? townName(spot.place, spot.areas) : "", false);
    }
    renderHere();
  }
}

function reloadSights() {
  const old = currentSights();
  if (!old) return;
  const list = newSights(old.lat, old.lon, old.town, old.fromTap);
  list.groups = old.groups;
  if (mode === "pick") pick.sights = list;
  else hereSights = list;
  sightsChanged(list);
}

const aiButton = (label) =>
  `<button class="button" data-act="ai"><b>AI</b>${esc(label)}</button>`;

/* Udaje o polozke, ktora je prave ukazana na mape. */
function sightInfo(list) {
  const spot = pick.sight;
  const item = pick.result.items[0];
  let body = "";
  if (item.details.length) body += `<div class="rows">${detailRows(item.details)}</div>`;
  body += wikiBlock(item);
  body += '<div class="actions">' + aiButton("Opýtať sa AI na toto miesto");
  if (spot.osm) body += link(spot.osm, "external", "OpenStreetMap");
  if (spot.name) {
    const words = [spot.name, spot.name === list.town ? "" : list.town].join(" ").trim();
    body += link(`https://www.google.com/search?q=${encodeURIComponent(words)}`, "search", "Hľadať na webe");
  }
  body += mapLinks(spot.lat, spot.lon) + "</div>";
  return `<div class="sight-info">${body}</div>`;
}

function sightRows(list, group) {
  const items = list.items.filter((i) => i.group === group);
  const selected = mode === "pick" && pick.sight;
  const rows = items.filter((spot, index) => index < SIGHTS_SHOWN || spot === selected).map((spot) => {
    const active = spot === selected;
    return `<button class="place sight${active ? " selected" : ""}" data-act="sight" data-id="${spot.id}">`
      + `<span class="place-icon violet">${icon(spot.icon)}</span>`
      + `<div><b>${esc(spot.name || spot.label)}</b><small>${esc(spot.name ? spot.label : "bez názvu")}</small></div>`
      + `<span class="place-distance">${esc(spot.distance_text)}<small>${arrow(spot.direction)}`
      + `${esc(spot.direction)}</small></span></button>${active ? sightInfo(list) : ""}`;
  }).join("");
  const more = items.length - SIGHTS_SHOWN;
  return rows + (more > 0 ? `<div class="note">Vypisujem ${SIGHTS_SHOWN} najbližších, ďalších: ${more}.</div>` : "");
}

/* Rozbalovaci zoznam. town je nazov pre nadpis, kym zoznam este nie je otvoreny. */
function sightsBlock(list, town) {
  const name = list && list.open ? list.town || town : town || (list && list.town);
  const open = Boolean(list && list.open);
  let html = `<button class="sights-toggle${open ? " open" : ""}" data-act="sights" aria-expanded="${open}">`
    + `${icon("star")}<span>Zaujímavosti v okolí${name ? `<b>${esc(name)}</b>` : ""}</span>`
    + `${icon("arrow", "turn")}</button>`;
  if (!open) return html;

  html += '<div class="sights">';
  if (list.info) {
    const more = String(list.info.url || "").startsWith("https://")
      ? `<div class="actions">${link(list.info.url, "external", "Celý článok")}</div>` : "";
    const text = list.info.text.length > 400 ? `${list.info.text.slice(0, 400)}…` : list.info.text;
    html += `<div class="wiki"><div class="wiki-title">${icon("book")}${esc(list.info.title)}</div>`
      + `<p>${esc(text)}</p>${more}</div>`;
  }
  if (list.loading) {
    html += skeletons + '<div class="note">Hľadám zaujímavosti…</div>';
  } else if (list.error) {
    html += `<div class="note">${esc(list.error)}</div><div class="actions">`
      + `<button class="button" data-act="sights-retry">${icon("search")}Skúsiť znova</button></div>`;
  } else {
    const missing = [];
    Sights.groups.forEach(([group, label, iconName]) => {
      const count = list.items.filter((i) => i.group === group).length;
      if (!count) {
        if (group !== "other") missing.push(label.toLocaleLowerCase("sk"));
        return;
      }
      const shownGroup = list.groups.has(group);
      html += `<button class="sight-group${shownGroup ? " open" : ""}" data-act="sight-group" `
        + `data-group="${group}" aria-expanded="${shownGroup}">${icon(iconName)}<b>${esc(label)}</b>`
        + `<span>${count}</span>${icon("arrow", "turn")}</button>`;
      if (shownGroup) html += sightRows(list, group);
    });
    if (list.note) html += `<div class="note">${esc(list.note)}</div>`;
    if (!list.items.length) html += '<div class="note">V mape som tu žiadne zaujímavosti nenašiel.</div>';
    else if (missing.length) html += `<div class="note">V mape tu nie je: ${esc(missing.join(", "))}.</div>`;
    html += `<div class="note">Okruh 2 km od ${list.fromTap ? "ťuknutého miesta" : "tvojej polohy pri otvorení zoznamu"}, `
      + "vzdušnou čiarou. Cyklotrasy: iba cyklochodníky z mapy, značené diaľkové trasy v údajoch nie sú.</div>";
  }
  if (!list.loading) html += `<div class="actions">${aiButton("Opýtať sa AI")}</div>`;
  return `${html}</div>`;
}

/* Ukaze polozku zoznamu: nova karta, mapa a kruzok sa presunu na nu. */
function showSight(id) {
  const list = currentSights();
  const spot = list && list.items.find((i) => i.id === id);
  if (!spot) return;
  const item = { id: spot.id, kind: "sight", number: 0, osm: spot.osm, name: spot.name, others: "",
    address: "", type: spot.label, icon: spot.icon, inside: false, distance_text: spot.distance_text,
    details: spot.details, wikidata: spot.wikidata, wikipedia: spot.wikipedia, shape: spot.shape };
  clearTimeout(clickTimer);
  const latlng = L.latLng(spot.lat, spot.lon);
  markSpot(spot.lat, spot.lon);
  pick = { number: ++pickNumber, latlng, selected: 0, wiki: {}, sights: list, sight: spot,
    result: { items: [item], areas: [], place: null, local: false, pack: null, notes: [] } };
  follow = false;
  updateLocateButton();
  $("#sheet").classList.remove("tall");
  openSheet("pick");
  renderPick();
  const body = $("#sheet-body");
  const row = body.querySelector(".sight.selected");
  if (row) body.scrollTop += row.getBoundingClientRect().top - body.getBoundingClientRect().top - 6;
  centerOn(latlng, Math.max(map.getZoom(), 16));
}

/* ================= otazka pre AI ================= */
// otazku na prelet sklada preflight.js
const AI_QUESTIONS = {
  sights: "Nájdi zaujímavosti v okolí do 5 km: múzeá, pamiatky, kostoly, cintoríny, cyklotrasy, kempy, "
    + "reštaurácie, prírodu, vodu a ryby. Pri každej uveď vzdialenosť, smer a prečo tam ísť.",
};
// uradne stranky a jedna komunitna mapa; AI ich nenahradza
const DRONE_LINKS = [
  ["Slovensko: Dopravný úrad, zóny pre drony", "https://letectvo.nsat.sk/bezpilotne-letectvo/zemepisne-oblasti-uas/"],
  ["Slovensko: LPS SR, letecká mapa", "https://gis.lps.sk/"],
  ["Slovensko: LPS SR, NOTAM a formuláre pre drony", "https://aim.lps.sk/web/index.php?fn=600&lng=sk"],
  ["Slovensko: komunitná mapa zón (neoficiálna)", "https://mapy.milujemedrony.sk/"],
  ["Slovinsko: úrad civilného letectva (po anglicky)", "https://www.caa.si/en/geographical-restrictions-for-uas.html"],
];
const aiGroup = L.layerGroup().addTo(map);
let ai = null;                    // otvorene okno AI: {places, selected, view}

const listNames = (list) => !list || list.loading ? []
  : list.items.filter((i) => i.name).slice(0, 25).map((i) => `${i.name} (${i.label})`);

/* Miesta, na ktore sa prave da opytat: podla otvorenej karty, inak moja poloha a stred mapy. */
function aiPlaces() {
  if (mode === "pick" && pick) {
    const { sight, sights, result } = pick;
    if (sight) {
      return [{ label: "Vybraná zaujímavosť", lat: sight.lat, lon: sight.lon, town: sights.town,
        object: `${sight.label}${sight.name ? ` „${sight.name}“` : " bez názvu v mape"}`, names: [] }];
    }
    const item = result && (result.items[pick.selected] || result.items[0]);
    return [{ label: "Ťuknuté miesto", lat: pick.latlng.lat, lon: pick.latlng.lng,
      town: result ? townName(result.place, result.areas) : "",
      object: item && item.name ? `${item.type} „${item.name}“${item.nearby ? ` (${item.distance_text} od miesta)` : ""}` : "",
      names: listNames(sights) }];
  }
  const places = [];
  if (me) {
    const spot = here && Lookup.distance(here.lat, here.lon, me.lat, me.lon) < 300 ? here.spot : null;
    places.push({ label: "Moja poloha", lat: me.lat, lon: me.lon,
      town: spot ? townName(spot.place, spot.areas) : "", object: "",
      names: mode === "here" ? listNames(hereSights) : [] });
  }
  if (mode !== "here" || !places.length) {
    const centre = map.getCenter().wrap();
    places.push({ label: "Stred mapy", lat: centre.lat, lon: centre.lng, town: "", object: "", names: [] });
  }
  return places;
}

function renderAi() {
  const place = ai.places[ai.selected];
  const drone = ai.view === "drone";
  $("#ai").classList.toggle("form", drone);       // formular je hore, aby ho nezakryla klavesnica
  $("#ai-kicker").textContent = drone ? "Prelet dronom" : "Opýtať sa AI";
  $("#ai-title").textContent = place.town ? `${place.label} · ${place.town}` : place.label;
  if (drone) {
    $("#ai-body").innerHTML = pilotHtml(place);
    runCheck(false);
    return;
  }
  let body = "";
  if (ai.places.length > 1) {
    body += '<div class="actions">' + ai.places.map((p, i) =>
      `<button class="button${i === ai.selected ? " chosen" : ""}" data-act="ai-place" data-index="${i}">`
      + `${esc(p.label)}</button>`).join("") + "</div>";
  }
  body += coordsRow(place.lat, place.lon)
    + quickHtml(place)
    + '<details class="step"><summary>Zaujímavosti v okolí</summary>' + providersHtml("sights") + "</details>"
    + '<div class="note">Otázka sa skopíruje a otvorí sa stránka AI. Do poľa na písanie podrž prst, vyber Vložiť '
    + "a odošli. Potrebuje signál. AI sa môže mýliť a jej odpoveď nie je povolenie na let.</div>";
  $("#ai-body").innerHTML = body;
}

/* Bez otvorenej karty oznaci vybrany stred mapy a posunie ho nad okno. */
function showAiPoint() {
  aiGroup.clearLayers();
  const place = ai.places[ai.selected];
  if (mode || place.label !== "Stred mapy") return;
  const latlng = [place.lat, place.lon];
  L.circleMarker(latlng, { radius: 9, color: "#fff", weight: 2.5, fillColor: "#7c5cd6", fillOpacity: 1,
    interactive: false }).addTo(aiGroup);
  const panel = $("#ai");
  if (panel.offsetWidth < map.getSize().x * 0.8) return;       // na sirku je okno vlavo
  const free = map.getSize().y - panel.offsetHeight;
  const at = map.latLngToContainerPoint(latlng);
  if (at.y > free - 20) {
    follow = false;
    updateLocateButton();
    map.panBy([0, at.y - Math.max(free / 2, 90)]);
  }
}

function openAi() {
  clearTimeout(clickTimer);
  const places = aiPlaces();
  ai = { places, selected: mode || (me && follow) ? 0 : places.length - 1 };
  $("#ai").hidden = false;
  renderAi();
  $("#ai-body").scrollTop = 0;
  showAiPoint();
}

function closeAi() {
  ai = null;
  aiGroup.clearLayers();
  $("#ai").hidden = true;
}

/* ================= dron: akcny radius ================= */
const DRONE_FIELDS = [
  ["minutes", "Výdrž batérie (min)", 1, 120],
  ["speed", "Rýchlosť (km/h)", 5, 150],
  ["windOwn", "Vlastný vietor (km/h)", 0, 100],
  ["reserve", "Rezerva batérie (%)", 0, 60],
];
// mine = vlastne vydrze a rychlosti, zvlast pre kazdy dron, bateriu a profil
const droneForm = { model: "m3p", battery: "", profile: "", minutes: "", speed: "", windOwn: "", reserve: "25",
  mine: {}, ...recall("drone") };
delete droneForm.wind;                     // do 3.2 sa vietor zadaval rucne, teraz je z predpovede
const droneGroup = L.layerGroup().addTo(map);
let flight = null;                // vyznaceny dolet: {lat, lon, model, radius (bez vetra), minutes, speed, windOwn, reserve}

const decimal = (value) => String(Math.round(value * 10) / 10).replace(".", ",");

const droneBattery = (model, id) => {
  const list = (DRONES[model] && DRONES[model].batteries) || [];
  return list.find((b) => b.id === id) || list[0] || null;
};

/* Profily letu: rychlost a vydrz, ktore patria k sebe. */
function droneProfiles(model, battery) {
  const drone = DRONES[model];
  if (!drone || !battery) return [];
  const list = [];
  if (drone.own) list.push({ id: "own", name: "S rezervou", speed: drone.own, minutes: battery.minutes });
  list.push({ id: "time", name: battery.guess ? "Výdrž, rýchlosť odhad" : "Najdlhšia výdrž",
    speed: battery.speed, minutes: battery.minutes });
  if (battery.km && battery.kmSpeed) {
    list.push({ id: "range", name: "Najdlhší dolet", speed: battery.kmSpeed,
      minutes: Math.floor(battery.km / battery.kmSpeed * 600) / 10 });     // cas = dolet / rychlost
  }
  if (drone.prefer) list.sort((a, b) => Number(b.id === drone.prefer) - Number(a.id === drone.prefer));
  return list;
}

const droneKey = () => droneBattery(droneForm.model, droneForm.battery)
  ? `${droneForm.model}|${droneForm.battery}|${droneForm.profile}` : "other";

/* Po vybere dronu, baterie alebo profilu doplni vydrz a rychlost: vlastne hodnoty, inak od vyrobcu. */
function droneChoose() {
  if (!DRONES[droneForm.model]) droneForm.model = "other";
  const battery = droneBattery(droneForm.model, droneForm.battery);
  let preset = { minutes: "", speed: "35" };                        // iny dron: cisla zadava clovek
  droneForm.battery = battery ? battery.id : "";
  if (battery) {
    const profiles = droneProfiles(droneForm.model, battery);
    const profile = profiles.find((p) => p.id === droneForm.profile) || profiles[0];
    droneForm.profile = profile.id;
    preset = { minutes: decimal(profile.minutes), speed: decimal(profile.speed) };
  } else droneForm.profile = "";
  Object.assign(droneForm, preset, droneForm.mine[droneKey()]);
}

/* Prve spustenie: hodnoty zadane vo verzii 1.9 ostanu ako vlastne. */
(() => {
  const old = !droneForm.profile && (droneForm.minutes || droneForm.speed)
    ? { minutes: droneForm.minutes, speed: droneForm.speed } : null;
  droneChoose();
  if (!old) return;
  const key = droneKey();
  const kept = { ...droneForm.mine[key] };
  for (const field of ["minutes", "speed"]) {
    if (old[field] && old[field] !== droneForm[field]) kept[field] = old[field];
  }
  if (Object.keys(kept).length) droneForm.mine[key] = kept;
  droneChoose();
  remember("drone", droneForm);
})();

/* Cisla z formulara, alebo text chyby. */
function droneValues() {
  const values = { model: DRONES[droneForm.model] ? droneForm.model : "other",
    battery: droneForm.battery, profile: droneForm.profile };
  for (const [key, label, low, high] of DRONE_FIELDS) {
    const text = String(droneForm[key]).trim().replace(",", ".");
    const number = Number(text);
    if (key === "windOwn" && !text) {                    // prazdne = vietor z predpovede
      values.windOwn = null;
      continue;
    }
    if (!text || !(number >= low && number <= high)) {
      return { error: key === "minutes" && !text ? "Zadaj výdrž batérie v minútach."
        : `${label}: zadaj číslo od ${low} do ${high}.` };
    }
    values[key] = number;
  }
  return { values };
}

/* Najvacsia vzdialenost, z ktorej sa dron vrati. Cesta proti vetru a spat po vetre:
   cas = r/(v-w) + r/(v+w), teda r = cas * (v*v - w*w) / (2*v). Pri bocnom vetre je rezerva vacsia. */
function droneRange({ minutes, speed, wind = 0, reserve }) {
  const usable = minutes * (1 - reserve / 100);                  // min vo vzduchu bez rezervy
  if (wind >= speed) return { usable, radius: 0, upwind: 0, downwind: 0 };
  const radius = usable / 60 * (speed * speed - wind * wind) / (2 * speed) * 1000;     // m
  const time = (kmh) => radius / 1000 / kmh * 60;
  return { usable, radius, upwind: time(speed - wind), downwind: time(speed + wind) };
}

/* Priblizna vydrz pri vyssej rychlosti: medzi bodom vydrze a bodom doletu od vyrobcu. */
function droneMinutesAt({ minutes, speed: slow, km, kmSpeed, guess }, speed) {
  if (guess || !km || !kmSpeed || speed <= slow * 1.15) return 0;
  const fast = km / kmSpeed * 60;
  if (speed >= kmSpeed) return fast;
  return minutes + (fast - minutes) * (speed - slow) / (kmSpeed - slow);
}

function droneWarnings({ model, battery: id, minutes, speed, wind, reserve }) {
  const drone = DRONES[model];
  const battery = droneBattery(model, id);
  const list = [];
  if (drone.maxWind && wind > drone.maxWind) {
    list.push(`Vietor je silnejší, než výrobca povoľuje (${drone.maxWind} km/h).`);
  }
  if (!reserve) list.push("Bez rezervy batérie nezostane nič na vzlet, pristátie ani nečakaný vietor.");
  if (!battery) return list;
  if (!drone.maxWind) list.push("Odolnosť tohto dronu proti vetru nemám overenú.");
  if (drone.vmax && speed > drone.vmax) list.push(`Dron podľa DJI letí najviac ${drone.vmax} km/h.`);
  if (minutes > battery.minutes) {
    list.push(`Výrobca udáva pre túto batériu najviac ${battery.minutes} min aj v ideálnych podmienkach.`);
  }
  const expected = droneMinutesAt(battery, speed);
  if (expected && minutes > expected + 0.5) {
    list.push(`Pri ${decimal(speed)} km/h vychádza z údajov DJI najviac asi ${Math.floor(expected)} min. `
      + "Skráť výdrž.");
  } else if (!expected && !battery.guess && speed > battery.speed * 1.15) {
    list.push(`Údaj DJI o výdrži platí pri ${decimal(battery.speed)} km/h. Pri rýchlejšom lete batéria `
      + "vydrží kratšie.");
  }
  if (battery.region) list.push(battery.region);
  if (battery.heavy) list.push("S batériou Plus váži dron viac ako 249 g a platia iné pravidlá.");
  return list;
}

/* Co vychadza z udajov vyrobcu pre kazdy profil pri danom vetre (najhorsi smer) a rezerve. */
function droneCompare(wind) {
  const profiles = droneProfiles(droneForm.model, droneBattery(droneForm.model, droneForm.battery));
  const text = String(droneForm.reserve).trim();
  const reserve = text ? Number(text.replace(",", ".")) : NaN;
  if (!profiles.length || !(reserve >= 0 && reserve <= 60)) return "";
  const title = wind === null ? "bez vetra" : `pri vetre ${Math.round(wind)} km/h, proti vetru aj po ňom`;
  return `<div class="note">Z údajov DJI ${title}:</div><div class="drone-specs">`
    + profiles.map((p) => {
      const { radius } = droneRange({ minutes: p.minutes, speed: p.speed, wind: wind || 0, reserve });
      return `<span>${esc(p.name)}: ${decimal(p.speed)} km/h, ${decimal(p.minutes)} min</span>`
        + `<b>${radius ? esc(Lookup.formatDistance(radius)) : "nevráti sa"}</b>`;
    }).join("") + "</div>";
}

/* Vietor pre miesto, pre ktore sa prave pocita. Ak este nepresiel, vysledok sa po prichode prekresli. */
function droneWind(own) {
  const place = ai && ai.places[ai.selected];
  if (!place) return { wind: null, busy: false };
  return Wind.forPlace(place.lat, place.lon, own, () => {
    const box = $("#drone-result");
    if (box) box.innerHTML = droneResult();
  });
}

function droneResult() {
  const reset = droneForm.mine[droneKey()] && droneKey() !== "other"
    ? '<div class="actions"><button class="button" data-act="drone-reset">Vrátiť údaje DJI</button></div>' : "";
  const { values, error } = droneValues();
  if (error) return `<div class="note">${esc(error)}</div>${reset}${droneCompare(null)}`;
  const calm = droneRange(values).radius;
  const { wind, busy } = droneWind(values.windOwn);
  const far = (metres) => esc(Lookup.formatDistance(metres));
  let box = `<div class="drone-result"><b>Polomer ${far(calm)}</b>`
    + `<span>bez vetra, od štartu aj s návratom. Let ${decimal(droneRange(values).usable)} min `
    + `z ${decimal(values.minutes)}.</span>`
    + `<span>${busy ? "Zisťujem vietor, doplní sa sám. Vyznačiť môžeš už teraz."
      : "Vietor som nezistil. Over ho, tento polomer s ním neráta."}</span></div>`;
  if (wind) {
    const from = wind.from === null ? null : wind.from;
    const up = Wind.range(values, wind.speed, from, from || 0);
    const down = from === null ? null : Wind.range(values, wind.speed, from, from + 180);
    const cross = from === null ? up : Wind.range(values, wind.speed, from, from + 90);
    const what = `Vietor ${Math.round(wind.speed)} km/h${from === null ? ", smer neznámy" : ` od ${Wind.side(from)}`}`
      + `${wind.own ? " (tvoja hodnota)" : " (predpoveď)"}.`;
    box = `<div class="drone-result stop"><b>Neštartuj</b><span>${what} Je rovnaký alebo silnejší ako rýchlosť `
      + `letu ${decimal(values.speed)} km/h, dron by sa nemusel vrátiť.</span></div>`;
    if (up.metres) {
      const turn = down
        ? `Ak letíš najprv proti vetru, otoč sa po <b>${decimal(up.out)} min</b> (batéria <b>`
          + `${Math.round(up.turnPct)} %</b>). Ak po vetre, už po <b>${decimal(down.out)} min</b> (batéria <b>`
          + `${Math.round(down.turnPct)} %</b>).`
        : "Smer vetra nepoznám, čísla sú pre najhorší prípad.";
      const size = cross.metres - up.metres > 15
        ? `${far(up.metres)} až ${far(cross.metres)}` : far(up.metres);
      box = `<div class="drone-result"><b>Dolet ${size}</b>`
        + `<span>${what} Najkratší proti vetru aj po ňom, najdlhší bokom. Bez vetra ${far(calm)}.</span>`
        + `<span>${turn}</span></div>`;
    }
  }
  const notes = droneWarnings({ ...values, wind: wind ? wind.speed : 0 });
  return box + notes.map((text) => `<div class="note warning">${esc(text)}</div>`).join("")
    + reset + droneCompare(wind ? wind.speed : null);
}

/* Karta parametrov vybraneho dronu. */
function droneSpecs() {
  const drone = DRONES[droneForm.model];
  const battery = droneBattery(droneForm.model, droneForm.battery);
  if (!battery) return "";
  const at = (speed) => (speed ? ` pri ${decimal(speed)} km/h` : "");
  const rows = [
    ["Hmotnosť", battery.weight || (battery.heavy ? "viac ako 249 g" : drone.weight)],
    ["Max. výdrž", `${battery.minutes} min${battery.guess ? "" : at(battery.speed)}`],
    ["Dolet jedným smerom", battery.km ? `${decimal(battery.km)} km${at(battery.kmSpeed)}` : ""],
    ["Max. rýchlosť", drone.vmax ? `${drone.vmax} km/h` : ""],
    ["Odolnosť proti vetru", drone.maxWind ? `${drone.maxWind} km/h` : ""],
  ];
  return `<h3>Parametre: ${esc(drone.name)}</h3><div class="drone-specs">`
    + rows.map(([label, value]) => `<span>${label}</span><b>${esc(value || "neoverené")}</b>`).join("")
    + "</div>"
    + (drone.note ? `<div class="note">${esc(drone.note)}</div>` : "")
    + `<div class="actions">${link(drone.url, "external", "Zdroj údajov: DJI (po anglicky)")}</div>`;
}

function droneSelect(field, label, options) {
  return `<label class="wide">${label}<select data-drone="${field}">${options}</select></label>`;
}

const droneOption = (value, chosen, text) =>
  `<option value="${value}"${value === chosen ? " selected" : ""}>${esc(text)}</option>`;

/* Vypocet doletu; dron a bateria sa vyberaju v kroku 0. */
function droneCalcHtml() {
  const battery = droneBattery(droneForm.model, droneForm.battery);
  let selects = "";
  if (battery) {
    const profiles = droneProfiles(droneForm.model, battery);
    if (profiles.length > 1) {
      selects += droneSelect("profile", "Spôsob letu", profiles.map((p) =>
        droneOption(p.id, droneForm.profile, `${p.name}: ${decimal(p.speed)} km/h, ${decimal(p.minutes)} min`))
        .join(""));
    }
  }
  const fields = DRONE_FIELDS.map(([key, label]) => `<label>${esc(label)}<input id="drone-${key}" `
    + `data-drone="${key}" type="text" inputmode="decimal" autocomplete="off" value="${esc(droneForm[key])}"`
    + `${key === "windOwn" ? ' placeholder="z predpovede"' : ""}>`
    + "</label>").join("");
  const hint = !battery ? "Pri inom drone zadaj výdrž a rýchlosť sám."
    : "Výdrž je predvyplnená z laboratórneho údaja DJI (bez vetra, do vybitia). Prepíš ju na to, čo tvoja "
      + `batéria naozaj vydrží, appka si to zapamätá.${battery.guess && droneForm.profile === "time"
        ? " Rýchlosť je môj opatrný odhad, over si ju." : ""}`;
  return `<div class="drone-fields">${selects}${fields}</div>`
    + `<div class="note">${esc(hint)}</div>`
    + `<div id="drone-result">${droneResult()}</div>`
    + '<button class="button primary full" data-act="drone-draw">'
    + `${icon("target")}Vyznačiť dolet na mape</button>`
    + '<div class="note warning">Kruh ukazuje iba výdrž batérie, nie kam smieš letieť. V otvorenej kategórii '
    + "musíš drona stále vidieť a letieť najviac 120 m nad zemou.</div>"
    + '<div class="note">Vietor appka berie z predpovede pre miesto štartu a tvoju výšku. Vlastný vietor vyplň '
    + "iba vtedy, keď si ho nameral (m/s vynásob 3,6); smer ostane z predpovede. Rýchlosť letu je rýchlosť voči "
    + "vzduchu. Appka neráta chlad, stúpanie, terén ani dosah signálu.</div>"
    + droneSpecs();
}

/* Prekresli formular a necha ho odrolovany na tom istom mieste. */
function droneRedraw() {
  const body = $("#ai-body");
  const top = body.scrollTop;
  renderAi();
  body.scrollTop = top;
}

function droneInput(field, type) {
  const key = field.dataset.drone;
  const select = field.tagName === "SELECT";
  if (type !== (select ? "change" : "input")) return;
  if (select) {
    droneForm[key] = field.value;
    if (key === "model") Object.assign(droneForm, { battery: "", profile: "" });
    droneChoose();
    remember("drone", droneForm);
    droneRedraw();
    return;
  }
  droneForm[key] = field.value;
  if (key === "minutes" || key === "speed") {
    const mine = { ...droneForm.mine[droneKey()] };
    if (field.value.trim()) mine[key] = field.value;
    else delete mine[key];
    if (Object.keys(mine).length) droneForm.mine[droneKey()] = mine;
    else delete droneForm.mine[droneKey()];
  }
  remember("drone", droneForm);
  const box = $("#drone-result");
  if (box) box.innerHTML = droneResult();
}

function droneReset() {
  delete droneForm.mine[droneKey()];
  droneChoose();
  remember("drone", droneForm);
  droneRedraw();
}

/* Posledne miesto, ktore pouzivatel vyznacil; odtial sa kresli dolet po tuknuti na oranzove pole. */
let lastSpot = recall("spot");

function markSpot(lat, lon) {
  lastSpot = { lat, lon };
  remember("spot", lastSpot);
}

/* Co urcuje farby: podkategoria drona, planovana vyska a cas. */
function flightOptions() {
  const saved = recall("pilot") || {};
  const entry = (saved.drones || {})[(flight || droneForm).model] || {};
  const planned = Date.parse((recall("marks") || {}).planned || "");
  return { sub: Preflight.subcategory({ cls: entry.cls, weight: entry.weight, a2: saved.a2 }),
    height: Airspace.height(saved.height === undefined ? "50" : saved.height),
    from: planned > Date.now() ? planned : Date.now() };
}

/* Zapne alebo vypne vrstvu vsetkych uradnych zon. */
async function toggleZones() {
  const button = $("#zones-button");
  const result = await Zones.toggleAll(map, flightOptions());
  button.classList.toggle("active", result.on);
  if (result.text) toast(result.text);
}

/* Ukaze cely kruh pod oranzovym polom. */
let chipHidden = recall("chiphide") === true;
function setChipHidden(hide) {
  chipHidden = hide;
  remember("chiphide", hide);
  $("#drone-chip").hidden = !flight || hide;
  if (flight) showCircle();
}
function showCircle() {
  const chip = $("#drone-chip");
  const dock = $("#wind-dock");
  const below = dock.hidden ? 40 : window.innerHeight - dock.getBoundingClientRect().top + 8;
  const above = chip.hidden ? 90 : chip.offsetTop + chip.offsetHeight + 12;
  // ked panely zaberu takmer celu obrazovku, kruh sa radsej ciastocne prekryje, nez aby zmizol
  const fits = window.innerHeight - above - below > 150;
  map.fitBounds(L.latLng(flight.lat, flight.lon).toBounds(flight.radius * 2),
    { paddingTopLeft: [20, above], paddingBottomRight: [20, fits ? below : 40] });
}

/* Tuknutie na pole "Okolie startu": vrati dolet, vietor a ostatne na obrazovku. */
function showFlightAgain() {
  closeSheet();
  if (flight) {
    follow = false;
    updateLocateButton();
    drawFlight();
    showCircle();
    return;
  }
  const spot = marks || lastSpot || me;
  if (spot) windFrom(spot.lat, spot.lon);
}

/* Tuknutie na oranzove pole: dolet od posledneho vyznaceneho miesta. */
function flightHere() {
  if (!flight) return;
  const spot = lastSpot || me;
  if (spot) {
    flight = { ...flight, lat: spot.lat, lon: spot.lon };
    remember("flight", flight);
  }
  closeSheet();
  follow = false;
  updateLocateButton();
  drawFlight();
  showCircle();
}

/* Legenda farieb a stav kontroly v oranzovom poli. */
function drawZoneKey(state) {
  const box = $("#zone-key");
  if (!box || !flight) return;
  const again = ' <button class="button" data-act="zone-retry">Skúsiť znova</button>';
  const auto = state.retry ? " O chvíľu to skúsim sám." : "";
  const notes = [];
  if (state.height > Airspace.OPEN_MAX) {
    notes.push("<em>Výška nad 120 m je v otvorenej kategórii zakázaná.</em>");
  }
  if (state.start.length) {
    const red = state.start.some((hit) => hit.color === "red");
    notes.push(`<em>Štart je ${red ? "v červenej zóne" : "pri úradnej zóne alebo v neistej zóne"}: `
      + `${esc(state.start.slice(0, 3).map((hit) => hit.zone.id).join(", "))}.</em>`);
  }
  if (!state.status.ok) notes.push(`${esc(state.status.text)} Zelenú neukážem.${again}`);
  if (state.loading) notes.push(`Kontrolujem mapu: ${state.done} z ${state.total}. Oranžová = zatiaľ neoverené.`);
  else if (state.failed) notes.push(`Časť mapy sa nenačítala, ostáva oranžová.${auto}${again}`);
  if (state.extra === "busy") notes.push("Overujem štát, letiská a väznice…");
  if (state.extra === "failed") {
    notes.push(`<em>Štát, letiská a väznice som neoveril, preto nič nie je zelené.</em>${auto}${again}`);
  }
  if (state.country === "other") notes.push("Miesto nie je na Slovensku, preto nič nie je zelené.");
  else if (state.border) notes.push("Blízko je štátna hranica: pás pri nej a územie za ňou ostávajú oranžové.");
  if (!state.sub) notes.push("Triedu drona nepoznám: zelená platí s najprísnejším odstupom 150 m od zástavby.");
  if (state.rough) notes.push("Veľký okruh: menšie objekty môžu chýbať.");
  const far = flight.radius > 1000 ? " Drona musíš stále vidieť, na celý kruh nedovidíš." : "";
  notes.push(`Farby platia do ${state.height} m. NOTAM appka nepozná.${far}`);
  notes.push("<strong>Ťukni na toto pole:</strong> dolet od posledného ťuknutého miesta.");
  box.innerHTML = '<p class="zone-colors"><span><i class="go"></i>povolené za bežných pravidiel</span>'
    + '<span><i class="care"></i>neisté, over</span><span><i class="no"></i>zákaz alebo len s povolením</span></p>'
    + notes.map((note) => `<small>${note}</small>`).join("");
}

/* Kruh akcneho radiusu a listok s udajmi. */
function drawFlight() {
  droneGroup.clearLayers();
  const chip = $("#drone-chip");
  chip.hidden = !flight || chipHidden;
  $("#compass-button").hidden = !flight;
  if (!flight) {
    Compass.stop();
    Zones.clear();
    Wind.show();
    water = null;
    drawWater();
    return;
  }
  const home = [flight.lat, flight.lon];
  const size = Lookup.formatDistance(flight.radius);
  L.circle(home, { radius: flight.radius, color: "#fff", weight: 1.5, opacity: .75, dashArray: "3 8", fill: false,
    interactive: false }).addTo(droneGroup);
  L.circleMarker(home, { radius: 6, color: "#04131c", weight: 2, fillColor: "#f5b342", fillOpacity: 1,
    interactive: false }).addTo(droneGroup);
  marker([flight.lat + flight.radius / 110540, flight.lon],
    `<div class="map-label drone-label">bez vetra ${esc(size)}</div>`, [0, 0], [0, 0]).addTo(droneGroup);
  chip.innerHTML = `${icon("drone")}<div><b>Rádius bez vetra ${esc(size)}</b><small>${decimal(flight.minutes)} min · `
    + `${decimal(flight.speed)} km/h · rezerva ${decimal(flight.reserve)} %</small></div>`
    + '<button class="button" data-act="drone-edit">Upraviť</button>'
    + `<button class="icon-button" data-act="drone-hide" aria-label="Skryť okno">${icon("close")}</button>`
    + '<div id="zone-key" class="zone-key"></div>';
  Zones.show(map, flight, flightOptions(), drawZoneKey);
  Wind.show();
  if (showRiver) refreshWater(false);
}

function markFlight() {
  if (!ai) return;
  const { values, error } = droneValues();
  if (error) {
    toast(error);
    return;
  }
  const place = ai.places[ai.selected];
  startFlight(values, place.lat, place.lon);
}

/* Vyznaci dolet od miesta; okruh bez vetra urcuje oblast farieb, vietor sa kresli dnu. */
function startFlight(values, lat, lon) {
  flight = { ...values, lat, lon, radius: droneRange(values).radius };
  chipHidden = false;
  remember("chiphide", false);
  remember("flight", flight);
  markSpot(lat, lon);
  closeSheet();                   // zavrie kartu aj okno AI, nech je vidiet cely kruh
  follow = false;
  updateLocateButton();
  drawFlight();
  showCircle();
}

/* Tuknutie na riadok o vetre: dolet rovno odtialto s ulozenym dronom. Bez udajov otvori vypocet. */
function windFrom(lat, lon) {
  const { values, error } = droneValues();
  if (error) openCalc(lat, lon);
  else startFlight(values, lat, lon);
}

function editFlight() {
  if (!flight) return;
  Object.assign(droneForm, { model: flight.model, battery: flight.battery || "", profile: flight.profile || "" });
  droneChoose();                                // doplni platnu bateriu a profil aj pre radius z verzie 1.9
  Object.assign(droneForm, { minutes: decimal(flight.minutes), speed: decimal(flight.speed),
    windOwn: flight.windOwn === null ? "" : decimal(flight.windOwn), reserve: decimal(flight.reserve) });
  openCalc(flight.lat, flight.lon);
}

/* Otvori rovno vypocet doletu pre dane miesto startu. */
function openCalc(lat, lon) {
  clearTimeout(clickTimer);
  ai = { places: [{ label: "Miesto štartu", lat, lon, town: "", object: "", names: [] }],
    selected: 0, view: "drone", calc: true };
  aiGroup.clearLayers();
  $("#ai").hidden = false;
  renderAi();
  $("#calc").scrollIntoView({ block: "start" });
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
    const onlyNear = answer.items.length && answer.items[0].nearby;
    if (onlyNear) found = "Priamo na tomto bode voda zakreslená nie je. Ukazujem vodu v okolí.";
    if (answer.partial) {
      found = `Server s objektmi mapy neodpovedal, preto môžu niektoré objekty chýbať. ${onlyNear ? found
        : "Skús ťuknúť znova o chvíľu."}`;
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
  markSpot(latlng.lat, latlng.lng);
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

const detailRows = (details) => details.map((row) =>
  `<span>${esc(row.label)}</span>` + (row.url
    ? `<a href="${esc(row.url)}" target="_blank" rel="noopener">${esc(row.value)}</a>`
    : `<b>${esc(row.value)}</b>`)).join("");

/* Bod toku alebo brehu najblizsie k tuknutiu. */
function closestPoint(water, latlng) {
  let at = null;
  let best = Infinity;
  water.shape.lines.forEach((line) => line.forEach((point) => {
    const metres = Lookup.distance(latlng.lat, latlng.lng, point[0], point[1]);
    if (metres < best) [best, at] = [metres, point];
  }));
  return at;
}

/* Voda v okoli: modre obrysy a stitky s nazvom a vzdialenostou. */
function drawNearWater(list, latlng) {
  const style = { color: "#4cc3ff", weight: 3, opacity: .9, interactive: false };
  list.forEach((water) => {
    const { type, lines } = water.shape;
    if (type === "polygon") L.polygon(lines.map((line) => [line]), { ...style, fillOpacity: .4 }).addTo(pickGroup);
    else L.polyline(lines, style).addTo(pickGroup);
    if (!water.name && type !== "polygon") return;     // bezmenny tok bez stitka, nech sa neprekryvaju
    const name = water.name || `${water.type} bez n\u00e1zvu`;
    marker(closestPoint(water, latlng), `<div class="map-label river-label">${esc(name)} \u00b7 ${esc(water.distance_text)}</div>`,
      [0, 0], [0, 0]).addTo(pickGroup);
  });
}

function renderPick() {
  const { latlng, result, sight } = pick;      // sight: karta otvorena zo zoznamu zaujimavosti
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
  if (sight) {
    if (pick.sights.fromTap) {
      chips += `<span class="chip">${arrow(sight.direction)}${esc(sight.distance_text)} od ťuknutia</span>`;
    }
  } else if (item) {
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
    body += sightsBlock(pick.sights, townName(place, areas));
    if (sight && !(pick.sights.open && pick.sights.groups.has(sight.group))) body += sightInfo(pick.sights);
    body += result.notes.map((note) => `<div class="note">${esc(note)}</div>`).join("");
    if (result.local && !item) body += '<div class="note">Presne tu nie je nič zakreslené.</div>';
    if (result.failed || result.partial) {
      body += `<div class="actions"><button class="button" data-act="retry">${icon("search")}Skúsiť znova</button></div>`;
    }
  }

  const row = (other) => `<button class="place${other === item ? " chosen-water" : ""}" data-act="select" `
    + `data-index="${items.indexOf(other)}"><span class="place-icon violet">${icon(other.icon)}</span>`
    + `<div><b>${esc(other.name || other.type)}</b><small>${esc(other.name ? other.type : "bez názvu v mape")}</small></div>`
    + `<span class="place-distance">${esc(other.inside ? "tu" : other.distance_text)}</span></button>`;
  const near = items.filter((other) => other.nearby);
  if (near.length) body += `<h3>Voda v okolí do 500 m</h3>${near.map(row).join("")}`;

  if (areas.length) {
    body += '<h3>Leží v</h3><div class="rows">'
      + areas.map((a) => `<span>${esc(a.type)}</span><b>${esc(a.name)}</b>`).join("") + "</div>";
  }
  if (!sight) {              // pri polozke zo zoznamu su tieto udaje priamo pod nou
    if (item && item.details.length) {
      body += `<h3>Čo sa o ňom vie</h3><div class="rows">${detailRows(item.details)}</div>`;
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
  }

  const rest = items.filter((other) => other !== item && !other.nearby);
  if (rest.length) body += `<h3>Ďalšie objekty tu</h3>${rest.map(row).join("")}`;

  const where = sight ? (pick.sights.town ? `v okolí: ${pick.sights.town}` : "")
    : whereText(place, areas);
  fillSheet(item ? item.icon : "search", type, title, where, body,
    (result && result.local ? "Hľadané v telefóne · " : "") + FOOT + " · Wikipédia (CC BY-SA)",
    `pick:${pick.number}:${pick.selected}`);

  const run = ++paintRun;
  Draw.highlight(pickGroup, item, result ? result.pack : null, latlng, () => run === paintRun)
    .catch((error) => console.error(error));
  drawNearWater(near, latlng);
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

/* ================= voda v dosahu drona (modra vrstva, nazvy, smer toku, vzdialenost) ================= */
let water = null;                 // {key, items} voda v kruhu doletu, uz orezana na kruh
let waterBusy = false;
const WATER_MAX = 7000;           // dalej sa voda nehlada (kvoli poctu dlazdic)
const FLOWING = ["river", "stream", "canal", "ditch", "drain"];

/* Orezanie na kruh doletu v metroch od stredu. */
function waterClipper(lat0, lon0, radius) {
  const sx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const sy = 110540;
  const toXY = ([lat, lon]) => [(lon - lon0) * sx, (lat - lat0) * sy];
  const toLL = ([x, y]) => [lat0 + y / sy, lon0 + x / sx];
  const circle = Array.from({ length: 72 }, (_, i) => [radius * Math.cos(i * Math.PI / 36),
    radius * Math.sin(i * Math.PI / 36)]);

  function clipLine(line) {
    const runs = [];
    let run = null;
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, ay] = toXY(line[i]);
      const [bx, by] = toXY(line[i + 1]);
      const dx = bx - ax;
      const dy = by - ay;
      const q = dx * dx + dy * dy;
      let start = 0;
      let end = 1;
      if (q === 0) {
        if (ax * ax + ay * ay > radius * radius) { run = null; continue; }
      } else {
        const half = (ax * dx + ay * dy) / q;
        const disc = half * half - (ax * ax + ay * ay - radius * radius) / q;
        if (disc < 0) { run = null; continue; }
        start = Math.max(0, -half - Math.sqrt(disc));
        end = Math.min(1, -half + Math.sqrt(disc));
        if (start >= end) { run = null; continue; }
      }
      const at = (t) => toLL([ax + t * dx, ay + t * dy]);
      if (!run || start > 1e-9) {
        run = [at(start)];
        runs.push(run);
      }
      run.push(at(end));
      if (end < 1 - 1e-9) run = null;
    }
    return runs;
  }

  function clipRing(ring) {
    let out = ring.map(toXY);
    for (let i = 0; i < circle.length && out.length; i++) {
      const [px, py] = circle[i];
      const [qx, qy] = circle[(i + 1) % circle.length];
      const inside = ([x, y]) => (qx - px) * (y - py) - (qy - py) * (x - px) >= 0;
      const cross = ([x1, y1], [x2, y2]) => {
        const d1 = (qx - px) * (y1 - py) - (qy - py) * (x1 - px);
        const d2 = (qx - px) * (y2 - py) - (qy - py) * (x2 - px);
        const t = d1 / (d1 - d2);
        return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
      };
      const next = [];
      out.forEach((point, n) => {
        const before = out[(n + out.length - 1) % out.length];
        if (inside(point)) {
          if (!inside(before)) next.push(cross(before, point));
          next.push(point);
        } else if (inside(before)) next.push(cross(before, point));
      });
      out = next;
    }
    return out.length >= 3 ? out.map(toLL) : null;
  }

  return { clipLine, clipRing };
}

/* Smer toku: z prveho do posledneho bodu najdlhsieho useku. */
function waterFlow(item, items) {
  const source = item.type === "line" ? item
    : items.find((other) => other.type === "line" && other.name && other.name === item.name
      && other.className === "river");
  if (!source || !FLOWING.includes(source.className)) return "";
  const longest = source.lines.reduce((best, line) => (line.length > best.length ? line : best), []);
  if (longest.length < 2) return "";
  const [a, b] = [longest[0], longest[longest.length - 1]];
  return a[0] === b[0] && a[1] === b[1] ? "" : Lookup.direction(a[0], a[1], b[0], b[1]);
}

/* Popisy dostane najblizsia voda, najblizsia pomenovana a najblizsi tok, najviac 4, kazdy nazov raz. */
function waterPicks(items) {
  const picks = [];
  const add = (item) => {
    if (item && !picks.includes(item) && !(item.name && picks.some((p) => p.name === item.name))) picks.push(item);
  };
  add(items[0]);
  add(items.find((item) => item.name));
  add(items.find((item) => item.type === "line" && FLOWING.includes(item.className)));
  items.forEach((item) => { if (picks.length < 4 && item.name) add(item); });
  return picks.sort((a, b) => a.metres - b.metres);
}

function drawWater() {
  waterGroup.clearLayers();
  if (!showRiver || !water || !flight) return;
  const from = [flight.lat, flight.lon];
  water.items.forEach((item) => {
    if (item.type === "polygon") {
      item.lines.forEach((ring) => L.polygon(ring, { stroke: false, fillColor: "#1f9bff", fillOpacity: .38,
        interactive: false }).addTo(waterGroup));
      item.lines.forEach((ring) => L.polyline(ring, { color: "#6fcbff", weight: 1.2, opacity: .7,
        interactive: false }).addTo(waterGroup));
    } else {
      item.lines.forEach((line) => {
        L.polyline(line, { color: "#1f9bff", weight: 14, opacity: .25, interactive: false }).addTo(waterGroup);
        L.polyline(line, { color: "#35b4f5", weight: 3.5, opacity: .95, interactive: false }).addTo(waterGroup);
      });
    }
  });
  waterPicks(water.items).forEach((item) => {
    const flow = waterFlow(item, water.items);
    const title = `${item.name || `${item.kind} (bez názvu)`}${flow ? ` · tečie na ${flow}` : ""}`;
    if (item.inside) {
      marker(from, `<div class="map-label water-name">Štart je na vode: ${esc(title)}</div>`, [0, 0], [0, 0])
        .addTo(waterGroup);
      return;
    }
    L.polyline([from, item.point], { color: "#4cc3ff", weight: 2, opacity: .95, dashArray: "3 6",
      interactive: false }).addTo(waterGroup);
    L.circleMarker(item.point, { radius: 4, color: "#fff", weight: 2, fillColor: "#1f9bff", fillOpacity: 1,
      interactive: false }).addTo(waterGroup);
    marker(item.point, `<div class="map-label water-name">${esc(title)}</div>`, [0, 0], [0, 0]).addTo(waterGroup);
    const middle = [(from[0] + item.point[0]) / 2, (from[1] + item.point[1]) / 2];
    marker(middle, `<div class="map-label water-dist">${esc(Lookup.formatDistance(item.metres))}</div>`,
      [0, 0], [0, 0]).addTo(waterGroup);
  });
}

/* Stiahne vodu v kruhu doletu z internetu. force = po ťuknutí na tlačidlo: ukáže hlásenie a kruh. */
async function refreshWater(force) {
  if (!flight || waterBusy) return;
  const key = `${flight.lat.toFixed(5)},${flight.lon.toFixed(5)},${Math.round(flight.radius)}`;
  if (!force && water && water.key === key) return;
  waterBusy = true;
  const { lat, lon, radius } = flight;
  let error = "";
  let found = [];
  try {
    found = await Lookup.waterMap(lat, lon, Math.min(radius + 200, WATER_MAX));
  } catch (problem) {
    error = problem.message;
  }
  waterBusy = false;
  if (!showRiver || !flight) return;
  if (error) {
    toast(`Vodu sa nepodarilo načítať (${error}).`);
    return;
  }
  const clip = waterClipper(lat, lon, radius);
  const items = found.filter((item) => item.metres <= radius).map((item) => {
    const lines = item.type === "polygon" ? item.lines.map(clip.clipRing).filter(Boolean)
      : item.lines.flatMap(clip.clipLine);
    return { ...item, lines };
  }).filter((item) => item.lines.length);
  water = { key, items };
  drawWater();
  drawArrows();
  if (!force) return;
  if (!items.length) {
    toast("V rozsahu doletu sa nenachádza žiadna voda.");
    return;
  }
  const first = items[0];
  const name = first.name ? `${first.kind} ${first.name}` : `${first.kind} (bez názvu)`;
  toast(first.inside ? `Štart je na vode: ${name}` : `Najbližšia voda: ${name}, ${Lookup.formatDistance(first.metres)}`);
  showCircle();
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
  drawWater();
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
  if (showRiver && water && flight) {                 // smer toku vo vode v kruhu doletu
    water.items.filter((item) => item.type === "line" && FLOWING.includes(item.className))
      .forEach((item) => chevrons(item.lines));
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
  body += sightsBlock(hereSights, spot ? townName(spot.place, spot.areas) : "");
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
  if (ai) {                       // tuknutie do mapy iba zavrie okno AI
    closeAi();
    return;
  }
  clickTimer = setTimeout(() => {
    if (map.getZoom() < 14) {
      if (Wind.tapFar(event.latlng.wrap())) return;       // s doletom na mape aspon prelet k bodu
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
  if (action === "risk-show") showFlightAgain();
  if (action === "compass") Compass.start();      // musi byt hned po tuknuti, inak sa iPhone neopyta na senzor
  if (action === "compass-close") Compass.stop();
  if (action === "compass-near") Compass.zoom(1);
  if (action === "compass-far") Compass.zoom(-1);
  if (action.startsWith("relief")) {
    if (action === "relief") Compass.stop();
    Relief.action(action, button);
  }
  if (action === "tdf") {                           // 3DF: 3D domy, teren a draha letu
    Compass.stop();
    const spot = (typeof flight !== "undefined" && flight) || (typeof marks !== "undefined" && marks) || (typeof lastSpot !== "undefined" && lastSpot) || me;
    ThreeDF.open(spot && spot.lat ? { lat: spot.lat, lon: spot.lon, radius: (typeof flight !== "undefined" && flight) ? flight.radius : 0 } : {});
  }
  if (action.startsWith("peak")) {
    if (action === "peak") Compass.stop();
    Peak.action(action, button);                   // otvorenie musi byt hned po tuknuti, kvoli senzoru
  }
  if (action === "close") closeSheet();
  if (action === "sights") toggleSights();
  if (action === "sights-retry") reloadSights();
  if (action === "sight") showSight(button.dataset.id);
  if (action === "ai") openAi();
  if ((action === "ai-drone" || action === "ai-back") && ai) {
    ai.view = action === "ai-drone" ? "drone" : "";
    renderAi();
    $("#ai-body").scrollTop = 0;
  }
  if (action === "drone-draw") markFlight();
  if (action === "drone-reset" && ai) droneReset();
  if (action === "drone-edit") editFlight();
  if (action === "drone-here") flightHere();
  if (action === "wind-here") windFrom(Number(button.dataset.lat), Number(button.dataset.lon));
  if (action === "wind-hour") Wind.hour(Number(button.dataset.ahead));
  if (action === "wind-fold") {
    Wind.fold();
    if (flight) showCircle();
  }
  if (action === "wind-more") Wind.details();
  if (action === "wind-retry") Wind.retry();
  if (action === "drone-spot") openCalc(Number(button.dataset.lat), Number(button.dataset.lon));
  if (action === "zone-retry") Zones.retry();
  if (action === "zones-all") toggleZones();
  if (action === "drone-hide") setChipHidden(true);
  if (action === "chip-show" && flight && chipHidden) setChipHidden(false);
  if (action === "drone-clear") {
    chipHidden = false;
    remember("chiphide", false);
    flight = null;
    remember("flight", null);
    drawFlight();
  }
  if (action === "ai-place" && ai) {
    ai.selected = Number(button.dataset.index);
    renderAi();
    showAiPoint();
  }
  if (action === "sight-group") {
    const list = currentSights();
    if (list) {
      const { group } = button.dataset;
      if (!list.groups.delete(group)) list.groups.add(group);
      sightsChanged(list);
    }
  }
  if (action === "copy") copyText(button.dataset.text);
  if (action === "retry" && pick) startPick(pick.latlng);
  if (action === "select" && pick) {
    pick.selected = Number(button.dataset.index);
    renderPick();
    $("#sheet-body").scrollTop = 0;
    const chosen = pick.result.items[pick.selected];
    if (chosen && chosen.nearby) {                      // ukaz v mape tuknutie aj vybranu vodu
      $("#sheet").classList.remove("tall");
      fit([pick.latlng, ...(chosen.shape.type === "polygon" ? chosen.shape.lines.flat()
        : [closestPoint(chosen, pick.latlng)])], 16);
    }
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
$("#ai-button").addEventListener("click", openAi);
$("#ai-close").addEventListener("click", closeAi);
["input", "change"].forEach((type) => $("#ai-body").addEventListener(type, (event) => {
  if (event.target.dataset.drone) droneInput(event.target, event.type);
}));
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
  if (!flight) {
    toast("Najprv vyznač dolet dronu. Voda sa ukazuje len v jeho dosahu.");
    return;
  }
  showRiver = !showRiver;
  drawRiver();
  if (!showRiver) {
    toast("Voda v mape vypnutá.");
    return;
  }
  toast("Hľadám vodu v dosahu drona…");
  refreshHere(true);
  refreshWater(true);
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
const needsSensorAsk = window.DeviceOrientationEvent && typeof window.DeviceOrientationEvent.requestPermission === "function";
if (needsSensorAsk) {
  // iPhone: povolenie senzora smeru sa da vyziadat len po tuknuti, preto uvodna obrazovka pocka na tlacidlo
  splash.classList.add("ask");
  splash.style.setProperty("animation", "none", "important");
  splash.style.setProperty("visibility", "visible", "important");
  splash.insertAdjacentHTML("beforeend", '<div class="splash-ask"><b>Aktivujem kompas v mobile</b>'
    + '<small>iPhone sa teraz spýta na pohyb a orientáciu. Ťukni na Povoliť, aby fungoval kompas a smer vetra.</small>'
    + '<button class="button full" id="splash-go">Pokračovať</button></div>');
  $("#splash-go").addEventListener("click", () => {
    let finished = false;
    const done = () => { if (!finished) { finished = true; splash.remove(); } };
    setTimeout(done, 6000);                       // poistka, keby iPhone neodpovedal
    try { window.DeviceOrientationEvent.requestPermission().then(done, done); } catch (error) { done(); }
  });
} else {
  splash.addEventListener("click", () => splash.remove());
  splash.addEventListener("animationend", () => splash.remove());
}

/* ================= aktualizacia appky ================= */
/* Je verzia a vyssia ako b? "2.10" je vyssia ako "2.9". */
function newerVersion(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

function showUpdate(title, text, notes, buttons) {
  $("#update-title").textContent = title;
  $("#update-text").textContent = text;
  $("#update-notes").innerHTML = (notes || []).map((note) => `<li>${esc(note)}</li>`).join("");
  const box = $("#update-buttons");
  box.innerHTML = "";
  buttons.forEach(([label, primary, run]) => {
    const button = document.createElement("button");
    button.className = `button full${primary ? " primary" : ""}`;
    button.textContent = label;
    button.addEventListener("click", () => run(button));
    box.appendChild(button);
  });
  $("#update").hidden = false;
}

const hideUpdate = () => { $("#update").hidden = true; };

const workerInfo = (worker) => new Promise((resolve) => {
  const channel = new MessageChannel();
  const timer = setTimeout(() => resolve(null), 3000);
  channel.port1.onmessage = (event) => {
    clearTimeout(timer);
    resolve(event.data);
  };
  worker.postMessage("info", [channel.port2]);
});

let offered = "";                 // verzia, na ktoru uz okno pri tomto spusteni upozornilo

/* Nova verzia je stiahnuta a caka: upozorni v okne. */
async function offerUpdate(worker) {
  const info = await workerInfo(worker);
  if (!info || !newerVersion(info.version, APP_VERSION) || offered === info.version) return;
  offered = info.version;
  showUpdate(`Nová verzia ${info.version}`,
    `Máš verziu ${APP_VERSION}. Nová je už stiahnutá v telefóne. Tvoje balíky a nastavenia ostanú.`,
    info.notes, [
      ["Spustiť novú verziu", true, (button) => {
        button.disabled = true;
        button.textContent = "Spúšťam…";
        remember("version", info.version);            // po nacitani uz netreba druhe okno
        worker.postMessage("apply");
        setTimeout(() => location.reload(), 4000);    // poistka, ak by iPhone neohlasil prepnutie
      }],
      ["Neskôr", false, hideUpdate],
    ]);
}

/* Verzia sa mohla prepnut sama (po uplnom zavreti appky): povie to jednym oknom. */
async function announceUpdated(wasInstalled) {
  const seen = recall("version");
  remember("version", APP_VERSION);
  const updated = seen ? newerVersion(APP_VERSION, seen) : wasInstalled;
  if (!updated) return;
  const worker = navigator.serviceWorker.controller;
  const info = worker ? await workerInfo(worker) : null;
  if (offered) return;                                // dolezitejsie je okno o este novsej verzii
  showUpdate("Appka je aktualizovaná", `Teraz máš verziu ${APP_VERSION}.`,
    info && info.version === APP_VERSION ? info.notes : [], [["Rozumiem", true, hideUpdate]]);
}

async function watchUpdates() {
  const sw = navigator.serviceWorker;
  const wasInstalled = Boolean(sw.controller);        // false iba pri prvej instalacii
  if (wasInstalled) sw.addEventListener("controllerchange", () => location.reload(), { once: true });
  announceUpdated(wasInstalled);
  const registration = await sw.register("sw.js", { updateViaCache: "none" }).catch(async (error) => {
    const old = await sw.getRegistration();           // bez signalu staci ta, co uz v telefone je
    if (old) return old;
    throw error;
  });
  const follow = (worker) => {
    if (!worker || !sw.controller) return;
    const ready = () => { if (worker.state === "installed") offerUpdate(worker); };
    worker.addEventListener("statechange", ready);
    ready();
  };
  registration.addEventListener("updatefound", () => follow(registration.installing));
  follow(registration.waiting);                       // stiahnuta uz skor
  follow(registration.installing);
  const check = () => registration.update().catch(() => {});      // bez signalu sa nic nestane
  check();                                                       // pri kazdom spusteni
  document.addEventListener("visibilitychange", () => {          // a ked sa appka vytiahne z pozadia
    if (document.visibilityState !== "visible") return;
    offered = "";
    if (registration.waiting) follow(registration.waiting);
    check();
  });
}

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
  const saved = recall("flight");                // radius ostane aj po prepnuti do inej appky
  if (saved && saved.radius > 0 && DRONES[saved.model]) {
    if (saved.windOwn === undefined) {                    // radius z verzie 3.2 mal vietor zadany rucne
      delete saved.wind;
      saved.windOwn = null;
      saved.radius = droneRange(saved).radius;
      remember("flight", saved);
    }
    flight = saved;
    drawFlight();
  }
  startGps();

  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent);
  $("#install-hint").hidden = !iphone || navigator.standalone === true;
  if ("serviceWorker" in navigator) {
    try {
      await watchUpdates();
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
