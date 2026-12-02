// Vietor: dolet s navratom a spotreba baterie podla smeru, panel, tvar doletu a prudenie vetra v mape.
// Predpoved je z Preflight.weather (Open-Meteo). Nic tu neblokuje appku: vietor sa doplni, ked pride.
// Pouziva premenne z app.js: map, flight, ai, flightOptions, droneValues, droneRange, decimal, $, esc, icon.
"use strict";

const Wind = (() => {
  const rad = (degrees) => degrees * Math.PI / 180;
  const norm = (degrees) => ((degrees % 360) + 360) % 360;
  const SIDES = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];
  const side = (degrees) => SIDES[Math.round(norm(degrees) / 45) % 8];
  const round = Math.round;

  /* ================= vypocet ================= */
  /* Rychlost nad zemou pri lete smerom bearing. v = rychlost voci vzduchu, vietor w fuka OD smeru from.
     0 znamena, ze tym smerom sa dron neposunie. */
  function ground(v, w, from, bearing) {
    if (!w) return v;
    const angle = rad(bearing - from);
    const along = -w * Math.cos(angle);                     // kladne = vietor do chrbta
    const across = w * Math.sin(angle);                     // bocny vietor treba vyrovnat natocenim
    if (Math.abs(across) >= v) return 0;
    const speed = along + Math.sqrt(v * v - across * across);
    return speed > 1e-6 ? speed : 0;
  }

  /* Rychlosti tam a spat. Bez znameho smeru najhorsi pripad: von po vetre, domov proti nemu. */
  function speeds(v, w, from, bearing) {
    if (from === null || from === undefined) return w < v ? [v + w, v - w] : [0, 0];
    return [ground(v, w, from, bearing), ground(v, w, from, bearing + 180)];
  }

  /* Ako daleko tym smerom, aby sa dron vratil s rezervou. plan = {minutes, speed, reserve}.
     Cas d/tam + d/spat = pouzitelny cas, teda d = cas * tam * spat / (tam + spat). */
  function range({ minutes, speed, reserve }, w, from, bearing) {
    const [go, back] = speeds(speed, w, from, bearing);
    if (!(go > 0 && back > 0)) return { metres: 0, out: 0, back: 0, outPct: 0, backPct: 0, turnPct: 100 };
    const usable = minutes * (1 - reserve / 100);
    const metres = usable / 60 * go * back / (go + back) * 1000;
    const out = metres / 1000 / go * 60;
    const home = metres / 1000 / back * 60;
    return { metres, out, back: home, outPct: out / minutes * 100, backPct: home / minutes * 100,
      turnPct: 100 - out / minutes * 100 };
  }

  /* Prelet k bodu a spat: cas, spotreba a kolko ostane doma pri starte s plnou bateriou. */
  function trip({ minutes, speed, reserve }, w, from, metres, bearing) {
    const [go, back] = speeds(speed, w, from, bearing);
    if (!(go > 0 && back > 0)) return { possible: false, ok: false };
    const out = metres / 1000 / go * 60;
    const home = metres / 1000 / back * 60;
    const outPct = out / minutes * 100;
    const backPct = home / minutes * 100;
    const left = 100 - outPct - backPct;
    return { possible: true, out, back: home, outPct, backPct, left, ok: left >= reserve - 1e-6 };
  }

  const known = (value) => typeof value === "number" && Number.isFinite(value);
  const OLD = 6 * 3600000;                                  // starsia predpoved sa uz nepouzije
  const LIVE = 30 * 60000;                                  // dovtedy plati udaj "teraz"

  /* Vietor o ahead hodin vo vyske height (m): medzi 10, 80 a 120 m sa dopocita. null = nepoznam. */
  function at(data, ahead, height, now = Date.now()) {
    if (!data || !data.hourly || now - (data.fetched || 0) > OLD) return null;
    const when = new Date(now + ahead * 3600000);
    const index = data.hourly.time.indexOf(`${Preflight.stamp(when).slice(0, 13)}:00`);
    if (index < 0) return null;
    const live = !ahead && data.current && now - data.fetched < LIVE;
    const read = (name) => (live && known(data.current[name]) ? data.current[name] : (data.hourly[name] || [])[index]);
    const levels = [10, 80, 120]
      .map((h) => ({ h, speed: read(`wind_speed_${h}m`), from: read(`wind_direction_${h}m`) }))
      .filter((level) => known(level.speed) && known(level.from));
    if (!levels.length) return null;
    const upper = levels.findIndex((level) => level.h >= height);
    let { speed, from } = levels[upper < 0 ? levels.length - 1 : upper];
    if (upper > 0) {
      const [low, high] = [levels[upper - 1], levels[upper]];
      const part = (height - low.h) / (high.h - low.h);
      speed = low.speed + (high.speed - low.speed) * part;
      from = norm(low.from + (norm(high.from - low.from + 180) - 180) * part);    // kratsou stranou kruhu
    }
    const gust = read("wind_gusts_10m");
    return { speed, from, gust: Math.max(speed, known(gust) ? gust : speed), gustKnown: known(gust),
      rain: read("precipitation") > 0 || read("weather_code") >= 51, height,
      lowOnly: height > 10 && levels[levels.length - 1].h === 10 };
  }

  /* Predpoved doplnena o vlastny (namerany) vietor, ak ho pilot zadal. */
  function withOwn(forecast, own) {
    if (!known(own)) return forecast;
    if (!forecast) return { speed: own, from: null, gust: own, gustKnown: false, rain: false, own: true };
    return { ...forecast, speed: own, gust: Math.max(forecast.gust, own), own: true };
  }

  /* Hodnotenie: stop = nestartuj, warn = pozor, ok = v norme. maxWind je limit dronu (0 = neznamy). */
  function judge(wind, airspeed, maxWind) {
    if (!wind) {
      return { level: "unknown", title: "Vietor nepoznám",
        reasons: ["Dolet na mape s vetrom nepočíta. Over vietor."] };
    }
    const limit = maxWind || 38;
    const limitText = maxWind ? `limit dronu ${maxWind} km/h` : `opatrný limit ${limit} km/h, limit dronu nepoznám`;
    const stop = [];
    const warn = [];
    const w = round(wind.speed);
    if (wind.speed >= airspeed) {
      stop.push(`Vietor ${w} km/h je rovnaký alebo silnejší ako rýchlosť letu ${decimal(airspeed)} km/h: `
        + "proti nemu sa dron nevráti.");
    }
    if (wind.speed > limit || wind.gust > limit) stop.push(`Vietor alebo nárazy prekračujú ${limitText}.`);
    if (wind.rain) stop.push("Zrážky: bežné drony nie sú vodotesné.");
    if (wind.speed < airspeed && wind.gust >= airspeed) {
      warn.push(`Nárazy ${round(wind.gust)} km/h sú silnejšie ako rýchlosť letu: `
        + "pri náraze môže dron cúvať.");
    }
    if (wind.speed > limit * 0.65 || wind.gust > limit * 0.75) warn.push(`Silný vietor (${limitText}).`);
    else if (wind.speed >= airspeed * 0.6) warn.push("Proti vetru poletíš výrazne pomalšie.");
    if (wind.lowOnly) warn.push("Vietor vo výške nemám, rátam s vetrom 10 m nad zemou. Hore býva silnejší.");
    if (stop.length) return { level: "stop", title: "Neštartuj", reasons: [...stop, ...warn] };
    if (warn.length) return { level: "warn", title: "Pozor na vietor", reasons: warn };
    return { level: "ok", title: wind.speed < 6 ? "Slabý vietor" : "Vietor v norme", reasons: [] };
  }

  /* ================= predpoved pre miesto startu ================= */
  const RETRY = [20, 45, 90, 180, 300];     // s: dalsie pokusy, ked predpoved neprichadza
  const AGAIN = 300;                        // s: ako casto sa obnovi, kym je appka na obrazovke
  const SAVE_NEAR = 2000;                   // m: ulozena predpoved posluzi aj takto blizko
  let spot = null;                          // {lat, lon, data, error, busy}
  let ahead = 0;                            // o kolko hodin: 0 az 3
  let timer = null;
  let tries = 0;
  let folded = null;
  let more = false;                         // su otvorene podrobnosti panela

  const near = (a, b, metres) => Lookup.distance(a.lat, a.lon, b.lat, b.lon) <= metres;

  function later(seconds) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (document.visibilityState === "visible") load();
    }, seconds * 1000);
  }

  function load(force) {
    if (!flight) return;
    if (!spot || !near(spot, flight, 500)) {
      spot = { lat: flight.lat, lon: flight.lon, data: null, error: "", busy: false };
      tries = 0;
    }
    const current = spot;
    if (!current.data) {                    // kym pride nova, ukaze sa naposledy ulozena
      Store.saved("vietor").then((old) => {
        if (spot !== current || current.data || !old || !near(old, current, SAVE_NEAR)) return;
        if (Date.now() - old.data.fetched > OLD) return;
        current.data = old.data;
        render();
      });
    }
    current.busy = true;
    Preflight.weather(current.lat, current.lon, force).then((data) => {
      if (spot !== current) return;
      Object.assign(current, { data, error: "", busy: false });
      tries = 0;
      Store.save("vietor", { lat: current.lat, lon: current.lon, data });
      later(AGAIN);
      render();
    }, (error) => {
      if (spot !== current) return;
      Object.assign(current, { error: error.message, busy: false });
      later(RETRY[Math.min(tries, RETRY.length - 1)]);
      tries += 1;
      render();
    });
  }

  const height = () => flightOptions().height;
  const here = () => (flight ? withOwn(at(spot && spot.data, ahead, height()), flight.windOwn) : null);

  /* ================= panel ================= */
  const far = (metres) => Lookup.formatDistance(metres);
  const mins = (value) => `${decimal(value)} min`;

  function dial(wind) {
    const needle = wind && wind.from !== null
      ? `<g transform="rotate(${round(wind.from + 180)})">`
        + '<path class="needle" d="M0-31L14 3L4.500 0V29H-4.500V0L-14 3Z"/></g>'
      : '<text class="none" y="9">?</text>';
    return '<svg viewBox="-50 -50 100 100" aria-hidden="true"><circle r="46"/>'
      + '<path class="ticks" d="M0-46v7M46 0h-7M0 46v-7M-46 0h7"/><text class="north" y="-27">S</text>'
      + `${needle}</svg>`;
  }

  function way(label, mark, result) {
    if (!result.metres) {
      return `<div class="wd-way stop"><span>${mark} ${label}</span><b>nevráti sa</b></div>`;
    }
    return `<div class="wd-way"><span>${mark} ${label}</span><b>${esc(far(result.metres))}</b>`
      + `<i class="wd-bar" aria-hidden="true"><u class="out" style="width:${result.outPct.toFixed(1)}%"></u>`
      + `<u class="back" style="width:${result.backPct.toFixed(1)}%"></u><u class="res"></u></i>`
      + `<small>otoč pri <strong>${round(result.turnPct)} %</strong></small>`
      + `<small class="wd-time" aria-label="tam ${mins(result.out)}, späť ${mins(result.back)}">`
      + `<em class="out">${decimal(result.out)}</em> + <em class="back">${decimal(result.back)}</em> min</small></div>`;
  }

  const hourLabel = (n) => (n ? `${Preflight.stamp(new Date(Date.now() + n * 3600000)).slice(11, 13)}:00` : "Teraz");

  function dockHtml(wind) {
    const plan = flight;
    const verdict = judge(wind, plan.speed, (DRONES[plan.model] || {}).maxWind);
    if (folded === null) folded = recall("windfold");
    if (folded === null) folded = window.innerHeight < 740;
    const loading = !wind && spot && spot.busy && !spot.error;
    const from = wind && wind.from !== null ? `od ${side(wind.from)} (${round(wind.from) % 360}°)` : "smer neznámy";
    const gust = wind && wind.gustKnown ? ` · nárazy ${round(wind.gust)}` : "";
    const missing = loading ? ["…", "Zisťujem vietor…"] : ["?", "Vietor neprišiel"];
    const now = wind ? `<b>${round(wind.speed)}<small>km/h</small></b><span>${from}${gust}</span>`
      : `<b>${missing[0]}<small>km/h</small></b><span>${missing[1]}</span>`;
    let html = '<header class="wd-head">'
      + '<button class="wd-dial" data-act="wind-fold" aria-label="Zbaliť alebo rozbaliť panel vetra">'
      + `${dial(wind)}</button>`
      + `<div class="wd-now">${now}<em>${loading ? "Dopĺňam" : verdict.title}</em></div>`
      + `<button class="icon-button wd-fold" data-act="wind-fold" aria-expanded="${!folded}" `
      + `aria-label="${folded ? "Rozbaliť" : "Zbaliť"}">${folded ? "▴" : "▾"}</button></header>`;
    dock().dataset.level = loading ? "loading" : verdict.level;

    const known = wind && wind.from !== null;
    const upwind = wind ? range(plan, wind.speed, wind.from, known ? wind.from : 0) : null;
    const downwind = known ? range(plan, wind.speed, wind.from, wind.from + 180) : null;
    let advice = "";
    if (loading) advice = "Mapu môžeš používať, vietor sa doplní sám.";
    else if (verdict.level === "stop" || !wind) advice = esc(verdict.reasons[0]);
    else if (!known) advice = "Smer vetra nepoznám, dolet je pre najhorší smer.";
    else if (wind.speed < 5) advice = "Takmer bezvetrie: smer odletu nerozhoduje.";
    else advice = `Vyleť najprv <b>proti vetru, na ${side(wind.from)}</b>. Domov ťa vietor donesie.`;

    // upozornenie, pre ktore appka vahá, je vidno vzdy; ostatne je v podrobnostiach
    const first = verdict.level === "warn" ? `<p class="wd-note warn">${esc(verdict.reasons[0])}</p>` : "";
    if (folded) {
      const short = upwind && upwind.metres && known && verdict.level !== "stop"
        ? `Otoč pri <b>${round(upwind.turnPct)} %</b> proti vetru, pri <b>${round(downwind.turnPct)} %</b> po vetre.`
        : advice;
      return `${html}<p class="wd-advice">${short}</p>${first}${stale()}`;
    }

    html += '<div class="wd-hours" role="group" aria-label="Hodina predpovede">'
      + [0, 1, 2, 3].map((n) => `<button data-act="wind-hour" data-ahead="${n}"${n === ahead ? ' class="active"' : ""}>`
        + `${hourLabel(n)}</button>`).join("") + "</div>";
    if (wind) {
      html += known
        ? `<div class="wd-ways">${way("Proti", "▲", upwind)}`
          + `${way("Bokom", "◆", range(plan, wind.speed, wind.from, wind.from + 90))}`
          + `${way("Po vetre", "▼", downwind)}</div>`
        : `<div class="wd-ways one">${way("Najhorší smer", "◆", upwind)}</div>`;
    }
    html += `<p class="wd-advice">${advice}</p>${first}${stale()}`;
    if (!wind) return loading ? html : `${html}<button class="button full" data-act="wind-retry">Skúsiť znova</button>`;

    html += `<button class="wd-more" data-act="wind-more" aria-expanded="${more}">`
      + `${more ? "Menej ▴" : "Podrobnosti ▾"}</button>`;
    if (!more) return html;
    html += '<button class="button full" data-act="drone-clear">Zrušiť rádius</button>';
    html += verdict.reasons.slice(verdict.level === "ok" ? 0 : 1)
      .map((text) => `<p class="wd-note warn">${esc(text)}</p>`).join("");
    if (wind.gustKnown && wind.gust > wind.speed + 2) {
      const worst = range(plan, wind.gust, wind.from, known ? wind.from : 0).metres;
      html += `<p class="wd-note gust">Žltá čiara: keby fúkalo ako v nárazoch (${round(wind.gust)} km/h), `
        + `${worst ? `proti vetru doletíš iba ${esc(far(worst))}` : "proti vetru sa dron nevráti"}.</p>`;
    }
    html += '<p class="wd-legend"><span><i class="out"></i>tam</span><span><i class="back"></i>späť</span>'
      + `<span><i class="res"></i>rezerva ${decimal(plan.reserve)} %</span></p>`
      + `<p class="wd-note">Vietor vo výške ${height()} m. Percentá platia pri štarte s plnou batériou. Po vetre aj `
      + "proti doletíš rovnako ďaleko, lebo sa musíš vrátiť; líši sa, kedy sa otočiť. Terén, budovy a stúpanie "
      + "appka neráta.</p>";
    const info = source(wind);
    return info ? `${html}<p class="wd-note">${esc(info)}</p>` : html;
  }

  /* Veta, ktoru treba vidiet vzdy: predpoved neprisla alebo je stara, alebo silu zadal pilot. */
  function stale() {
    const notes = [];
    const data = spot && spot.data;
    if (flight.windOwn !== null && flight.windOwn !== undefined) notes.push("Silu vetra si zadal sám.");
    if (data && Date.now() - data.fetched > LIVE) {
      notes.push(`Staršia predpoveď z ${Preflight.stamp(new Date(data.fetched)).slice(11)}.`);
    }
    if (spot && spot.error && !here()) notes.push(`Predpoveď neprišla: ${spot.error}. Skúsim to znova.`);
    return notes.map((text) => `<p class="wd-note warn">${esc(text)}</p>`).join("");
  }

  function source(wind) {
    const data = spot && spot.data;
    if (!data || Date.now() - data.fetched > LIVE) return "";
    const time = Preflight.stamp(new Date(data.fetched)).slice(11);
    return `Predpoveď Open-Meteo stiahnutá ${time}${wind.own ? ", smer a nárazy z nej" : ""}.`;
  }

  const dock = () => $("#wind-dock");

  /* Vyska panela: nad neho sa posunu tlacidla a dolet na mape. */
  function room() {
    const box = dock();
    const tall = box.hidden ? 0 : box.offsetHeight;
    document.documentElement.style.setProperty("--dock", `${tall}px`);
  }

  /* ================= tvar doletu v mape ================= */
  let shapes = null;
  let target = null;                    // bod, ku ktoremu sa rata prelet
  let targets = null;

  /* Bod vo vzdialenosti metres smerom bearing od miesta startu. */
  const toward = (metres, bearing) => [flight.lat + metres * Math.cos(rad(bearing)) / 110540,
    flight.lon + metres * Math.sin(rad(bearing)) / (111320 * Math.cos(rad(flight.lat)))];

  function ring(w, from) {
    const points = [];
    for (let bearing = 0; bearing < 360; bearing += 4) {
      const { metres } = range(flight, w, from, from === null ? 0 : bearing);
      if (!metres) return null;
      points.push(toward(metres, bearing));
    }
    return points;
  }

  const line = (points, color, weight, dashArray, opacity = 1) => L.polygon(points,
    { color, weight, dashArray, opacity, fill: false, interactive: false });

  const label = (position, html, kind) => L.marker(position, { interactive: false, keyboard: false,
    icon: L.divIcon({ className: "", iconSize: [0, 0],
      html: `<div class="map-label wind-label ${kind}">${html}</div>` }) });

  function drawShapes(wind) {
    shapes.clearLayers();
    if (!flight || !wind) return;
    const verdict = judge(wind, flight.speed, (DRONES[flight.model] || {}).maxWind);
    const color = verdict.level === "stop" ? "#ff5d73" : "#35e0ff";
    const main = ring(wind.speed, wind.from);
    if (!main) return;
    if (wind.gustKnown && wind.gust > wind.speed + 2) {
      const gusty = ring(wind.gust, wind.from);
      if (gusty) shapes.addLayer(line(gusty, "#04131c", 4, null, .45)).addLayer(line(gusty, "#ffd166", 2, "4 7"));
    }
    shapes.addLayer(line(main, "#04131c", 7, null, .55)).addLayer(line(main, color, 3.5));
    if (wind.from === null) return;
    const up = range(flight, wind.speed, wind.from, wind.from);
    const down = range(flight, wind.speed, wind.from, wind.from + 180);
    const cross = range(flight, wind.speed, wind.from, wind.from + 90);
    const pixels = (metres) => map.latLngToContainerPoint(toward(metres, 0))
      .distanceTo(map.latLngToContainerPoint([flight.lat, flight.lon]));
    if (pixels(up.metres) < 34) return;                       // pri oddialeni by sa popisy prekryli
    shapes.addLayer(label(toward(up.metres, wind.from), `proti · otoč pri <b>${round(up.turnPct)} %</b>`, "up"));
    shapes.addLayer(label(toward(down.metres, wind.from + 180),
      `po vetre · otoč pri <b>${round(down.turnPct)} %</b>`, "down"));
    if (pixels(cross.metres) > 110) {
      shapes.addLayer(label(toward(cross.metres, wind.from + 90), `bokom ${esc(far(cross.metres))}`, "cross"));
    }
  }

  /* ---------- prelet k tuknutemu bodu ---------- */
  function measure(point) {
    const metres = Lookup.distance(flight.lat, flight.lon, point.lat, point.lon);
    const bearing = norm(Math.atan2((point.lon - flight.lon) * Math.cos(rad(flight.lat)), point.lat - flight.lat)
      * 180 / Math.PI);
    const wind = here();
    const result = trip(flight, wind ? wind.speed : 0, wind ? wind.from : 0, metres, bearing);
    return { metres, bearing, wind, ...result };
  }

  function tripWords(m) {
    if (!m.possible) {
      return { level: "stop", title: "Tam sa dron nevráti", text: "Vietor je na tento smer prisilný." };
    }
    const wind = m.wind ? "" : " Bez vetra, lebo ho nepoznám.";
    const flown = `tam ${mins(m.out)}, späť ${mins(m.back)}, spolu ${round(m.outPct + m.backPct)} % batérie.`;
    if (!m.ok) {
      return { level: "stop", title: m.left > 0 ? `Mimo doletu: doma by ostalo ${Math.floor(m.left)} %`
        : "Mimo doletu: batéria nestačí", text: `${flown}${wind}` };
    }
    return { level: m.wind ? "ok" : "unknown", title: `Doma ostane ${Math.floor(m.left)} % batérie`,
      text: `${flown}${wind}` };
  }

  function drawTarget() {
    targets.clearLayers();
    if (!flight || !target) return;
    const m = measure(target);
    const path = [[flight.lat, flight.lon], [target.lat, target.lon]];
    const color = m.possible && m.ok ? "#ffffff" : "#ff5d73";
    const home = m.possible ? `doma <b>${Math.max(0, Math.floor(m.left))} %</b>` : "<b>nevráti sa</b>";
    targets.addLayer(L.polyline(path, { color: "#04131c", weight: 6, opacity: .5, interactive: false }))
      .addLayer(L.polyline(path, { color, weight: 2.5, dashArray: "7 7", interactive: false }))
      .addLayer(L.circleMarker(path[1], { radius: 5, color: "#04131c", weight: 2, fillColor: color, fillOpacity: 1,
        interactive: false }))
      .addLayer(label(path[1], `${esc(far(m.metres))} · ${home}`, "target"));
  }

  function untarget() {
    target = null;
    if (targets) targets.clearLayers();
  }

  /* Tuknutie pri oddialenej mape: bez karty miesta sa ukaze aspon prelet. */
  function tapFar(latlng) {
    if (!flight) return false;
    const point = { lat: latlng.lat, lon: latlng.lng };
    if (!near(point, flight, flight.radius * 1.3)) return false;
    target = point;
    drawTarget();
    const words = tripWords(measure(point));
    toast(`${point.lat.toFixed(6)}, ${point.lon.toFixed(6)} · ${words.title}`);
    return true;
  }

  /* ---------- riadok o vetre na karte miesta ---------- */
  let tapped = null;                    // {lat, lon, data, error} pre prave otvorenu kartu

  function cardHtml() {
    const wind = flight && near(tapped, flight, 500) ? here() : at(tapped.data, flight ? ahead : 0, height());
    let text = "Zisťujem vietor…";
    if (wind) {
      text = `Vietor <b>${round(wind.speed)} km/h</b>${wind.from === null ? "" : ` od ${side(wind.from)}`}`
        + `${wind.gustKnown ? `, nárazy ${round(wind.gust)}` : ""} <small>(${wind.height || height()} m`
        + `${flight && ahead ? `, ${hourLabel(ahead)}` : ""})</small>`;
    } else if (tapped.error) text = "Vietor tu nezistený. Skontroluj signál.";
    const arrow = wind && wind.from !== null
      ? `<i class="wc-arrow" style="transform:rotate(${round(wind.from + 180)}deg)">↑</i>`
      : '<i class="wc-arrow">·</i>';
    let prelet = "";
    let level = "";
    if (flight && !near(tapped, flight, 15)) {
      const words = tripWords(measure(tapped));
      level = words.level;
      prelet = `<span class="wc-trip"><b>Prelet sem ${esc(far(Lookup.distance(flight.lat, flight.lon,
        tapped.lat, tapped.lon)))}: ${esc(words.title)}</b><small>${esc(words.text)}</small></span>`;
    }
    return `<button class="wind-card ${level}" data-act="wind-here" data-lat="${tapped.lat}" data-lon="${tapped.lon}">`
      + `${arrow}<span class="wc-wind">${text}</span>${prelet}`
      + '<em>Ťukni: dolet s vetrom odtiaľto</em></button>';
  }

  function drawCard() {
    const box = $("#sheet-wind");
    if (box && tapped) box.innerHTML = cardHtml();
  }

  /* Karta miesta sa prave vykreslila: doplni do nej vietor a prelet. */
  function card(lat, lon) {
    setup();
    if (!tapped || !near(tapped, { lat, lon }, 5)) tapped = { lat, lon, data: null, error: "" };
    const current = tapped;
    target = flight && !near(current, flight, 15) ? { lat, lon } : null;
    drawTarget();
    drawCard();
    Preflight.weather(lat, lon).then((data) => {
      if (tapped !== current) return;
      current.data = data;
      drawCard();
    }, (error) => {
      if (tapped !== current) return;
      current.error = error.message;
      drawCard();
    });
  }

  /* ================= prudenie vetra ================= */
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let canvas = null;
  let flow = null;                      // {x, y, speed, gust, color}
  let particles = [];
  let frame = 0;
  let last = 0;

  /* Cast obrazovky, ktoru zaberá kruh doletu. */
  function area() {
    const size = map.getSize();
    const home = map.latLngToContainerPoint([flight.lat, flight.lon]);
    const radius = home.distanceTo(map.latLngToContainerPoint(toward(flight.radius, 0)));
    const box = { left: Math.max(0, home.x - radius), top: Math.max(0, home.y - radius),
      right: Math.min(size.x, home.x + radius), bottom: Math.min(size.y, home.y + radius) };
    return { size, home, radius, box, empty: box.right - box.left < 8 || box.bottom - box.top < 8 };
  }

  const spawn = (box) => ({ x: box.left + Math.random() * (box.right - box.left),
    y: box.top + Math.random() * (box.bottom - box.top), age: 0, life: 1.1 + Math.random() * 1.8 });

  /* Pripravi platno cez celu mapu, orezane na kruh doletu. */
  function sheet(view) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const [width, tall] = [Math.round(view.size.x * ratio), Math.round(view.size.y * ratio)];
    if (canvas.width !== width || canvas.height !== tall) {
      Object.assign(canvas, { width, height: tall });
      Object.assign(canvas.style, { width: `${view.size.x}px`, height: `${view.size.y}px` });
    }
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    const paint = canvas.getContext("2d");
    paint.setTransform(ratio, 0, 0, ratio, 0, 0);
    paint.clearRect(0, 0, view.size.x, view.size.y);
    paint.save();
    paint.beginPath();
    paint.arc(view.home.x, view.home.y, view.radius, 0, 2 * Math.PI);
    paint.clip();
    paint.lineCap = "round";
    return paint;
  }

  function streak(paint, x, y, length, alpha) {
    const [tx, ty] = [x - flow.x * length, y - flow.y * length];
    const [mx, my] = [x - flow.x * length * .45, y - flow.y * length * .45];
    const stroke = (fromX, fromY, color, width, opacity) => {
      paint.globalAlpha = opacity;
      paint.strokeStyle = color;
      paint.lineWidth = width;
      paint.beginPath();
      paint.moveTo(fromX, fromY);
      paint.lineTo(x, y);
      paint.stroke();
    };
    stroke(tx, ty, "#04131c", 4.6, alpha * .55);              // tmavy obrys, aby bolo vidno aj na svetlej mape
    stroke(tx, ty, flow.color, 1.7, alpha * .45);
    stroke(mx, my, flow.color, 2.4, alpha);
  }

  function tick(time) {
    frame = 0;
    if (!flow || document.hidden) return;
    frame = requestAnimationFrame(tick);
    if (document.body.classList.contains("peak-on")) return;  // mapa je zakryta obzorom
    if (time - last < 32) return;                             // 30 obrazkov za sekundu staci
    const step = Math.min(.1, (time - last) / 1000);
    last = time;
    const view = area();
    const paint = sheet(view);
    if (!view.empty) {
      const { box } = view;
      const wanted = Math.max(24, Math.min(130, Math.round((box.right - box.left) * (box.bottom - box.top) / 2600)));
      while (particles.length < wanted) {
        const fresh = spawn(box);
        fresh.age = Math.random() * fresh.life;
        particles.push(fresh);
      }
      particles.length = wanted;
      // narazy: prudenie sa obcas zrychli v pomere narazov k priemeru
      const stronger = Math.min(1, flow.gust / Math.max(1, flow.speed) - 1);
      const pulse = 1 + stronger * Math.pow(Math.max(0, Math.sin(time / 1100)), 8);
      const pace = Math.min(190, 14 + flow.speed * 3.2) * pulse;
      const length = Math.min(44, 7 + flow.speed * .9) * pulse;
      particles.forEach((p, i) => {
        p.x += flow.x * pace * step;
        p.y += flow.y * pace * step;
        p.age += step;
        if (p.age > p.life || p.x < box.left - 40 || p.x > box.right + 40 || p.y < box.top - 40
          || p.y > box.bottom + 40) {
          particles[i] = spawn(box);
          return;
        }
        streak(paint, p.x, p.y, length, Math.sin(Math.PI * p.age / p.life));
      });
    }
    paint.restore();
  }

  /* Bez animacii (nastavenie telefonu): nehybne sipky. */
  function arrows() {
    if (!flow || !flight) return;
    const view = area();
    const paint = sheet(view);
    for (let x = view.box.left + 30; x < view.box.right; x += 76) {
      for (let y = view.box.top + 30; y < view.box.bottom; y += 76) {
        const [hx, hy] = [x + flow.x * 13, y + flow.y * 13];
        streak(paint, hx, hy, 26, .8);
        paint.beginPath();
        paint.moveTo(hx - flow.x * 8 - flow.y * 6, hy - flow.y * 8 + flow.x * 6);
        paint.lineTo(hx, hy);
        paint.lineTo(hx - flow.x * 8 + flow.y * 6, hy - flow.y * 8 - flow.x * 6);
        paint.stroke();
      }
    }
    paint.restore();
  }

  function stopFlow() {
    flow = null;
    cancelAnimationFrame(frame);
    frame = 0;
    particles = [];
    if (canvas) canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    if (canvas) canvas.width = 0;
  }

  function animate(wind) {
    if (!flight || !wind || wind.from === null || wind.speed < 1) {
      stopFlow();
      return;
    }
    const to = rad(wind.from + 180);
    const { level } = judge(wind, flight.speed, (DRONES[flight.model] || {}).maxWind);
    flow = { x: Math.sin(to), y: -Math.cos(to), speed: wind.speed, gust: wind.gust,
      color: level === "stop" ? "#ff8794" : level === "warn" ? "#ffe29a" : "#d6f8ff" };
    if (still.matches) arrows();
    else if (!frame) frame = requestAnimationFrame(tick);
  }

  /* ================= spolocne ================= */
  function setup() {
    if (canvas) return;
    const pane = map.createPane("wind");            // nad farbami zon, pod ciarami a znackami
    pane.style.zIndex = 380;
    pane.style.pointerEvents = "none";
    canvas = L.DomUtil.create("canvas", "wind-canvas", pane);
    canvas.width = 0;
    shapes = L.layerGroup().addTo(map);
    targets = L.layerGroup().addTo(map);
    map.on("zoomstart", () => { canvas.style.opacity = 0; });       // pocas priblizovania by prudenie nesedelo
    map.on("zoomend", () => {
      canvas.style.opacity = 1;
      particles = [];
      drawShapes(here());
    });
    map.on("move", () => { if (still.matches) arrows(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible" || !flight) return;
      load();
      render();
    });
    window.addEventListener("online", () => load());
    setInterval(() => { if (flight && !document.hidden) render(); }, 60000);   // hodina a vek predpovede
  }

  function render() {
    setup();
    const box = dock();
    box.hidden = !flight;
    document.body.classList.toggle("has-wind", Boolean(flight));
    if (!flight) {
      room();
      return;
    }
    const wind = here();
    const scroll = box.scrollTop;
    box.innerHTML = dockHtml(wind);
    box.scrollTop = scroll;
    room();
    drawShapes(wind);
    drawTarget();
    animate(wind);
    drawCard();
  }

  /* Dolet sa vyznacil, presunul, zmenil alebo zrusil. */
  function show() {
    setup();
    if (!flight) {
      clearTimeout(timer);
      spot = null;
      ahead = 0;
      more = false;
      untarget();
      shapes.clearLayers();
      stopFlow();
      render();
      return;
    }
    load();
    render();
  }

  function hour(n) {
    ahead = Math.max(0, Math.min(3, n));
    render();
  }

  function fold() {
    folded = !folded;
    remember("windfold", folded);
    render();
  }

  function details() {
    more = !more;
    render();
    dock().scrollTop = more ? dock().scrollHeight : 0;
  }

  function retry() {
    load(true);
    render();
  }

  /* Veta pre kompas: odkial fuka vzhladom na to, kam mieri mobil. */
  function sentence(heading) {
    const wind = here();
    if (!wind) return "Vietor nepoznám.";
    const base = `Vietor ${round(wind.speed)} km/h${wind.from === null ? "" : ` od ${side(wind.from)}`}`;
    if (wind.from === null || heading === null || wind.speed < 1) return `${base}.`;
    const angle = norm(wind.from - heading);
    const where = angle <= 45 || angle >= 315 ? "tým smerom protivietor"
      : angle >= 135 && angle <= 225 ? "tým smerom vietor do chrbta"
        : angle < 180 ? "bočný vietor sprava" : "bočný vietor zľava";
    return `${base}: ${where}.`;
  }

  /* Vietor pre vypocet doletu vo formulari. Ak predpoved este nie je, vyziada ju a potom zavola ready. */
  let peeked = null;

  function forPlace(lat, lon, own, ready) {
    if (!peeked || !near(peeked, { lat, lon }, 500) || (peeked.data && Date.now() - peeked.data.fetched > LIVE)) {
      const entry = { lat, lon, data: null, busy: true };
      peeked = entry;
      Preflight.weather(lat, lon).then((data) => {
        Object.assign(entry, { data, busy: false });
        if (peeked === entry && ready) ready();
      }, () => {
        entry.busy = false;
        if (peeked !== entry) return;
        if (ready) ready();
        peeked = null;                            // nabuduce sa skusi znova
      });
    }
    return { wind: withOwn(at(peeked && peeked.data, 0, height()), own), busy: Boolean(peeked && peeked.busy) };
  }

  const debug = () => ({ running: Boolean(frame), particles: particles.length, flow, ahead, folded,
    spot: spot && { error: spot.error, busy: spot.busy, data: Boolean(spot.data) }, wind: here() });

  return { ground, range, trip, at, judge, side, show, render, hour, fold, details, retry, card, untarget,
    tapFar, sentence, forPlace, debug };
})();
