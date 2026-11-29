// Kontrola pred letom: pocasie, rizikove miesta v okoli, doklady pilota, otazka pre AI a citanie jej odpovede.
// Iba radi. Nic nepovoluje a nic nezakazuje; rozhodnutie je vzdy na pilotovi.
"use strict";

const Preflight = (() => {
  /* ---------- riadene a vojenske letiska SR ---------- */
  // civil: pasmo 5 km (uznesenie MD SR U/2026/6), military: 5,6 km (zony MO SR)
  // suradnice LZTT a LZPW su priblizne
  const AIRPORTS = [
    { code: "LZIB", name: "Letisko Bratislava (M. R. Štefánika)", lat: 48.1700, lon: 17.2128 },
    { code: "LZKZ", name: "Letisko Košice", lat: 48.6633, lon: 21.2417 },
    { code: "LZTT", name: "Letisko Poprad-Tatry", lat: 49.0736, lon: 20.2411 },
    { code: "LZPP", name: "Letisko Piešťany", lat: 48.6250, lon: 17.8287 },
    { code: "LZZI", name: "Letisko Žilina", lat: 49.2333, lon: 18.6137 },
    { code: "LZSL", name: "Vojenské letisko Sliač", lat: 48.6383, lon: 19.1342, military: true },
    { code: "LZMC", name: "Vojenské letisko Malacky-Kuchyňa", lat: 48.4017, lon: 17.1183, military: true },
    { code: "LZPW", name: "Vojenské letisko Prešov", lat: 49.0317, lon: 21.3092, military: true },
  ];

  /* ---------- doklady a podkategoria ---------- */
  function subcategory({ cls, weight, a2 }) {
    if (cls === "C0" || cls === "C1") return "A1";
    if (cls === "C2") return a2 === "ano" ? "A2" : "A3";
    if (cls === "C3" || cls === "C4") return "A3";
    if (cls === "bez štítka" && Number(weight) > 0) return Number(weight) < 250 ? "A1" : "A3";
    return "";
  }

  const DISTANCE_RULE = {
    A1: "A1: nikdy nie nad zhromaždením ľudí, nad cudzími ľuďmi čo najmenej.",
    A2: "A2: aspoň 30 m vodorovne od cudzích ľudí (v pomalom režime 5 m) a nie bližšie, než je výška letu.",
    A3: "A3: ďaleko od ľudí a aspoň 150 m od obytných, priemyselných a rekreačných oblastí.",
    "": "Bez triedy a hmotnosti neviem určiť, aký odstup od ľudí a budov musíš držať.",
  };

  /* Co chyba v dokladoch. data = {cls, weight, reg, a1, a2, insurance, insuranceUntil, rid}, day = "RRRR-MM-DD". */
  function documents(data, day) {
    const list = [];
    const add = (level, text) => list.push({ level, text });
    const sub = subcategory(data);
    const heavy = Number(data.weight) >= 250 || ["C1", "C2", "C3", "C4"].includes(data.cls);
    if (data.reg === "nie") add("stop", "Nemáš registráciu prevádzkovateľa. Pri drone s kamerou je povinná (Dopravný úrad).");
    else if (data.reg !== "ano") add("warn", "Over, či si registrovaný ako prevádzkovateľ (Dopravný úrad).");
    if (heavy && data.a1 !== "ano") add("stop", "Pre tento dron treba skúšku A1/A3 a nemáš ju potvrdenú.");
    if (data.cls === "C2" && data.a2 !== "ano") add("warn", "Bez osvedčenia A2 lietaj s dronom C2 iba v podkategórii A3.");
    if (data.insurance !== "ano") add("warn", "Over povinnosť poistenia zodpovednosti za škodu pre tvoj dron.");
    else if (data.insuranceUntil && day && data.insuranceUntil < day) add("stop", "Poistenie je podľa zadaného dátumu neplatné.");
    if (data.rid !== "ano" && data.cls !== "C0") add("warn", "Over diaľkovú identifikáciu (Remote ID), niektoré zóny ju vyžadujú.");
    add(sub ? "info" : "warn", DISTANCE_RULE[sub]);
    return list;
  }

  /* ---------- pocasie (Open-Meteo, zadarmo na nekomercne pouzitie) ---------- */
  const HOURLY = ["temperature_2m", "relative_humidity_2m", "precipitation", "precipitation_probability",
    "weather_code", "visibility", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "wind_speed_80m",
    "wind_speed_120m", "dew_point_2m", "cloud_cover"];
  const CURRENT = ["temperature_2m", "relative_humidity_2m", "precipitation", "weather_code", "wind_speed_10m",
    "wind_direction_10m", "wind_gusts_10m", "dew_point_2m", "cloud_cover"];

  async function weather(lat, lon) {
    const query = new URLSearchParams({ latitude: lat.toFixed(5), longitude: lon.toFixed(5),
      current: CURRENT.join(","), hourly: HOURLY.join(","), daily: "sunrise,sunset", wind_speed_unit: "kmh",
      timezone: "auto", forecast_days: "3" });
    const data = await Lookup.getJson(`https://api.open-meteo.com/v1/forecast?${query}`, 15000);
    if (!data.hourly || !data.current) throw new Error("server neposlal údaje o počasí");
    return data;
  }

  function sky(code) {
    if (code === 0) return "jasno";
    if (code <= 2) return "polojasno";
    if (code === 3) return "zamračené";
    if (code === 45 || code === 48) return "hmla";
    if (code <= 57) return "mrholenie";
    if (code <= 67) return "dážď";
    if (code <= 77) return "sneženie";
    if (code <= 82) return "prehánky";
    if (code <= 86) return "snehové prehánky";
    return "búrka";
  }

  const pad = (n) => String(n).padStart(2, "0");
  const stamp = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const COMPASS = ["S", "SV", "V", "JV", "J", "JZ", "Z", "SZ"];

  /* Kp index (NOAA). Casy su v UTC, kazda hodnota plati 3 hodiny. Poloha sa neposiela. */
  const KP_URL = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json";

  async function kpList() {
    const data = await Lookup.getJson(KP_URL, 8000);
    return data.map((row) => ({ from: Date.parse(`${String(row.time_tag).replace(" ", "T")}Z`), kp: Number(row.kp) }))
      .filter((row) => Number.isFinite(row.from) && Number.isFinite(row.kp));
  }

  function kpBetween(list, start, end) {
    const values = (list || []).filter((r) => r.from < end && r.from + 3 * 3600000 > start).map((r) => r.kp);
    return values.length ? Math.max(...values) : null;
  }

  const HOURS = 3;                                  // okno predpovede od casu startu
  const round = (n) => (n === null || n === undefined ? "?" : Math.round(n));
  const comma = (n) => String(n).replace(".", ",");
  const minutes = (time) => Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16));
  const WEATHER_ROWS = [
    ["Obloha", (h) => sky(h.weather_code)],
    ["Teplota °C", (h) => round(h.temperature_2m)],
    ["Rosný bod °C", (h) => round(h.dew_point_2m)],
    ["Vietor 10 m km/h", (h) => round(h.wind_speed_10m)],
    ["Vietor 80 m km/h", (h) => round(h.wind_speed_80m)],
    ["Vietor 120 m km/h", (h) => round(h.wind_speed_120m)],
    ["Nárazy km/h", (h) => round(h.wind_gusts_10m)],
    ["Vietor od", (h) => COMPASS[Math.round((h.wind_direction_10m || 0) / 45) % 8]],
    ["Zrážky %", (h) => round(h.precipitation_probability)],
    ["Zrážky mm", (h) => comma(h.precipitation || 0)],
    ["Oblačnosť %", (h) => round(h.cloud_cover)],
    ["Viditeľnosť km", (h) => (h.visibility === null || h.visibility === undefined ? "?"
      : comma((h.visibility / 1000).toFixed(1)))],
  ];

  /* Vyhodnotenie od casu startu na HOURS hodin. planned je Date, maxWind odolnost dronu v km/h (alebo 0),
     kpValues zoznam z kpList() (alebo null). */
  function assess(data, planned, maxWind, kpValues) {
    const now = Math.abs(planned.getTime() - Date.now()) < 20 * 60000;
    const first = now ? new Date() : new Date(planned.getTime() + 30 * 60000);
    const at = data.hourly.time.indexOf(`${stamp(first).slice(0, 13)}:00`);
    if (at < 0) return { error: "Pre tento čas nemám predpoveď. Siaha najviac 3 dni dopredu." };
    const end = new Date(planned.getTime() + HOURS * 3600000);
    const issues = [];
    const add = (level, text) => {
      if (!issues.some((i) => i.text === text)) issues.push({ level, text });
    };
    const stop = (text) => add("stop", text);
    const warn = (text) => add("warn", text);
    const limit = maxWind || 38;
    const limitText = maxWind ? `limit dronu ${maxWind} km/h` : `opatrný limit ${limit} km/h, limit tvojho dronu nepoznám`;

    const hours = [];
    let strongest = 0;
    for (let i = 0; i <= HOURS && at + i < data.hourly.time.length; i++) {
      const hour = { label: now && i === 0 ? "teraz" : data.hourly.time[at + i].slice(11) };
      HOURLY.forEach((key) => {
        const current = now && i === 0 ? data.current[key] : undefined;
        hour[key] = current !== undefined ? current : (data.hourly[key] || [])[at + i];
      });
      hours.push(hour);
      const { weather_code: code, temperature_2m: temp, relative_humidity_2m: humidity, visibility } = hour;
      const top = Math.max(hour.wind_speed_10m || 0, hour.wind_speed_80m || 0, hour.wind_speed_120m || 0);
      const gusts = hour.wind_gusts_10m;
      strongest = Math.max(strongest, top);
      if (top > limit || gusts > limit) stop(`Vietor alebo nárazy prekračujú ${limitText}.`);
      else if (top > limit * 0.65 || gusts > limit * 0.75) warn(`Silnejší vietor (${limitText}).`);
      if (code >= 95) stop("Búrka.");
      else if (code === 45 || code === 48) stop("Hmla: drona neuvidíš a na vrtuliach sa môže tvoriť námraza.");
      else if (hour.precipitation > 0 || code >= 51) stop("Zrážky: bežné drony nie sú vodotesné.");
      else if (hour.precipitation_probability >= 50) warn("Možné zrážky (pravdepodobnosť aspoň 50 %).");
      if (typeof visibility === "number" && visibility < 3000) stop("Veľmi slabá viditeľnosť.");
      else if (typeof visibility === "number" && visibility < 6000) warn("Znížená viditeľnosť.");
      if (temp < -10 || temp > 40) stop("Teplota je mimo bežného prevádzkového rozsahu drona.");
      else if (temp < 5) warn("Chlad: batéria vydrží kratšie. Zahrej ju a skráť let.");
      if (temp <= 3 && humidity >= 85) warn("Riziko námrazy na vrtuliach.");
    }

    const day = data.daily.time.indexOf(stamp(planned).slice(0, 10));
    let sun = "";
    if (day >= 0) {
      const [rise, set] = [data.daily.sunrise[day], data.daily.sunset[day]];
      const noon = Math.round((minutes(rise) + minutes(set)) / 2);
      sun = `východ ${rise.slice(11)}, poludnie ${pad(Math.floor(noon / 60))}:${pad(noon % 60)}, `
        + `západ ${set.slice(11)}`;
      if (stamp(planned) < rise || stamp(end) > set) {
        warn("Časť týchto 3 hodín je za tmy: dron musí mať zapnuté zelené blikajúce svetlo a stále ho musíš vidieť.");
      }
    }
    const index = kpBetween(kpValues, planned.getTime(), end.getTime());
    if (index >= 5) stop("Kp 5 a viac: geomagnetická búrka, GPS môže byť nepresná.");
    else if (index >= 4) warn("Zvýšený Kp index: sleduj počet satelitov a polohu drona.");
    issues.sort((a, b) => Number(b.level === "stop") - Number(a.level === "stop"));
    const table = { heads: hours.map((h) => h.label),
      rows: WEATHER_ROWS.map(([label, read]) => [label, ...hours.map(read)]) };
    return { table, issues, sun, kp: index === null ? "nezistený" : comma(index), wind: Math.round(strongest) };
  }

  /* ---------- rizikove miesta z OpenStreetMap ---------- */
  const OVERPASS = ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter"];

  // typ: [nazov, rada, kolko najblizsich vypisat]
  const TYPES = {
    airfield: ["Letisko alebo letisková plocha", "Lietadlá v malej výške. Over ATZ a dohodu s prevádzkovateľom.", 4],
    heliport: ["Heliport", "Vrtuľníky môžu priletieť nízko a bez varovania. Pri priblížení okamžite klesaj a pristaň.", 4],
    military: ["Vojenský objekt alebo priestor", "Prelet a snímanie bývajú zakázané. Over zóny MO SR.", 4],
    protected: ["Chránené územie", "Over stupeň ochrany; nízky let môže vyžadovať súhlas ochrany prírody. Neruš zver.", 6],
    water: ["Chránená vodohospodárska oblasť", "Pozor na pád batérie do vody; over miestne pravidlá.", 2],
    cemetery: ["Cintorín", "Ľudia, pieta a súkromie. Neprelietavaj nad ľuďmi a nefilmuj smútiacich.", 3],
    school: ["Škola alebo škôlka", "Deti, zhromaždenia a súkromie. Neprelietavaj.", 3],
    hospital: ["Nemocnica", "Súkromie pacientov a možná prevádzka záchranných vrtuľníkov.", 2],
    prison: ["Väznica", "Prelet býva zakázaný. Nelietaj bez overenia.", 2],
    line: ["Elektrické vedenie", "Náraz do drôtu a rušenie kompasu. Drž veľký odstup.", 2],
    energy: ["Energetický alebo priemyselný objekt", "Možná kritická infraštruktúra, zákazy a rušenie signálu.", 3],
    tower: ["Vysoká prekážka (stožiar, veža, komín)", "Nastav návrat domov nad jej výšku. Pri anténach rušenie signálu.", 3],
    road: ["Frekventovaná cesta", "Pád drona môže spôsobiť nehodu. Neprelietavaj nízko.", 2],
    rail: ["Železnica", "Trakčné vedenie a vlaky. Drž odstup.", 1],
    crowd: ["Štadión", "Let nad zhromaždením ľudí je zakázaný.", 2],
    built: ["Zastavané alebo rekreačné územie", "Cudzí ľudia a súkromie. Skontroluj odstup pre svoju podkategóriu.", 1],
  };

  function typeOf(t) {
    if (t.aeroway === "aerodrome") return "airfield";
    if (t.aeroway === "heliport" || t.aeroway === "helipad") return "heliport";
    if (t.landuse === "military" || /^(airfield|barracks|base|danger_area|range|training_area)$/.test(t.military || "")) {
      return "military";
    }
    if (t.boundary === "protected_area" || t.boundary === "national_park" || t.leisure === "nature_reserve") {
      return t.protect_class === "12" ? "water" : "protected";
    }
    if (t.landuse === "cemetery" || t.amenity === "grave_yard") return "cemetery";
    if (/^(school|kindergarten|college|university)$/.test(t.amenity || "")) return "school";
    if (t.amenity === "hospital") return "hospital";
    if (t.amenity === "prison") return "prison";
    if (t.power === "line") return "line";
    if (t.power === "plant" || t.power === "substation" || t.man_made === "works") return "energy";
    if (/^(mast|tower|chimney|communications_tower)$/.test(t.man_made || "")) return "tower";
    if (/^(motorway|trunk|primary)$/.test(t.highway || "")) return "road";
    if (t.railway === "rail") return "rail";
    if (t.leisure === "stadium") return "crowd";
    if (/^(residential|commercial|industrial|retail|recreation_ground)$/.test(t.landuse || "")) return "built";
    return "";
  }

  function query(lat, lon, radius) {
    const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
    const near = (metres, filter, kind = "nwr") => `${kind}(around:${metres},${at})${filter};`;
    const dy = (radius + 1000) / 110540;
    const dx = (radius + 1000) / (111320 * Math.cos(lat * Math.PI / 180));
    const box = [lat - dy, lon - dx, lat + dy, lon + dx].map((n) => n.toFixed(5)).join(",");
    return "[out:json][timeout:25];("
      + near(Math.max(radius, 8000), '[aeroway~"^(aerodrome|heliport|helipad)$"]')
      + near(radius, "[landuse=military]")
      + near(radius, '[military~"^(airfield|barracks|base|danger_area|range|training_area)$"]')
      + near(radius, '[boundary~"^(protected_area|national_park)$"]', "wr")
      + near(radius, "[leisure=nature_reserve]", "wr")
      + near(2000, "[landuse=cemetery]") + near(2000, "[amenity=grave_yard]")
      + near(1200, '[amenity~"^(school|kindergarten|college|university|hospital)$"]')
      + near(3000, "[amenity=prison]")
      + near(1000, "[power=line]", "way")
      + near(2000, "[power=plant]") + near(1500, '[power=substation][substation!="minor_distribution"]')
      + near(2000, "[man_made=works]")
      + near(800, '[man_made~"^(mast|tower|chimney|communications_tower)$"]')
      + near(500, '[highway~"^(motorway|trunk|primary)$"]', "way")
      + near(500, "[railway=rail]", "way")
      + near(1000, "[leisure=stadium]")
      + near(150, '[landuse~"^(residential|commercial|industrial|retail|recreation_ground)$"]', "wr")
      + `);out geom(${box});`
      + `is_in(${at})->.a;(area.a[landuse~"^(military|cemetery|residential|commercial|industrial|retail)$"];`
      + 'area.a[military];area.a[aeroway=aerodrome];area.a[boundary~"^(protected_area|national_park)$"];'
      + "area.a[leisure=nature_reserve];);out tags;";
  }

  /* Ciary prvku; orezane body (null) ciaru rozdelia. */
  function linesOf(element) {
    if (element.type === "node") return [[[element.lat, element.lon]]];
    const lines = [];
    const add = (points) => {
      let line = [];
      (points || []).forEach((p) => {
        if (p) line.push([p.lat, p.lon]);
        else if (line.length) { lines.push(line); line = []; }
      });
      if (line.length) lines.push(line);
    };
    if (element.type === "way") add(element.geometry);
    else (element.members || []).forEach((m) => add(m.geometry || (m.lat !== undefined ? [m] : [])));
    return lines;
  }

  /* Lezi bod vnutri plochy? Pocita priesecniky so vsetkymi usekmi, takze zvladne aj plochu z viacerych casti. */
  function inside(lat, lon, lines) {
    const ends = new Map();
    let odd = false;
    lines.forEach((line) => {
      if (line.length < 2) return;
      [line[0], line[line.length - 1]].forEach((p) => ends.set(String(p), (ends.get(String(p)) || 0) + 1));
      for (let i = 0; i + 1 < line.length; i++) {
        const [a, b] = [line[i], line[i + 1]];
        if ((a[0] > lat) !== (b[0] > lat) && lon < a[1] + (lat - a[0]) / (b[0] - a[0]) * (b[1] - a[1])) odd = !odd;
      }
    });
    return odd && ends.size > 0 && [...ends.values()].every((count) => count % 2 === 0);   // iba uzavrete obrysy
  }

  function nearest(lat, lon, lines) {
    return lines.reduce((best, line) => {
      let found;
      if (line.length === 1) {
        found = { metres: Lookup.distance(lat, lon, line[0][0], line[0][1]), point: line[0] };
      } else found = Lookup.nearestOnLine(lat, lon, line);
      return found && (!best || found.metres < best.metres) ? found : best;
    }, null);
  }

  const AREA_TYPES = ["airfield", "military", "protected", "water", "cemetery", "school", "hospital", "prison",
    "energy", "crowd", "built"];
  const HARD = ["military", "protected", "prison"];     // vnutri nich je to obmedzenie, nie iba upozornenie

  function fromElements(elements, lat, lon) {
    const found = [];
    const areas = elements.filter((e) => e.type === "area" && e.tags);
    elements.forEach((element) => {
      if (element.type === "area" || !element.tags) return;
      const type = typeOf(element.tags);
      if (!type) return;
      const lines = linesOf(element);
      const close = nearest(lat, lon, lines);
      if (!close) return;
      const within = AREA_TYPES.includes(type) && inside(lat, lon, lines);
      found.push({ type, code: element.tags.icao, name: element.tags["name:sk"] || element.tags.name || "", inside: within,
        metres: within ? 0 : close.metres, lat: close.point[0], lon: close.point[1], lines });
    });
    areas.forEach((area) => {
      const type = typeOf(area.tags);
      if (!type) return;
      const name = area.tags["name:sk"] || area.tags.name || "";
      const same = found.find((f) => f.type === type && f.name === name);
      if (same) Object.assign(same, { inside: true, metres: 0 });
      else found.push({ type, code: area.tags.icao, name, inside: true, metres: 0, lat, lon, lines: [] });
    });

    const counts = {};
    const seen = new Set();
    return found.sort((a, b) => a.metres - b.metres).filter((f) => {
      // letisko zo zoznamu hore sa nevypisuje druhy raz
      if ((f.type === "airfield" || f.type === "heliport")
        && AIRPORTS.some((a) => a.code === f.code || Lookup.distance(a.lat, a.lon, f.lat, f.lon) < 1500)) return false;
      const key = `${f.type}|${f.name}`;
      if (f.name && seen.has(key)) return false;
      seen.add(key);
      counts[f.type] = (counts[f.type] || 0) + 1;
      return counts[f.type] <= TYPES[f.type][2];
    }).map((f) => {
      const [label, advice] = TYPES[f.type];
      const hard = (f.inside && HARD.includes(f.type)) || (f.type === "line" && f.metres < 60);
      return { ...f, level: hard ? "stop" : "warn", title: f.name ? `${label}: ${f.name}` : label, text: advice,
        lines: thin(f.lines) };
    });
  }

  /* Zriedi ciary, aby sa dali odlozit v telefone. */
  function thin(lines) {
    const total = lines.reduce((sum, line) => sum + line.length, 0);
    const step = Math.max(1, Math.ceil(total / 250));
    return lines.map((line) => line.filter((p, i) => i % step === 0 || i === line.length - 1));
  }

  function airports(lat, lon, radius) {
    return AIRPORTS.flatMap((a) => {
      const metres = Lookup.distance(lat, lon, a.lat, a.lon);
      const zone = a.military ? 5600 : 5000;
      if (metres > Math.max(15000, zone + radius)) return [];
      const rule = a.military
        ? "Vojenské letisko: osobitné zóny MO SR, žiadosť aj 20 pracovných dní vopred."
        : "Riadený okrsok: do 5 km oznámenie najmenej 24 h vopred a telefonát 15 min pred štartom.";
      const ban = a.code === "LZIB" ? " Pri Bratislave bol od 6. 12. 2025 vyhlásený aj zákaz do 5 km a 500 m "
        + "(od 31. 3. 2026 údajne upravený). Over aktuálny stav." : "";
      let title = `${a.name}: ${Lookup.formatDistance(metres)}`;
      if (metres <= zone) title = `Štart v pásme letiska! ${title}`;
      else if (metres - zone <= radius) title = `Okruh doletu zasahuje k letisku. ${title}`;
      return [{ type: "airport", level: metres <= zone ? "stop" : "warn", title, text: rule + ban,
        inside: metres <= zone, metres, lat: a.lat, lon: a.lon, circle: zone, lines: [] }];
    });
  }

  /* Rizikove miesta. Chyba servera sa nezamlci: vrati sa v errors. */
  async function hazards(lat, lon, radius) {
    const items = airports(lat, lon, radius);
    const errors = [];
    const data = query(lat, lon, radius);
    let failure = null;
    for (const server of OVERPASS) {
      try {
        const answer = await Lookup.getJson(`${server}?${new URLSearchParams({ data })}`, 30000);
        if (answer.remark) throw new Error("server je preťažený");
        items.push(...fromElements(answer.elements || [], lat, lon));
        failure = null;
        break;
      } catch (error) {
        failure = error;
      }
    }
    if (failure) {
      errors.push(`Objekty z mapy (cintoríny, školy, vedenia, chránené územia a iné) som neskontroloval: ${failure.message}.`);
    }
    items.sort((a, b) => Number(b.level === "stop") - Number(a.level === "stop") || a.metres - b.metres);
    return { items, errors };
  }

  /* ---------- otazka pre AI ---------- */
  // iba to, co sa tyka letu: zony zo zoznamu letisk a z mapy
  const ZONES = ["airport", "airfield", "heliport", "military", "prison", "protected"];

  const INSTRUCTIONS = `TVOJA ÚLOHA
Si rýchly poradca pilota drona pred štartom. Odpovedz čo najrýchlejšie a krátko.

AKO PRACOVAŤ
1. Rieš iba počasie od času štartu na 3 hodiny dopredu a bezletové zóny v okolí. O ničom inom nepíš: terén, vodu, rybárske a ochranárske pravidlá, zvieratá, kliešte, cesty, vedenia, mobilný signál, najbližšiu pomoc ani doklady nerieš.
2. Hodnoty z appky nižšie znova nehľadaj, použi ich.
3. Na webe hľadaj najviac 3-krát: METAR a TAF najbližšieho letiska (výška základne oblačnosti, viditeľnosť, javy), bezletové zóny z oficiálneho zdroja a to, čo v údajoch appky chýba. Ak na webe hľadať nevieš, napíš to hneď pod verdiktom.
4. Čo nenájdeš hneď, označ NEOVERENÉ a ďalej nehľadaj. Nič si nevymýšľaj.
5. Nikdy netvrď, že sa smie lietať, ak to nevyplýva z oficiálneho zdroja. Rozhodnutie o štarte je na pilotovi. Neraď, ako obmedzenie obísť.

TVAR ODPOVEDE (po slovensky, bez úvodu a bez dlhých vysvetlení)
Prvý riadok je verdikt, presne jeden z týchto:
VERDIKT: NEODPORÚČAM ŠTARTOVAŤ
VERDIKT: NAJPRV OVER A VYBAV
VERDIKT: NENAŠIEL SOM PREKÁŽKU (nie je to povolenie)
Potom iba:
POČASIE: tabuľka po hodinách (obloha, teplota, rosný bod, vietor pri zemi a vo výške, nárazy, smer, pravdepodobnosť zrážok, oblačnosť a výška jej základne, viditeľnosť).
SLNKO: východ, poludnie, západ.
GPS: Kp index, viditeľné a zamknuté satelity (bez spoľahlivého zdroja napíš NEOVERENÉ, skontrolujem ich v appke drona).
BEZLETOVÉ ZÓNY V OKOLÍ: počet, názvy, vzdialenosť a jedna veta o podmienkach.
VAROVANIA: najviac 3, iba k počasiu a zónam.
ZDROJE: odkaz a dátum.
Na úplný koniec daj blok kódu, ktorý si appka zakreslí do mapy, iba so zónami a najviac 6 riadkov. Jeden riadok = jedno miesto:
ZAKAZ | šírka | dĺžka | polomer v metroch | názov | krátky dôvod
POZOR | šírka | dĺžka | polomer v metroch | názov | krátky dôvod
ZAKAZ použi pre zákaz alebo obmedzenie letu, POZOR pre iné upozornenie k zóne. Súradnice píš s desatinnou bodkou, napríklad:
\`\`\`
#MAPA
ZAKAZ | 48.00000 | 17.00000 | 500 | príklad názvu | príklad dôvodu
#KONIEC
\`\`\`
Riadok s príkladom do svojej odpovede nedávaj. Súradnice si nevymýšľaj: uveď iba miesta, ktorých polohu poznáš zo zdroja.`;

  function prompt({ now, planned, until, place, height, drone, weather: sky_, risks, checked, errors }) {
    const lines = [INSTRUCTIONS, "", "MÔJ LET",
      `Teraz je ${now}. Zaujíma ma čas od ${planned} do ${until}.`,
      `Miesto štartu: GPS ${place.lat.toFixed(6)}, ${place.lon.toFixed(6)}`
        + `${place.town ? `, pri obci ${place.town}` : ""}.`,
      `Plánovaná výška najviac ${height} m nad zemou.`, drone];
    if (sky_ && sky_.table) {
      lines.push("", `POČASIE Z APPKY (Open-Meteo), stĺpce: ${sky_.table.heads.join(" | ")}`,
        ...sky_.table.rows.map(([label, ...values]) => `- ${label}: ${values.join(" | ")}`),
        `Slnko: ${sky_.sun || "nezistené"}.`, `Kp index (NOAA), najvyšší v tomto čase: ${sky_.kp}.`,
        ...sky_.issues.map((i) => `- upozornenie appky: ${i.text}`));
    } else lines.push("", "POČASIE: appka ho nemá, zisti ho sám.");
    lines.push("", "ZÓNY PODĽA APPKY (zoznam letísk SR a OpenStreetMap)");
    const zones = (risks || []).filter((r) => ZONES.includes(r.type)).slice(0, 8);
    if (!zones.length) lines.push("- appka žiadne nevypísala; neznamená to, že tam nie sú");
    else {
      lines.push(...zones.map((r) => `- ${r.title} (${r.inside ? "štart je v tomto pásme alebo vnútri"
        : `${Lookup.formatDistance(r.metres)} od štartu`}) [${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}]`));
    }
    if (!checked) lines.push("- appka mapu okolia neskontrolovala celú, zóny over sám");
    (errors || []).forEach((e) => lines.push(`- POZOR: ${e}`));
    return lines.join("\n");
  }

  /* Z odpovede AI vyberie verdikt a riadky ZAKAZ / POZOR. */
  function parse(text, lat, lon) {
    const items = [];
    let verdict = "";
    let skipped = 0;
    String(text).split(/\r?\n/).forEach((raw) => {
      const line = raw.replace(/[*`>]/g, "").trim().replace(/^[-•|]\s*/, "").replace(/\s*\|$/, "");
      if (!verdict && /^#*\s*VERDIKT\s*:/i.test(line)) verdict = line.replace(/^#*\s*/, "").slice(0, 160);
      const parts = line.split("|").map((p) => p.trim());
      const kind = /^(ZAKAZ|ZÁKAZ|POZOR)$/i.exec(parts[0] || "");
      if (!kind || parts.length < 5) return;
      const number = (value) => Number(String(value).replace(",", ".").replace(/[^\d.\-]/g, "") || NaN);
      const [at, lng] = [number(parts[1]), number(parts[2])];
      if (!(Math.abs(at) <= 90 && Math.abs(lng) <= 180) || Lookup.distance(lat, lon, at, lng) > 60000
        || /príklad/i.test(parts[4])) {
        skipped += 1;
        return;
      }
      const size = number(String(parts[3]).replace(/\s|km|m/g, "")) * (/km/i.test(parts[3]) ? 1000 : 1);
      const stop = kind[1].toUpperCase() !== "POZOR";
      const metres = Lookup.distance(lat, lon, at, lng);
      const circle = Math.min(20000, Math.max(20, size || 100));
      if (items.length < 60) {
        items.push({ type: "ai", level: stop ? "stop" : "warn", title: String(parts[4]).slice(0, 120),
          text: parts.slice(5).join(" ").slice(0, 240), lat: at, lon: lng, circle, metres,
          inside: metres <= circle, lines: [] });
      }
    });
    return { items, verdict, skipped };
  }

  return { AIRPORTS, HOURS, subcategory, documents, weather, kpList, assess, airports, hazards, prompt, parse,
    stamp };
})();
