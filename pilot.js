// Sprievodca "Prelet dronom": kroky 0-4, vyber AI, farebne miesta na mape. Logika je v preflight.js a airspace.js.
"use strict";

const AI_PROVIDERS = {
  claude: ["Claude", "https://claude.ai/new"],
  gemini: ["Gemini", "https://gemini.google.com/app"],
  copilot: ["Copilot", "https://copilot.com/"],
};
const CLASSES = [["", "– vyber –"], ["C0", "C0"], ["C1", "C1"], ["C2", "C2"], ["C3", "C3"], ["C4", "C4"],
  ["bez štítka", "Bez štítka"], ["neviem", "Neviem"]];
const ANSWERS = [["", "– vyber –"], ["ano", "Áno"], ["nie", "Nie"], ["neviem", "Neviem"]];
const ANSWER_TEXT = { ano: "áno", nie: "nie", neviem: "neviem", "": "nevyplnené" };
// otazky z kroku 0, bez ktorych sa neda pokracovat
const REQUIRED = [["cls", "štítok triedy"], ["reg", "registráciu"], ["a1", "skúšku A1/A3"], ["a2", "osvedčenie A2"],
  ["insurance", "poistenie"], ["rid", "Remote ID"]];

// udaje pilota ostavaju v telefone; drones = trieda a hmotnost zvlast pre kazdy dron
const pilot = { drones: {}, name: "", reg: "", regNo: "", a1: "", a2: "", insurance: "", insuranceUntil: "",
  rid: "", height: "50", ...recall("pilot") };
const riskGroup = L.layerGroup().addTo(map);
// posledna kontrola miesta: {key, lat, lon, radius, centre, sky, source, risks, mapOk, country, border, errors,
// busy, tries, timer}; pocasie (sky) a okolie z mapy (source) prichadzaju nezavisle od seba
let check = null;
let marks = recall("marks");      // co je na mape: {key, lat, lon, label, town, object, at, app, ai, verdict, answer, pending}
// znacky zo starsej verzie sa neberu, mali ine farby
if (!marks || !marks.key || marks.v !== 3 || Date.now() - marks.at > 24 * 3600000) marks = null;

const savePilot = () => remember("pilot", pilot);
const saveMarks = () => remember("marks", marks);
const placeKey = (place) => `${place.lat.toFixed(5)},${place.lon.toFixed(5)}`;
const currentPlace = () => ai.places[ai.selected];

/* ---------- dron a doklady ---------- */
const droneEntry = () => pilot.drones[droneForm.model] || {};

function listedWeight() {
  const drone = DRONES[droneForm.model];
  const battery = droneBattery(droneForm.model, droneForm.battery);
  const text = (battery && battery.weight) || (battery && !battery.heavy && drone.weight) || "";
  const found = /^(?:asi )?(\d+) g/.exec(text);
  return found ? found[1] : "";
}

function droneData() {
  const entry = droneEntry();
  return { cls: entry.cls || "", weight: entry.weight || listedWeight(), reg: pilot.reg, a1: pilot.a1, a2: pilot.a2,
    insurance: pilot.insurance, insuranceUntil: pilot.insuranceUntil, rid: pilot.rid };
}

function droneName() {
  if (droneForm.model === "other") return pilot.name.trim() || "Iný dron";
  const battery = droneBattery(droneForm.model, droneForm.battery);
  return DRONES[droneForm.model].name + (battery && battery.id === "plus" ? " s batériou Plus" : "");
}

function missingData() {
  const data = droneData();
  const list = REQUIRED.filter(([key]) => !data[key]).map(([, label]) => label);
  if (droneForm.model === "other" && !pilot.name.trim()) list.unshift("názov drona");
  return list;
}

const pilotReady = () => Boolean(droneEntry().saved) && !missingData().length;

/* ---------- cas, kontrola miesta ---------- */
const plannedDate = () => {
  const date = ai && ai.planned ? new Date(ai.planned) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
};
const day = () => Preflight.stamp(plannedDate()).slice(0, 10);

function checkRadius() {
  const { values } = droneValues();
  const range = values ? droneRange(values).radius : 0;
  return Math.round(Math.min(10000, Math.max(3000, range)));
}

const checkFor = (place) => (check && check.key === placeKey(place) ? check : null);

/* ---------- farby ---------- */
const flyOptions = () => ({ sub: Preflight.subcategory(droneData()), height: Airspace.height(pilot.height),
  from: plannedDate().getTime() });
/* Miesta z mapy s urovnou pre aktualny dron; nezaujimave vypadnu. */
const rated = (items, sub) => (items || []).map((item) => ({ ...item, level: Airspace.rate(item, sub) }))
  .filter((item) => item.level);

/* Verdikt appky pre miesto. result = {risks, mapOk, country, border, radius} */
function judge(place, result) {
  const options = flyOptions();
  const items = rated(result.risks, options.sub);
  const at = (height) => Airspace.verdict({ ...options, height, items, mapOk: result.mapOk, country: result.country,
    border: result.border, hits: Airspace.at(place.lat, place.lon, { ...options, height }) });
  const judged = at(options.height);
  const lower = judged.color === "red"
    ? [Airspace.OPEN_MAX, 30].find((h) => h < options.height && at(h).color === "green") : 0;
  const near = Airspace.around(place.lat, place.lon, result.radius, options).filter((n) => n.color === "red");
  return { ...judged, items, near, options,
    hint: lower ? `Do ${lower} m nad zemou by toto miesto vyšlo zelené.` : "" };
}

/* ---------- pocasie a Kp: nacita sa hned a na nic ine neceka ---------- */
const SKY_FRESH = 15 * 60000;
const SKY_NEAR = 500;             // m: predpoved je pre tak blizke miesta rovnaka
let skyCache = null;              // {lat, lon, at, promise, value: {data | error, kp}}

const sameSky = (place) => skyCache && Lookup.distance(skyCache.lat, skyCache.lon, place.lat, place.lon) <= SKY_NEAR;

function loadSky(place, force) {
  const old = skyCache;
  if (!force && sameSky(place) && (!old.value || (!old.value.error && Date.now() - old.at < SKY_FRESH))) {
    return old.promise;
  }
  const entry = { lat: place.lat, lon: place.lon, at: Date.now(), value: null };
  const weather = Preflight.weather(place.lat, place.lon, force)
    .then((data) => ({ data }), (error) => ({ error: error.message }));
  const index = Preflight.kpList().catch(() => null);
  // Kp je iba doplnok: ak neprichadza, pocasie sa ukaze bez neho a Kp sa doplni neskor
  entry.promise = Promise.all([weather, Promise.race([index, new Promise((r) => setTimeout(r, 1500, null))])])
    .then(([sky, kp]) => {
      Object.assign(entry, { at: Date.now(), value: { ...sky, kp } });
      if (!kp) {
        index.then((late) => {
          if (!late) return;
          entry.value.kp = late;
          refreshViews();
        });
      }
      return entry.value;
    });
  skyCache = entry;
  return entry.promise;
}

const skyFor = (place) => (sameSky(place) && Date.now() - skyCache.at < 30 * 60000 ? skyCache.value : null);

/* Ulozene znacky pre miesto; GPS sa pri tom istom stati o par metrov hybe. */
const savedFor = (place) => (marks && Lookup.distance(marks.lat, marks.lon, place.lat, place.lon) < 100
  ? marks : null);

function marksFor(place) {
  if (!savedFor(place)) {
    const result = checkFor(place);
    marks = { v: 3, key: placeKey(place), lat: place.lat, lon: place.lon, label: place.label, town: place.town || "",
      object: place.object || "", at: Date.now(), app: (result && result.risks) || [], ai: [], verdict: "",
      answer: "", planned: "", pending: false };
  }
  return marks;
}

/* ---------- kontrola miesta: bezi na pozadi a vysledky doplna, ked pridu ---------- */
const MAP_REFRESH = 86400000;               // po dni sa ulozene okolie ticho obnovi
const RETRY = [20, 45, 90, 180, 300, 300];  // s: dalsie pokusy, ked server mapy neodpovie

/* Prekresli, co je prave otvorene. */
function refreshViews() {
  updateCheck();
  const state = $("#quick-state");
  if (state && ai) state.textContent = quickState(currentPlace());
}

/* Prepocita miesta z mapy pre aktualny bod kontroly. */
function readCheck(run) {
  const found = Preflight.read(run.source, run.lat, run.lon, run.radius);
  Object.assign(run, { risks: found.items, country: found.country, border: found.border,
    mapOk: Boolean(run.source) });
}

function checkSky(run, force) {
  clearTimeout(run.skyTimer);
  loadSky(run, force).then((sky) => {
    if (check !== run) return;
    run.sky = sky;
    if (sky.error && run.skyTries < RETRY.length) {
      run.skyTimer = setTimeout(() => { if (check === run) checkSky(run, true); }, RETRY[run.skyTries++] * 1000);
    }
    refreshViews();
  });
}

/* Nove okolie: prepocita, ulozi znacky a ak uzivatel robi nieco ine, da mu vediet. */
function mapArrived(run, source) {
  run.source = source;
  run.centre = { lat: source.lat, lon: source.lon };
  run.errors = [];
  const first = !run.mapOk;
  readCheck(run);
  // na mapu sa kresli iba z otvoreneho sprievodcu alebo k uz ulozenym znackam
  const watching = Boolean(ai && ai.view === "drone");
  if (savedFor(run) || (watching && checkFor(currentPlace()) === run)) {
    Object.assign(marksFor(watching ? currentPlace() : run), { app: run.risks, at: Date.now() });
    saveMarks();
    drawRisks();
  }
  refreshViews();
  if (first && !watching && Date.now() - run.started > 4000) toast(`Okolie doplnené. ${judge(run, run).title}`);
}

async function loadMap(run) {
  if (run.busy) return;
  clearTimeout(run.timer);
  run.timer = null;
  run.busy = true;
  refreshViews();
  try {
    const source = await Preflight.fetchSurroundings(run.centre.lat, run.centre.lon, run.radius, run.abort.signal);
    if (check !== run) return;
    run.busy = false;
    run.tries = 0;
    mapArrived(run, source);
  } catch (error) {
    if (check !== run) return;
    run.busy = false;
    run.failedAt = Date.now();
    run.errors = [run.mapOk ? `Čerstvé okolie sa nepodarilo stiahnuť (${error.message}), platí uložené.`
      : `Okolie z mapy (zástavbu, chránené územia, štát) ešte nemám: ${error.message}.`];
    if (!run.mapOk && run.tries < RETRY.length) {
      run.timer = setTimeout(() => retryMap(run), RETRY[run.tries++] * 1000);
    }
    refreshViews();
  }
}

/* Dalsi pokus; kym appka nie je na obrazovke, pocka. */
function retryMap(run) {
  run.timer = null;
  if (check !== run || run.mapOk) return;
  if (document.hidden) run.due = true;
  else loadMap(run);
}

/* Navrat do appky alebo signalu: chybajuce udaje sa skusia hned. */
function wakeCheck(online) {
  const run = check;
  if (!run || document.hidden || (!online && !run.due)) return;
  run.due = false;
  if (online) Object.assign(run, { tries: 0, skyTries: 0 });
  if (!run.mapOk) loadMap(run);
  if (run.sky && run.sky.error) checkSky(run, true);
}
window.addEventListener("online", () => wakeCheck(true));
document.addEventListener("visibilitychange", () => wakeCheck(false));

function stopCheck(run) {
  clearTimeout(run.timer);
  clearTimeout(run.skyTimer);
  run.abort.abort();
}

async function runCheck(force) {
  if (!ai) return;
  const place = currentPlace();
  const radius = checkRadius();
  const old = check;
  // maly posun (GPS) nezacina odznova: bezi dalej ta ista kontrola
  if (!force && old && old.radius >= radius - 500
    && Lookup.distance(old.centre.lat, old.centre.lon, place.lat, place.lon) <= Preflight.REUSE) {
    if (old.key !== placeKey(place)) {
      Object.assign(old, { key: placeKey(place), lat: place.lat, lon: place.lon });
      readCheck(old);
    }
    checkSky(old);
    // chybajuce alebo stare okolie sa skusi znova, ale nie hned po neuspechu
    const wanted = !old.mapOk || Date.now() - old.source.time > MAP_REFRESH;
    if (old.ready && wanted && Date.now() - old.failedAt > 10000) {
      old.tries = 0;
      loadMap(old);
    }
    refreshViews();
    return;
  }
  if (old) stopCheck(old);
  const run = { key: placeKey(place), lat: place.lat, lon: place.lon, centre: { lat: place.lat, lon: place.lon },
    radius, started: Date.now(), sky: null, source: null, risks: [], mapOk: false, country: "", border: false,
    errors: [], busy: false, ready: false, failedAt: 0, tries: 0, skyTries: 0, timer: null, skyTimer: null,
    abort: new AbortController() };
  check = run;
  readCheck(run);
  refreshViews();
  checkSky(run, force);
  Airspace.load().then(() => {                    // uradne zony: cervene sa ukazu hned, ako su nacitane
    if (check !== run) return;
    readCheck(run);
    refreshViews();
  });
  const saved = await Preflight.savedSurroundings(run.lat, run.lon, radius);
  if (check !== run) return;
  run.ready = true;
  if (saved) {
    run.radius = Math.max(radius, saved.radius);
    mapArrived(run, saved);
  }
  if (force || !saved || Date.now() - saved.time > MAP_REFRESH) loadMap(run);
}

function assessment(result) {
  if (!result || !result.sky) return null;
  if (!result.sky.data) return { error: result.sky.error };
  const drone = DRONES[droneForm.model] || {};
  return Preflight.assess(result.sky.data, plannedDate(), drone.maxWind || 0, result.sky.kp);
}

/* ---------- mapa ---------- */
const COLORS = { stop: "#ff1744", warn: "#ff9500", info: "#4cc3ff" };
const markItems = () => (marks ? [...rated(marks.app, flyOptions().sub), ...marks.ai] : []);

function drawRisks() {
  riskGroup.clearLayers();
  const items = markItems();
  items.forEach((risk) => {
    const stop = risk.level === "stop";
    const color = COLORS[risk.level] || COLORS.warn;
    const style = { color, weight: stop ? 3 : 2, dashArray: stop ? null : "6 7", fillColor: color,
      fillOpacity: stop ? .12 : .06, interactive: false };
    if (risk.circle) {
      L.circle([risk.lat, risk.lon], { ...style, radius: risk.circle,
        fillOpacity: risk.circle > 1000 ? .06 : style.fillOpacity }).addTo(riskGroup);
    }
    (risk.lines || []).forEach((line) => {
      if (line.length < 2) return;
      const closed = String(line[0]) === String(line[line.length - 1]);
      (closed ? L.polygon(line, style) : L.polyline(line, { ...style, fill: false })).addTo(riskGroup);
    });
    const source = risk.type === "ai" ? "Podľa AI, neoverené" : "Podľa appky, over";
    L.circleMarker([risk.lat, risk.lon], { radius: stop ? 9 : 7, color: "#fff", weight: 2, fillColor: color,
      fillOpacity: 1, bubblingMouseEvents: false })
      .bindPopup(`<b>${esc(risk.title)}</b><br>${esc(risk.text)}<br><small>${source}</small>`, { maxWidth: 260 })
      .addTo(riskGroup);
  });
  if (items.length) {
    marker([marks.lat, marks.lon], '<div class="map-label start-label">štart</div>', [0, 0], [0, 0]).addTo(riskGroup);
  }
  drawRiskChip();
}

function drawRiskChip() {
  const chip = $("#risk-chip");
  const found = [...markItems(), ...(marks ? Airspace.at(marks.lat, marks.lon, flyOptions())
    .map((hit) => ({ level: hit.color === "red" ? "stop" : "warn" })) : [])];
  const stops = found.filter((r) => r.level === "stop").length;
  const warns = found.filter((r) => r.level === "warn").length;
  chip.hidden = !marks || (!found.length && !marks.pending);
  if (chip.hidden) return;
  chip.dataset.act = "risk-show";                 // tuknutie na pole vrati dolet a vietor
  chip.classList.toggle("careful", !stops);
  chip.innerHTML = `${icon("warning")}<div><b>${marks.pending ? "Čakám na odpoveď AI" : "Okolie štartu"}</b>`
    + `<small>červené: ${stops} · oranžové: ${warns}</small></div>`
    + `<button class="button" data-act="ai-resume">${marks.pending ? "Vložiť" : "Otvoriť"}</button>`
    + '<button class="icon-button" data-act="risk-clear" aria-label="Zmazať značky">'
    + `${icon("close")}</button>`;
}

function showRisks(risk) {
  if (!marks) return;
  const start = [marks.lat, marks.lon];
  closeSheet();
  follow = false;
  updateLocateButton();
  if (risk) map.fitBounds([start, [risk.lat, risk.lon]], { paddingTopLeft: [40, 110],
    paddingBottomRight: [70, 160], maxZoom: 16 });
  else map.fitBounds(L.latLng(start[0], start[1]).toBounds(5000),
    { paddingTopLeft: [20, 110], paddingBottomRight: [20, 150] });
}

function resumePilot() {
  if (!marks) return;
  const place = { label: marks.label || "Miesto štartu", lat: marks.lat, lon: marks.lon, town: marks.town,
    object: marks.object, names: [] };
  const answering = marks.pending;
  closeSheet();
  ai = { places: [place], selected: 0, view: "drone", planned: marks.planned || undefined };
  $("#ai").hidden = false;
  renderAi();
  $("#ai-body").scrollTop = 0;
  if (answering) showStep(4);
}

function showStep(number) {
  const step = $(`#step-${number}`);
  if (step) step.scrollIntoView({ block: "start" });
}

/* ---------- obrazovka ---------- */
const step = (number, title, done, body) => `<section class="step${done ? " done" : ""}" id="step-${number}">`
  + `<header><i>${done ? "✓" : number}</i><b>Krok ${number}: ${title}</b></header>${body}</section>`;
const options = (list, chosen) => list.map(([value, text]) => droneOption(value, chosen, text)).join("");
const select = (field, label, list, chosen) => `<label>${label}<select data-pilot="${field}">`
  + `${options(list, chosen)}</select></label>`;
const input = (field, label, value, attributes, wide) => `<label${wide ? ' class="wide"' : ""}>${label}`
  + `<input data-pilot="${field}" value="${esc(value)}" autocomplete="off" ${attributes}></label>`;
const notes = (list) => list.map((n) => `<div class="risk ${n.level}">${esc(n.text)}</div>`).join("");

function stepDrone() {
  const data = droneData();
  const entry = droneEntry();
  if (pilotReady() && !ai.editing) {
    const rows = [["Dron", droneName()], ["Trieda", data.cls], ["Hmotnosť", data.weight ? `${data.weight} g` : "nevyplnená"],
      ["Registrácia", ANSWER_TEXT[data.reg] + (pilot.regNo ? ` (${pilot.regNo})` : "")],
      ["Skúška A1/A3", ANSWER_TEXT[data.a1]], ["Osvedčenie A2", ANSWER_TEXT[data.a2]],
      ["Poistenie", ANSWER_TEXT[data.insurance] + (data.insuranceUntil ? `, do ${data.insuranceUntil}` : "")],
      ["Remote ID", ANSWER_TEXT[data.rid]], ["Podkategória", Preflight.subcategory(data) || "neurčená"]];
    return '<div class="drone-specs">' + rows.map(([a, b]) => `<span>${a}</span><b>${esc(b)}</b>`).join("") + "</div>"
      + notes(Preflight.documents(data, day()))
      + '<button class="button full" data-act="pilot-edit">Zmeniť alebo doplniť údaje</button>';
  }
  ai.editing = true;                             // formular sa nezavrie sam, az po Ulozit
  const groups = [...new Set(Object.values(DRONES).map((d) => d.group))];
  const models = groups.map((group) => `<optgroup label="${esc(group)}">` + Object.entries(DRONES)
    .filter(([, d]) => d.group === group)
    .map(([key, d]) => droneOption(key, droneForm.model, d.name)).join("") + "</optgroup>").join("");
  let fields = droneSelect("model", "Pre aký dron sa pýtaš?", models);
  const batteries = (DRONES[droneForm.model] || {}).batteries || [];
  if (batteries.length > 1) {
    fields += droneSelect("battery", "Batéria", batteries.map((b) =>
      droneOption(b.id, droneForm.battery, `${b.name}, do ${b.minutes} min`)).join(""));
  }
  if (droneForm.model === "other") fields += input("name", "Názov drona", pilot.name, 'type="text"', true);
  fields += select("cls", "Štítok triedy", CLASSES, data.cls)
    + input("weight", "Hmotnosť (g)", entry.weight || listedWeight(), 'type="text" inputmode="numeric"')
    + select("reg", "Si registrovaný prevádzkovateľ?", ANSWERS, data.reg)
    + input("regNo", "Registračné číslo (nepovinné)", pilot.regNo, 'type="text"')
    + select("a1", "Skúška A1/A3", ANSWERS, data.a1)
    + select("a2", "Osvedčenie A2", ANSWERS, data.a2)
    + select("insurance", "Poistenie", ANSWERS, data.insurance)
    + input("insuranceUntil", "Poistenie platí do", pilot.insuranceUntil, 'type="date"')
    + select("rid", "Remote ID zapnuté", ANSWERS, data.rid);
  return '<div class="note">Vyplň raz, appka si to zapamätá. Štítok C0 až C4 hľadaj na drone alebo na krabici. '
    + "Ak nevieš, vyber Neviem.</div>"
    + `<div class="drone-fields">${fields}</div>`
    + '<div class="note">Registračné číslo ostáva iba v telefóne, AI ho nedostane. Tajné znaky za pomlčkou nezadávaj.</div>'
    + '<button class="button primary full" data-act="pilot-save">Uložiť údaje</button>';
}

function stepPlace(place) {
  const time = ai.planned || Preflight.stamp(new Date());
  return coordsRow(place.lat, place.lon)
    + '<div class="note">Iné miesto štartu: zavri okno, ťukni na mapu a stlač AI.</div>'
    + '<div class="drone-fields">'
    + `<label class="wide">Dátum a čas štartu<input data-plan="time" type="datetime-local" value="${esc(time)}"></label>`
    + '<label class="wide">Najväčšia výška nad zemou (m)<input data-plan="height" type="text" inputmode="numeric" '
    + `autocomplete="off" value="${esc(pilot.height)}"></label></div>`;
}

const VERDICT_CLASS = { red: "", orange: " warn", green: " ok" };
const verdictBox = (color, title, text) => `<div class="verdict${VERDICT_CLASS[color]}"><b>${esc(title)}</b>`
  + `<span>${esc(text)}</span></div>`;
const kilometres = (metres) => esc(Lookup.formatDistance(metres));

/* Riadok zoznamu: miesto z mapy sa da tuknutim ukazat. */
function reasonHtml(level, reason, items) {
  const item = reason.item;
  const index = item ? items.indexOf(item) : -1;
  const where = item ? `${item.inside ? "štart je v pásme alebo vnútri" : `${kilometres(item.metres)} od štartu`}. ` : "";
  const body = `<b>${esc(reason.title)}</b><small>${where}${esc(reason.text || "")}</small>`;
  return index < 0 ? `<div class="risk ${level}">${body}</div>`
    : `<button class="risk ${level}" data-act="risk-go" data-index="${index}">${body}</button>`;
}

/* Kedy bolo okolie z mapy stiahnute a co sa s nim prave deje. */
function mapState(result) {
  if (result.mapOk) {
    const when = new Date(result.source.time).toLocaleString("sk-SK", { day: "numeric", month: "numeric",
      hour: "2-digit", minute: "2-digit" });
    return `Okolie z mapy stiahnuté ${when}.${result.busy ? " Na pozadí sťahujem čerstvé." : ""}`;
  }
  if (result.busy) return "Okolie z mapy zisťujem na pozadí. Appku môžeš ďalej používať, doplním ho sám.";
  if (result.timer || result.due) return "Server mapy zatiaľ neodpovedá. O chvíľu to skúsim znova sám.";
  if (result.errors.length) return "Okolie sa nepodarilo zistiť. Skús Skontrolovať znova.";
  return "Pripravujem kontrolu okolia.";
}

function checkHtml() {
  const place = currentPlace();
  const result = checkFor(place);
  if (!result) return '<button class="button primary full" data-act="check-run">Skontrolovať počasie a okolie</button>';
  const sky = assessment(result);
  const judged = judge(place, result);
  const waiting = !result.mapOk;
  const meaning = {
    red: judged.red.some((r) => r.ban) ? "Takto tu neštartuj. Dôvody sú nižšie."
      : "Bez povolenia neštartuj. Dôvody sú nižšie.",
    orange: waiting ? "Okolie ešte nie je overené, preto zatiaľ neštartuj podľa tejto farby."
      : "Appka si nie je istá. Over dôvody nižšie alebo sa opýtaj AI.",
    green: `Do ${judged.options.height} m nad zemou. Drona musíš stále vidieť a neleť nad ľuďmi. `
      + "NOTAM appka nepozná.",
  }[judged.color];
  const title = waiting && judged.color === "orange" ? "ORANŽOVÁ: OKOLIE EŠTE NIE JE OVERENÉ" : judged.title;
  let html = verdictBox(judged.color, title, `${meaning} ${judged.hint}`.trim())
    + `<div class="note" id="map-state">${esc(mapState(result))}</div>`;
  if (judged.color === "green" && !judged.options.sub) {
    html += '<div class="note">Triedu drona nepoznám, preto som použil najprísnejší odstup 150 m od zástavby.</div>';
  }
  const papers = Preflight.documents(droneData(), day()).filter((d) => d.level === "stop");
  if (papers.length) {
    html += verdictBox("red", "Doklady: takto neštartuj", papers.map((d) => d.text).join(" "));
  }
  // pocasie je hned pod verdiktom, aby ho nebolo treba hladat
  if (!result.sky) {
    html += '<h3>Počasie na 3 hodiny</h3><div class="skeleton"></div><div class="note">Načítavam počasie…</div>';
  } else if (sky && sky.table) {
    html += "<h3>Počasie na 3 hodiny</h3>"
      + (sky.issues.some((i) => i.level === "stop")
        ? verdictBox("red", "Počasie: neodporúčam štartovať", "Dôvody sú pod tabuľkou.") : "")
      + weatherHtml(sky) + notes(sky.issues)
      + '<div class="note">Dolet na mape si vietor z predpovede doplní sám: pre miesto štartu a tvoju výšku.</div>';
  } else {
    html += verdictBox("orange", "Počasie som nezistil", (sky && sky.error) || "Skontroluj signál.");
  }
  html += judged.red.map((r) => reasonHtml("stop", r, judged.items)).join("")
    + judged.orange.filter((r) => !(waiting && r.title === "Okolie na mape nie je skontrolované"))
      .map((r) => reasonHtml("warn", r, judged.items)).join("");
  const other = judged.items.filter((i) => i.level === "info");
  if (other.length) {
    html += "<h3>Ďalšie prekážky v okolí</h3>"
      + other.map((i) => reasonHtml("info", { ...i, item: i }, judged.items)).join("");
  }
  if (judged.near.length) {
    html += "<h3>Červené úradné zóny v dosahu letu</h3>" + judged.near.slice(0, 6).map((n) =>
      `<div class="risk stop"><b>${esc(n.zone.id)} ${n.zone.name === n.zone.id ? "" : esc(n.zone.name)}</b>`
      + `<small>${kilometres(n.metres)} od štartu, ${esc(n.zone.height)}. ${n.zone.ban ? "Zákaz." : "Len s povolením."}`
      + "</small></div>").join("");
  }
  html += '<button class="button primary full" data-act="check-map">Ukázať okolie na mape</button>';
  html += result.errors.map((e) => `<div class="note warning">${esc(e)}</div>`).join("");
  return html + '<button class="button full" data-act="check-run">Skontrolovať znova</button>'
    + `<div class="note">${esc(Airspace.status().text)} Z mapy sa hľadá: zástavba a budovy do 150 m, letiská do 5,5 km, `
    + `vojenské a chránené územia do ${kilometres(result.radius)}, väznice, vedenia a stožiare. Appka nepozná NOTAM, `
    + "nové dočasné zóny ani stupeň ochrany prírody. Zdroje: Dopravný úrad SR, OpenStreetMap, "
    + '<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>, Kp index NOAA.</div>';
}

function weatherHtml(sky) {
  const cells = (list, tag) => list.map((v) => `<${tag}>${esc(String(v))}</${tag}>`).join("");
  return `<div class="wx"><table><tr><th></th>${cells(sky.table.heads, "th")}</tr>`
    + sky.table.rows.map(([label, ...values]) => `<tr><th>${esc(label)}</th>${cells(values, "td")}</tr>`).join("")
    + "</table></div>"
    + `<div class="drone-specs"><span>Slnko</span><b>${esc(sky.sun || "nezistené")}</b>`
    + `<span>Kp index</span><b>${esc(sky.kp)}</b></div>`
    + '<div class="note">Viditeľné a zamknuté satelity appka nezistí. Pozri ich v appke drona.</div>';
}

function updateCheck() {
  if (!ai || ai.view !== "drone") return;
  const box = $("#check-box");
  if (!box) return;
  box.innerHTML = checkHtml();
  const result = checkFor(currentPlace());
  const done = Boolean(result && result.mapOk && result.sky && result.sky.data);
  $("#step-2").classList.toggle("done", done);
  $("#step-2 header i").textContent = done ? "✓" : "2";
}

/* Velka ikona predvolenej AI, ostatne su schovane pod "Ina AI". */
function providersHtml(topic) {
  const send = (key, className, content) => `<a class="${className}" href="${AI_PROVIDERS[key][1]}" `
    + `target="_blank" rel="noopener" data-act="ai-send" data-ai="${key}" data-topic="${topic}">${content}</a>`;
  const other = (key, text) => `<button class="button" data-act="ai-send" data-ai="${key}" `
    + `data-topic="${topic}">${text}</button>`;
  return '<div class="ai-pick">'
    + send("claude", "ai-icon", "<i>AI</i><b>Claude</b>")
    + '<details class="ai-other"><summary class="button">Iná AI</summary>'
    + `<div class="ai-topics">${send("gemini", "button", "Gemini")}${send("copilot", "button", "Copilot")}`
    + `${other("share", "Zdieľať do appky")}${other("copy", "Iba kopírovať")}</div>`
    + `<button class="button full" data-act="ai-text" data-topic="${topic}">Zobraziť text otázky</button>`
    + "<textarea readonly hidden></textarea></details></div>";
}

function quickState(place) {
  const sky = skyFor(place);
  if (!sky) return "Načítavam počasie…";
  if (sky.error) return "Počasie som nezistil. Skontroluj signál, skúsim to znova.";
  const result = checkFor(place);
  return result && result.mapOk ? "Počasie a kontrola okolia sú pripravené. Môžeš ťuknúť na Claude."
    : "Počasie je pripravené, môžeš ťuknúť na Claude. Okolie dopĺňam na pozadí; kým nepríde, AI napíše, "
      + "že ho nemá overené.";
}

/* Prva obrazovka AI: tlacidlo so sprievodcom a hned pod nim ikona AI. */
function quickHtml(place) {
  loadSky(place).then(() => {
    const box = $("#quick-state");
    if (box && ai) box.textContent = quickState(currentPlace());
  });
  const saved = savedFor(place);
  setTimeout(() => runCheck(false), 0);          // okolie sa pripravi dopredu pre otazku
  return `<button class="button primary full" data-act="ai-drone">${icon("drone")}Opýtať sa na prelet</button>`
    + providersHtml("drone")
    + `<div class="note" id="quick-state">${quickState(place)}</div>`
    + `<button class="button full" id="quick-answer" data-act="ai-answer"${saved && (saved.pending || saved.answer)
      ? "" : " hidden"}>Mám odpoveď: vložiť do appky</button>`;
}

const HOWTO = '<ol class="howto"><li>Ťukni na ikonu <b>Claude</b> (alebo Iná AI). Otázka sa <b>sama skopíruje</b> a '
  + "otvorí sa stránka AI. Prvýkrát sa možno budeš musieť prihlásiť.</li><li>Ťukni do poľa na písanie, podrž prst a "
  + "vyber <b>Vložiť</b> (Paste).</li><li>Odošli. Vyhľadávanie na webe (Search) netreba.</li>"
  + "<li>Počkaj na celú odpoveď a skopíruj ju (ikona dvoch štvorčekov pod odpoveďou, Copy).</li>"
  + "<li>Zavri stránku AI (Hotovo, Done) a pokračuj krokom 4.</li></ol>";

function stepAsk() {
  const unsaved = pilotReady() ? "" : '<div class="note warning">Údaje v kroku 0 nie sú uložené. Do otázky pôjde '
    + "to, čo je teraz vybraté.</div>";
  return unsaved + HOWTO + providersHtml("drone")
    + '<div class="note">AI dostane údaje z appky a odpovie 5 riadkami bez hľadania na webe. Dočasné zákazy a '
    + "NOTAM neoverí. Doklady sa neposielajú.</div>";
}

function stepAnswer(place) {
  const saved = savedFor(place);
  const text = ai.draft !== undefined ? ai.draft : (saved && saved.answer) || "";
  let result = "";
  if (saved && saved.answer) {
    const checked = checkFor(place);
    const base = checked && checked.mapOk ? checked : { risks: saved.app, mapOk: false, radius: checkRadius() };
    const app = judge(place, base);
    const color = Airspace.worst(app.color, Airspace.answerColor(saved.verdict) || "orange");
    const title = color === app.color ? app.title
      : color === "red" ? "ČERVENÁ: PODĽA AI ZAKÁZANÉ" : "ORANŽOVÁ: NEISTÉ, NAJPRV OVER";
    result += verdictBox(color, title, `Appka: ${app.title}. AI: ${saved.verdict.replace(/^\s*VERDIKT\s*:\s*/i, "")
      || "verdikt chýba"}. AI môže farbu iba sprísniť. Nie je to povolenie úradu.`);
    if (saved.partial && checked && checked.mapOk) {
      result += '<div class="note warning">Keď si sa pýtal, okolie ešte nebolo overené. Teraz už je, AI sa môžeš '
        + "opýtať znova.</div>";
    }
    result += notes(saved.answer.split(/\r?\n/).map((line) => line.replace(/[*`#]/g, "").trim())
      .filter((line) => line && !/^VERDIKT/i.test(line)).slice(0, 8).map((line) => ({ level: "info", text: line })));
    if (saved.ai.length) {
      result += "<h3>Varovania od AI na mape</h3>" + saved.ai.map((r, i) =>
        `<button class="risk warn" data-act="risk-go" data-ai="1" data-index="${i}"><b>${esc(r.title)}</b>`
        + `<small>${esc(Lookup.formatDistance(r.metres))} od štartu. ${esc(r.text)}</small></button>`).join("")
        + '<button class="button primary full" data-act="check-map">Ukázať miesta na mape</button>';
    }
  }
  return '<div class="note">Skopírovanú odpoveď vlož sem. Appka ju ukáže v piatich riadkoch.</div>'
    + '<button class="button primary full" data-act="answer-paste">Vložiť odpoveď zo schránky</button>'
    + `<textarea id="ai-answer" data-answer placeholder="Alebo sem podrž prst a vlož odpoveď">${esc(text)}</textarea>`
    + '<button class="button full" data-act="answer-apply">Uložiť vložený text</button>' + result;
}

function pilotHtml(place) {
  const result = checkFor(place);
  const saved = savedFor(place);
  return '<div class="note">Choď krokmi 0 až 4. Appka a AI iba radia a nič nepovoľujú. <b>Rozhodnutie o štarte a '
    + "zodpovednosť sú vždy na tebe.</b></div>"
    + step(0, "Tvoj dron a doklady", pilotReady() && !ai.editing, stepDrone())
    + step(1, "Miesto, čas a výška", false, stepPlace(place))
    + step(2, "Počasie a okolie", Boolean(result && result.mapOk && result.sky && result.sky.data),
      `<div id="check-box">${checkHtml()}</div>`)
    + step(3, "Opýtaj sa AI", Boolean(saved && (saved.pending || saved.answer)), stepAsk())
    + step(4, "Vlož odpoveď AI", Boolean(saved && saved.answer), stepAnswer(place))
    + `<details id="calc" class="step"${ai.calc ? " open" : ""}><summary>Dolet batérie a kruh na mape (nepovinné)</summary>`
    + `${droneCalcHtml()}</details>`
    + "<h3>Oficiálne stránky</h3>"
    + DRONE_LINKS.map(([label, url]) => `<div class="actions">${link(url, "external", label)}</div>`).join("")
    + '<div class="actions"><button class="button" data-act="ai-back">Späť na témy</button></div>';
}

/* ---------- otazky ---------- */
function droneQuestion() {
  const place = currentPlace();
  const data = droneData();
  const result = checkFor(place);
  // otazka necaka na nic: ide v nej to, co appka prave ma
  const base = result || { risks: [], mapOk: false, radius: checkRadius() };
  const loaded = skyFor(place) || (result && result.sky);
  const sky = loaded ? assessment({ sky: loaded }) : null;
  const errors = result ? [...result.errors] : [];
  if (sky && sky.error) errors.push(`počasie: ${sky.error}`);
  const start = plannedDate();
  const until = new Date(start.getTime() + Preflight.HOURS * 3600000);
  const limit = (DRONES[droneForm.model] || {}).maxWind;
  return Preflight.prompt({
    now: new Date().toLocaleString("sk-SK"), planned: start.toLocaleString("sk-SK"),
    until: until.toLocaleString("sk-SK"), place, height: Airspace.height(pilot.height),
    drone: `Dron: ${droneName()}. Štítok triedy: ${data.cls || "neuvedený"}. Hmotnosť: `
      + `${data.weight ? `${data.weight} g` : "neuvedená"}. Podkategória: ${Preflight.subcategory(data) || "neurčená"}. `
      + `Odolnosť proti vetru: ${limit ? `${limit} km/h` : "neznáma"}.`,
    weather: sky, verdict: judge(place, base), pending: !base.mapOk, zonesText: zonesText(place), errors,
  });
}

/* Uradne zony pri starte a v dosahu, textom pre AI. */
function zonesText(place) {
  const options = flyOptions();
  const lines = [Airspace.status().text];
  if (!Airspace.zones().length) {
    Preflight.airports(place.lat, place.lon, checkRadius())
      .forEach((a) => lines.push(`- náhradný zoznam letísk: ${a.title}`));
    return lines.join("\n");
  }
  const name = (z) => `${z.zone.id}${z.zone.name === z.zone.id ? "" : ` ${z.zone.name}`} (${z.zone.height}, `
    + `${z.zone.ban ? "zákaz" : "len s povolením"})`;
  const hits = Airspace.at(place.lat, place.lon, options);
  hits.slice(0, 8).forEach((h) => lines.push(`- štart ${h.inside ? "je v zóne" : "je tesne pri zóne"}: ${name(h)}`));
  if (!hits.length) lines.push("- štart nie je v žiadnej úradnej zóne pre túto výšku a čas");
  Airspace.around(place.lat, place.lon, checkRadius(), options).slice(0, 5)
    .forEach((n) => lines.push(`- v dosahu letu, ${Lookup.formatDistance(n.metres)}: ${name(n)}`));
  return lines.join("\n");
}

function topicQuestion() {
  const place = currentPlace();
  let text = `Dnes je ${new Date().toLocaleDateString("sk-SK")}. Miesto: GPS ${place.lat.toFixed(6)}, `
    + `${place.lon.toFixed(6)}${place.town ? `, pri obci ${place.town}` : ""}`
    + `${place.object ? `, objekt: ${place.object}` : ""}.\n\n${AI_QUESTIONS.sights}`;
  if (place.names.length) {
    text += `\n\nMapa v okolí uvádza: ${place.names.join(", ")}. Doplň, čo o nich vieš, aj čo chýba.`;
  }
  return `${text}\n\nVyhľadaj aktuálne informácie na webe, odpovedaj po slovensky a stručne, pri informáciách `
    + "uveď zdroj s odkazom a dátumom a ak niečo nevieš overiť, jasne to napíš.";
}

const question = (topic) => (topic === "drone" ? droneQuestion() : topicQuestion());

/* Skopiruje hned pri tuknuti; iPhone to inak po otvoreni inej stranky nedovoli. */
function copyQuestion(text) {
  const done = () => toast("Otázka je skopírovaná. V AI ju vlož.");
  const fail = () => toast("Kopírovanie sa nepodarilo. Použi Zobraziť text otázky.");
  const old = () => {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;-webkit-user-select:text;user-select:text";
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (error) { /* skusi sa uz iba hlasenie */ }
    area.remove();
    (ok ? done : fail)();
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, old);
  else old();
}

function sendAi(button) {
  const { ai: provider, topic } = button.dataset;
  const text = question(topic);
  if (provider === "share" && navigator.share) {
    navigator.share({ text }).catch((error) => { if (error.name !== "AbortError") copyQuestion(text); });
  } else copyQuestion(text);
  if (topic !== "drone") return;
  const checked = checkFor(currentPlace());
  Object.assign(marksFor(currentPlace()), { pending: true, partial: !(checked && checked.mapOk),
    planned: ai.planned || "", at: Date.now() });
  saveMarks();
  drawRiskChip();
  const answer = $("#quick-answer");
  if (answer) answer.hidden = false;           // bez prekreslenia, inak by sa odkaz na AI neotvoril
}

function applyAnswer(text) {
  if (!ai) return;
  if (!text.trim()) {
    toast("Najprv vlož odpoveď AI.");
    return;
  }
  if (text.includes("Si rýchly poradca pilota drona") || text.includes("MÔJ LET")) {
    toast("Toto je otázka, nie odpoveď. V AI skopíruj odpoveď.");
    return;
  }
  const place = currentPlace();
  const found = Preflight.parse(text, place.lat, place.lon);
  Object.assign(marksFor(place), { answer: text.slice(0, 30000), ai: found.items, verdict: found.verdict,
    pending: false, at: Date.now() });
  ai.draft = undefined;
  saveMarks();
  drawRisks();
  droneRedraw();
  showStep(4);
  toast(found.items.length ? `Odpoveď je uložená, miesta na mape: ${found.items.length}` : "Odpoveď je uložená.");
}

/* ---------- ovladanie ---------- */
document.body.addEventListener("click", (event) => {
  const button = event.target.closest("[data-act]");
  if (!button) return;
  const action = button.dataset.act;
  if (action === "ai-resume") resumePilot();
  if (action === "risk-clear") {
    marks = null;
    saveMarks();
    drawRisks();
  }
  if (!ai) return;
  if (action === "ai-send") sendAi(button);
  if (action === "ai-answer") {
    ai.view = "drone";
    renderAi();
    showStep(4);
  }
  if (action === "ai-text") {
    const box = button.parentElement.querySelector("textarea");
    box.value = question(button.dataset.topic);
    box.hidden = false;
  }
  if (action === "pilot-edit") {
    ai.editing = true;
    droneRedraw();
    showStep(0);
  }
  if (action === "pilot-save") {
    const missing = missingData();
    if (missing.length) {
      toast(`Doplň: ${missing.join(", ")}.`);
      return;
    }
    pilot.drones[droneForm.model] = { ...droneEntry(), saved: true };
    savePilot();
    redrawColors();
    ai.editing = false;
    droneRedraw();
    showStep(1);
  }
  if (action === "check-run") runCheck(true);
  if (action === "check-map" || action === "risk-go") {
    const place = currentPlace();
    const saved = marksFor(place);                 // po zmazani znaciek sa obnovia
    saveMarks();
    drawRisks();
    const result = checkFor(place);
    const found = result && (result.mapOk || result.risks.length) ? result.risks : saved.app;
    const list = button.dataset.ai ? saved.ai : rated(found, flyOptions().sub);
    const risk = action === "risk-go" && list ? list[Number(button.dataset.index)] : null;
    showRisks(risk);
  }
  if (action === "answer-apply") applyAnswer($("#ai-answer").value);
  if (action === "answer-paste") {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      toast("Podrž prst v poli a vlož odpoveď ručne.");
      return;
    }
    navigator.clipboard.readText().then(applyAnswer, () => toast("Podrž prst v poli a vlož odpoveď ručne."));
  }
});

["input", "change"].forEach((type) => $("#ai-body").addEventListener(type, (event) => {
  const field = event.target;
  if (!ai) return;
  const key = field.dataset.pilot;
  if (key) {
    if (key === "cls" || key === "weight") {
      const entry = { ...droneEntry(), [key]: field.value };
      // predvyplnena hmotnost sa neuklada, aby sa po zmene baterie prepocitala
      if (key === "weight" && field.value === listedWeight()) delete entry.weight;
      pilot.drones[droneForm.model] = entry;
    } else pilot[key] = field.value;
    savePilot();
  }
  if (field.dataset.plan === "time") {
    ai.planned = field.value;
    updateCheck();
  }
  if (field.dataset.plan === "height") {
    pilot.height = field.value;
    savePilot();
    updateCheck();
  }
  if (field.dataset.answer !== undefined) ai.draft = field.value;
  if (type === "change" && (key || field.dataset.plan)) redrawColors();
}));

/* Zmena vysky, casu alebo drona meni farby na mape. */
function redrawColors() {
  drawRisks();
  if (flight) drawFlight();
  Zones.refreshAll(map, flyOptions());
}

$("#ai-body").addEventListener("toggle", (event) => {
  if (ai && event.target.id === "calc") ai.calc = event.target.open;
}, true);

drawRisks();
Airspace.load().then(drawRiskChip);
