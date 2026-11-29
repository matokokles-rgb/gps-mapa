// Sprievodca "Prelet dronom": kroky 0-4, vyber AI, cervene miesta na mape. Logika je v preflight.js.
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
let check = null;                 // posledna kontrola miesta: {key, lat, lon, radius, at, loading, sky, risks, errors}
let marks = recall("marks");      // co je na mape: {key, lat, lon, label, town, object, at, app, ai, verdict, answer, pending}
if (!marks || !marks.key || Date.now() - marks.at > 24 * 3600000) marks = null;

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

/* ---------- pocasie a Kp: nacita sa dopredu, aby bolo v otazke hned pri tuknuti ---------- */
let skyCache = null;              // {key, at, promise, value: {data | error, kp}}

function loadSky(place, force) {
  const key = placeKey(place);
  const old = skyCache;
  if (!force && old && old.key === key
    && (!old.value || (!old.value.error && Date.now() - old.at < 15 * 60000))) return old.promise;
  const entry = { key, at: Date.now(), value: null };
  entry.promise = Promise.all([
    Preflight.weather(place.lat, place.lon).then((data) => ({ data }), (error) => ({ error: error.message })),
    Preflight.kpList().catch(() => null),
  ]).then(([sky, kp]) => {
    Object.assign(entry, { at: Date.now(), value: { ...sky, kp } });
    return entry.value;
  });
  skyCache = entry;
  return entry.promise;
}

const skyFor = (place) => (skyCache && skyCache.key === placeKey(place) && Date.now() - skyCache.at < 30 * 60000
  ? skyCache.value : null);

/* Ulozene znacky pre miesto; GPS sa pri tom istom stati o par metrov hybe. */
const savedFor = (place) => (marks && Lookup.distance(marks.lat, marks.lon, place.lat, place.lon) < 100
  ? marks : null);

function marksFor(place) {
  if (!savedFor(place)) {
    const result = checkFor(place);
    marks = { key: placeKey(place), lat: place.lat, lon: place.lon, label: place.label, town: place.town || "",
      object: place.object || "", at: Date.now(), app: (result && result.risks) || [], ai: [], verdict: "",
      answer: "", planned: "", pending: false };
  }
  return marks;
}

async function runCheck(force) {
  if (!ai || ai.view !== "drone") return;
  const place = currentPlace();
  const radius = checkRadius();
  const old = checkFor(place);
  if (!force && old && (old.loading || (Date.now() - old.at < 15 * 60000 && old.radius >= radius - 500))) return;
  const run = { key: placeKey(place), lat: place.lat, lon: place.lon, radius, at: Date.now(), loading: true };
  check = run;
  updateCheck();
  const [sky, found] = await Promise.all([
    loadSky(place, force),
    Preflight.hazards(place.lat, place.lon, radius).catch((error) => ({ items: [], errors: [error.message] })),
  ]);
  if (check !== run) return;                     // medzitym sa kontroluje ine miesto
  Object.assign(run, { loading: false, at: Date.now(), sky, risks: found.items, errors: found.errors });
  Object.assign(marksFor(place), { app: run.risks, at: Date.now() });
  saveMarks();
  drawRisks();
  updateCheck();
}

function assessment(result) {
  if (!result || !result.sky) return null;
  if (!result.sky.data) return { error: result.sky.error };
  const drone = DRONES[droneForm.model] || {};
  return Preflight.assess(result.sky.data, plannedDate(), drone.maxWind || 0, result.sky.kp);
}

/* ---------- mapa ---------- */
function drawRisks() {
  riskGroup.clearLayers();
  const items = marks ? [...marks.app, ...marks.ai] : [];
  items.forEach((risk) => {
    const stop = risk.level === "stop";
    const style = { color: "#ff3b30", weight: stop ? 3 : 2, dashArray: stop ? null : "6 7", fillColor: "#ff3b30",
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
    L.circleMarker([risk.lat, risk.lon], { radius: stop ? 9 : 7, color: "#fff", weight: 2, fillColor: "#ff3b30",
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
  const items = marks ? [...marks.app, ...marks.ai] : [];
  chip.hidden = !marks || (!items.length && !marks.pending);
  if (chip.hidden) return;
  const stops = items.filter((r) => r.level === "stop").length;
  chip.innerHTML = `${icon("warning")}<div><b>${marks.pending ? "Čakám na odpoveď AI" : "Riziká okolo štartu"}</b>`
    + `<small>obmedzenia: ${stops} · upozornenia: ${items.length - stops}</small></div>`
    + `<button class="button" data-act="ai-resume">${marks.pending ? "Vložiť" : "Otvoriť"}</button>`
    + `<button class="icon-button" data-act="risk-clear" aria-label="Zmazať červené značky">${icon("close")}</button>`;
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

function checkHtml() {
  const place = currentPlace();
  const result = checkFor(place);
  if (!result) return '<button class="button primary full" data-act="check-run">Skontrolovať počasie a okolie</button>';
  if (result.loading) {
    return skeletons + '<div class="note">Zisťujem počasie a okolie. Môže to trvať aj minútu.</div>';
  }
  const sky = assessment(result);
  const extra = Number(pilot.height) > 120
    ? [{ level: "stop", text: "V otvorenej kategórii sa lieta najviac 120 m nad zemou." }] : [];
  const issues = [...extra, ...((sky && sky.issues) || []), ...result.risks];
  const stops = issues.filter((i) => i.level === "stop").length;
  const incomplete = result.errors.length || !sky || sky.error;
  let html = incomplete ? "" : '<div class="verdict plain"><b>V údajoch appky som nič nenašiel</b><span>To '
    + "neznamená, že tu smieš lietať. Over to v kroku 3.</span></div>";
  if (stops) {
    html = `<div class="verdict"><b>Pozor, vážne prekážky: ${stops}</b><span>Neodporúčam štartovať, kým ich `
      + "neoveríš. Rozhodnutie je na tebe.</span></div>";
  } else if (issues.length) {
    html = `<div class="verdict warn"><b>Upozornenia: ${issues.length}</b><span>Prečítaj ich pred štartom. `
      + "Rozhodnutie je na tebe.</span></div>";
  }
  if (incomplete) {
    html += '<div class="verdict"><b>Kontrola je neúplná</b>' + result.errors.map((e) => `<span>${esc(e)}</span>`).join("")
      + (sky && sky.error ? `<span>Počasie som nezistil: ${esc(sky.error)}</span>` : "") + "</div>";
  }
  html += notes(extra);
  if (sky && sky.table) {
    html += "<h3>Počasie na 3 hodiny</h3>" + weatherHtml(sky) + notes(sky.issues)
      + `<button class="button full" data-act="use-wind" data-wind="${sky.wind}">Použiť vietor ${sky.wind} km/h `
      + "vo výpočte doletu</button>";
  }
  if (result.risks.length) {
    html += "<h3>Červené miesta</h3>" + result.risks.map((r, i) =>
      `<button class="risk ${r.level}" data-act="risk-go" data-index="${i}"><b>${esc(r.title)}</b>`
      + `<small>${r.inside ? "štart je v pásme alebo vnútri" : `${esc(Lookup.formatDistance(r.metres))} od štartu`}. `
      + `${esc(r.text)}</small></button>`).join("")
      + '<button class="button primary full" data-act="check-map">Ukázať červené miesta na mape</button>';
  }
  return html + '<button class="button full" data-act="check-run">Skontrolovať znova</button>'
    + `<div class="note">Hľadá sa: letiská SR do 15 km, iné letiská do 8 km, vojenské a chránené územia do `
    + `${esc(Lookup.formatDistance(result.radius))}, cintoríny do 2 km, školy do 1,2 km, vedenia do 1 km, cesty a `
    + "železnice do 500 m. Appka nepozná NOTAM, dočasné zóny ani všetky zóny pre drony. Zdroje: OpenStreetMap, "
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
  const done = Boolean(result && !result.loading && !result.errors.length && result.sky && result.sky.data);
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
  if (!sky) return "Načítavam počasie. Počkaj, kým bude pripravené.";
  return sky.error ? "Počasie som nezistil. Skontroluj signál, zavri okno AI a otvor ho znova."
    : "Počasie na 3 hodiny je pripravené. Môžeš ťuknúť na Claude.";
}

/* Prva obrazovka AI: tlacidlo so sprievodcom a hned pod nim ikona AI. */
function quickHtml(place) {
  loadSky(place).then(() => {
    const box = $("#quick-state");
    if (box && ai) box.textContent = quickState(currentPlace());
  });
  const saved = savedFor(place);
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
    if (saved.verdict) {
      const bad = /NEODPOR/i.test(saved.verdict);
      result += `<div class="verdict${bad ? "" : " warn"}"><b>${esc(saved.verdict)}</b>`
        + "<span>Podľa AI. Nie je to povolenie, rozhodnutie je na tebe.</span></div>";
    }
    result += notes(saved.answer.split(/\r?\n/).map((line) => line.replace(/[*`#]/g, "").trim())
      .filter((line) => line && !/^VERDIKT/i.test(line)).slice(0, 8).map((line) => ({ level: "info", text: line })));
    if (saved.ai.length) {
      result += "<h3>Varovania od AI na mape</h3>" + saved.ai.map((r, i) =>
        `<button class="risk ${r.level}" data-act="risk-go" data-ai="1" data-index="${i}"><b>${esc(r.title)}</b>`
        + `<small>${esc(Lookup.formatDistance(r.metres))} od štartu. ${esc(r.text)}</small></button>`).join("")
        + '<button class="button primary full" data-act="check-map">Ukázať červené miesta na mape</button>';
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
    + step(2, "Počasie a červené miesta", Boolean(result && !result.loading && !result.errors.length),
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
  const done = Boolean(result && !result.loading);
  const saved = savedFor(place);
  const loaded = done && result.sky && result.sky.data ? result.sky : skyFor(place);
  const sky = loaded ? assessment({ sky: loaded }) : null;
  const errors = done ? [...result.errors] : [];
  if (sky && sky.error) errors.push(`počasie: ${sky.error}`);
  const start = plannedDate();
  const until = new Date(start.getTime() + Preflight.HOURS * 3600000);
  const limit = (DRONES[droneForm.model] || {}).maxWind;
  const risks = done ? result.risks : [...Preflight.airports(place.lat, place.lon, checkRadius()),
    ...(saved ? saved.app.filter((r) => r.type !== "airport") : [])];
  return Preflight.prompt({
    now: new Date().toLocaleString("sk-SK"), planned: start.toLocaleString("sk-SK"),
    until: until.toLocaleString("sk-SK"), place, height: pilot.height || "neurčená",
    drone: `Dron: ${droneName()}. Štítok triedy: ${data.cls || "neuvedený"}. Hmotnosť: `
      + `${data.weight ? `${data.weight} g` : "neuvedená"}. Odolnosť proti vetru: `
      + `${limit ? `${limit} km/h` : "neznáma"}.`,
    weather: sky, risks, checked: done && !result.errors.length, errors,
  });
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
  Object.assign(marksFor(currentPlace()), { pending: true, planned: ai.planned || "", at: Date.now() });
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
    const list = button.dataset.ai ? saved.ai : result && result.risks;
    const risk = action === "risk-go" && list ? list[Number(button.dataset.index)] : null;
    showRisks(risk);
  }
  if (action === "use-wind") {
    droneForm.wind = button.dataset.wind;
    remember("drone", droneForm);
    ai.calc = true;
    droneRedraw();
    $("#calc").scrollIntoView({ block: "start" });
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
}));

$("#ai-body").addEventListener("toggle", (event) => {
  if (ai && event.target.id === "calc") ai.calc = event.target.open;
}, true);

drawRisks();
