// Kontrola pred letom: pocasie, rizikove miesta v okoli, doklady pilota, otazka pre AI a citanie jej odpovede.
// Iba radi; rozhodnutie je vzdy na pilotovi. Zony a farby riesi airspace.js.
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
    "wind_speed_120m", "wind_direction_80m", "wind_direction_120m", "dew_point_2m", "cloud_cover"];
  const CURRENT = ["temperature_2m", "relative_humidity_2m", "precipitation", "weather_code", "wind_speed_10m",
    "wind_direction_10m", "wind_gusts_10m", "dew_point_2m", "cloud_cover"];

  const SKY_NEAR = 500;                       // m: predpoved je pre tak blizke miesta rovnaka
  const SKY_FRESH = 15 * 60000;
  const recent = [];                          // posledne predpovede: {lat, lon, promise, data}

  async function download(lat, lon) {
    const query = new URLSearchParams({ latitude: lat.toFixed(5), longitude: lon.toFixed(5),
      current: CURRENT.join(","), hourly: HOURLY.join(","), daily: "sunrise,sunset", wind_speed_unit: "kmh",
      timezone: "auto", forecast_days: "3" });
    const data = await Lookup.getJson(`https://api.open-meteo.com/v1/forecast?${query}`, 15000);
    if (!data.hourly || !data.current) throw new Error("server neposlal údaje o počasí");
    data.fetched = Date.now();
    return data;
  }

  /* Predpoved pre miesto. Sprievodca aj vietor v mape sa delia o tu istu; force stiahne novu. */
  function weather(lat, lon, force) {
    const index = recent.findIndex((r) => Lookup.distance(r.lat, r.lon, lat, lon) <= SKY_NEAR);
    const old = recent[index];
    if (old && (!old.data || (!force && Date.now() - old.data.fetched < SKY_FRESH))) return old.promise;
    if (old) recent.splice(index, 1);
    const entry = { lat, lon, data: null };
    entry.promise = download(lat, lon).then((data) => {
      entry.data = data;
      return data;
    }, (error) => {
      const at = recent.indexOf(entry);         // chyba sa nepamata, dalsi pokus ide znova na server
      if (at >= 0) recent.splice(at, 1);
      throw error;
    });
    recent.unshift(entry);
    recent.splice(8);
    return entry.promise;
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
  const REUSE = 50;                       // m: pri takom posune este plati to iste stiahnute okolie
  const EXTRA = REUSE + 10;               // o tolko sirsie sa hlada, aby po posune nic nechybalo
  const KEEP_AREA = 7 * 86400000;         // ulozene okolie plati najviac 7 dni, ako uradne zony
  const PLACES = 12;                      // kolko miest sa pamata

  // iba dolezite objekty; farbu im podla vzdialenosti a podkategorie prideli Airspace.rate
  // typ: [nazov, rada, kolko najblizsich vypisat]
  const TYPES = {
    airfield: ["Letisko alebo letisková plocha", "Lietadlá v malej výške. Over ATZ a dohodu s prevádzkovateľom.", 4],
    heliport: ["Heliport", "Vrtuľníky môžu priletieť nízko a bez varovania. Pri priblížení okamžite klesaj a pristaň.", 4],
    military: ["Vojenský objekt alebo priestor", "Prelet a snímanie bývajú zakázané. Over zóny MO SR.", 4],
    protected: ["Chránené územie", "Over stupeň ochrany; nízky let môže vyžadovať súhlas ochrany prírody. Neruš zver.", 6],
    prison: ["Väznica", "Prelet býva zakázaný. Nelietaj bez overenia.", 2],
    line: ["Elektrické vedenie", "Náraz do drôtu a rušenie kompasu. Drž veľký odstup.", 2],
    tower: ["Vysoká prekážka (stožiar, veža, komín)", "Nastav návrat domov nad jej výšku. Pri anténach rušenie signálu.", 3],
    crowd: ["Štadión", "Let nad zhromaždením ľudí je zakázaný.", 2],
    built: ["Zastavané alebo rekreačné územie", "Cudzí ľudia a súkromie. Dodrž odstup pre svoju podkategóriu.", 1],
    house: ["Budova", "Over, či je obývaná. V A3 treba 150 m od obytných budov a areálov.", 1],
  };

  function typeOf(t) {
    if (t.aeroway === "aerodrome") return "airfield";
    if (t.aeroway === "heliport" || t.aeroway === "helipad") return "heliport";
    if (t.landuse === "military" || /^(airfield|barracks|base|danger_area|range|training_area)$/.test(t.military || "")) {
      return "military";
    }
    if (t.boundary === "protected_area" || t.boundary === "national_park" || t.leisure === "nature_reserve") {
      return t.protect_class === "12" ? "" : "protected";          // ochrana vod sa letu netyka
    }
    if (t.amenity === "prison") return "prison";
    if (t.power === "line") return "line";
    if (/^(mast|tower|chimney|communications_tower)$/.test(t.man_made || "")) return "tower";
    if (t.leisure === "stadium") return "crowd";
    if (/^(residential|commercial|industrial|retail|recreation_ground)$/.test(t.landuse || "")
      || /^(park|pitch|playground|golf_course|sports_centre)$/.test(t.leisure || "")) return "built";
    return t.building ? "house" : "";
  }

  function query(lat, lon, radius) {
    const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
    const near = (metres, filter, kind = "nwr") => `${kind}(around:${metres + EXTRA},${at})${filter};`;
    const dy = (radius + 1000) / 110540;
    const dx = (radius + 1000) / (111320 * Math.cos(lat * Math.PI / 180));
    const box = [lat - dy, lon - dx, lat + dy, lon + dx].map((n) => n.toFixed(5)).join(",");
    return "[out:json][timeout:25];("
      + near(Math.max(radius, 8000), '[aeroway~"^(aerodrome|heliport|helipad)$"]')
      + near(radius, "[landuse=military]")
      + near(radius, '[military~"^(airfield|barracks|base|danger_area|range|training_area)$"]')
      + near(radius, '[boundary~"^(protected_area|national_park)$"]', "wr")
      + near(radius, "[leisure=nature_reserve]", "wr")
      + near(3000, "[amenity=prison]")
      + near(200, "[power=line]", "way")
      + near(300, '[man_made~"^(mast|tower|chimney|communications_tower)$"]')
      + near(1000, "[leisure=stadium]")
      + near(150, '[landuse~"^(residential|commercial|industrial|retail|recreation_ground)$"]', "wr")
      + near(150, '[leisure~"^(park|pitch|playground|golf_course|sports_centre)$"]', "wr")
      + near(150, "[building]", "way")
      + near(Airspace.BORDER, "[boundary=administrative][admin_level=2]", "way")
      + `);out geom(${box});`
      + `is_in(${at})->.a;(area.a[landuse~"^(military|residential|commercial|industrial|retail)$"];`
      + 'area.a[military];area.a[aeroway=aerodrome];area.a[boundary~"^(protected_area|national_park)$"];'
      + 'area.a[leisure=nature_reserve];area.a["ISO3166-1"="SK"];);out tags;';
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

  const AREA_TYPES = ["airfield", "military", "protected", "prison", "crowd", "built", "house"];

  /* moved = o kolko metrov je miesto dalej od bodu, pre ktory sa okolie stahovalo */
  function fromElements(elements, lat, lon, moved = 0) {
    const found = [];
    const areas = elements.filter((e) => e.type === "area" && e.tags);
    elements.forEach((element) => {
      if (element.type === "area" || !element.tags) return;
      const type = typeOf(element.tags);
      if (!type) return;
      const lines = linesOf(element);
      const close = nearest(lat, lon, lines);
      if (!close) return;
      // po posune sa pri samej hranici plochy rata radsej s tym, ze start je vnutri
      const within = AREA_TYPES.includes(type) && (inside(lat, lon, lines) || (moved > 1 && close.metres <= moved + 5));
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
      // letisko zo zoznamu hore pokryvaju uradne zony alebo nahradny zoznam
      if ((f.type === "airfield" || f.type === "heliport")
        && AIRPORTS.some((a) => a.code === f.code || Lookup.distance(a.lat, a.lon, f.lat, f.lon) < 1500)) return false;
      const key = `${f.type}|${f.name}`;
      if (f.name && seen.has(key)) return false;
      seen.add(key);
      counts[f.type] = (counts[f.type] || 0) + 1;
      return counts[f.type] <= TYPES[f.type][2];
    }).map((f) => {
      const [label, advice] = TYPES[f.type];
      return { ...f, title: f.name ? `${label}: ${f.name}` : label, text: advice, lines: thin(f.lines) };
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
      let title = `${a.name}: ${Lookup.formatDistance(metres)}`;
      if (metres <= zone) title = `Štart v pásme letiska! ${title}`;
      else if (metres - zone <= radius) title = `Okruh doletu zasahuje k letisku. ${title}`;
      return [{ type: "airport", title, text: rule,
        inside: metres <= zone, metres, lat: a.lat, lon: a.lon, circle: zone, lines: [] }];
    });
  }

  /* Stiahnute prvky z mapy prepocitane pre miesto startu. source = {lat, lon, elements} alebo null, ked
     okolie este nemame. Letiska zo zoznamu sa pridaju iba vtedy, ked uradne zony chybaju. */
  function read(source, lat, lon, radius) {
    const items = Airspace.zones().length ? [] : airports(lat, lon, radius);
    let country = "";
    let border = false;
    if (source) {
      const { elements } = source;
      items.push(...fromElements(elements, lat, lon, Lookup.distance(source.lat, source.lon, lat, lon)));
      country = elements.some((e) => e.type === "area" && e.tags && e.tags["ISO3166-1"] === "SK") ? "SK" : "other";
      border = elements.some((e) => e.type === "way" && e.tags && e.tags.admin_level === "2"
        && e.tags.boundary === "administrative");
    }
    items.sort((a, b) => a.metres - b.metres);
    return { items, country, border };
  }

  const usable = (entry) => Date.now() - entry.time < KEEP_AREA;
  const sameSpot = (entry, lat, lon) => Lookup.distance(entry.lat, entry.lon, lat, lon) <= REUSE;

  /* Ulozene okolie pre toto miesto {lat, lon, radius, time, elements} alebo null. */
  async function savedSurroundings(lat, lon, radius) {
    const list = (await Store.saved("okolie1")) || [];
    return list.filter((e) => usable(e) && e.radius >= radius - 500 && sameSpot(e, lat, lon))
      .sort((a, b) => b.time - a.time)[0] || null;
  }

  let saving = Promise.resolve();

  function keep(entry) {
    saving = saving.then(async () => {
      const list = ((await Store.saved("okolie1")) || [])
        .filter((e) => usable(e) && !(sameSpot(e, entry.lat, entry.lon) && e.radius <= entry.radius));
      await Store.save("okolie1", [entry, ...list].slice(0, PLACES));
    }).catch(() => {});
  }

  /* Stiahne okolie miesta. Pri chybe oboch serverov vyhodi vynimku. */
  async function fetchSurroundings(lat, lon, radius, signal) {
    const answer = await Lookup.overpass(query(lat, lon, radius), { signal });
    const entry = { lat, lon, radius, time: Date.now(), elements: answer.elements || [] };
    keep(entry);
    return entry;
  }

  /* ---------- otazka pre AI ---------- */
  const INSTRUCTIONS = `Si rýchly poradca pilota drona. Odpovedz hneď. Nehľadaj na webe, nepoužívaj nástroje ani zoznam úloh. Nič neoveruj ani nedohľadávaj. Použi iba údaje z appky nižšie. Nič si nevymýšľaj. Ak údaj chýba, napíš "chýba".

Farby: ČERVENÁ = zákaz alebo len s povolením. ZELENÁ = povolené za bežných pravidiel. ORANŽOVÁ = neisté. Verdikt appky smieš iba sprísniť, nikdy uvoľniť. Ak si nie si istý, napíš NEISTÉ.

Odpovedz po slovensky presne týmito 5 riadkami, bez úvodu, tabuliek, zdrojov a vysvetlení:

VERDIKT: ZAKÁZANÉ / NEISTÉ, NAJPRV OVER / POVOLENÉ ZA BEŽNÝCH PRAVIDIEL
POČASIE 3 h: obloha, teplota, zrážky, viditeľnosť
VIETOR: pri zemi, vo výške, nárazy, smer
ZÓNY: úradné zóny a rizikové miesta z údajov (NOTAM neoverený)
POZOR: jedna najdôležitejšia vec pred štartom`;

  /* verdict = vysledok Airspace.verdict alebo null, ked kontrola este nebezala; zonesText = stav uradnych zon */
  /* pending = okolie sa este zistuje na pozadi */
  function prompt({ now, planned, until, place, height, drone, weather: sky_, verdict, pending, zonesText, errors }) {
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
    } else lines.push("", "POČASIE: chýba. Bez počasia nepíš, že je let povolený.");
    lines.push("", "ZÓNY A MIESTO PODĽA APPKY", zonesText);
    if (!verdict) {
      lines.push("VERDIKT APPKY: ORANŽOVÁ, kontrola okolia ešte neprebehla. Napíš to v riadku ZÓNY.");
    } else {
      lines.push(`VERDIKT APPKY: ${verdict.title}`);
      if (pending) {
        lines.push("OKOLIE NA MAPE: appka ho ešte nemá. V riadku ZÓNY to napíš a nepíš, že je let povolený.");
      }
      verdict.red.slice(0, 8).forEach((r) => lines.push(`- červená: ${r.title}. ${r.text}`.slice(0, 300)));
      verdict.orange.slice(0, 8).forEach((r) => lines.push(`- oranžová: ${r.title}. ${r.text}`.slice(0, 300)));
      if (!verdict.red.length && !verdict.orange.length) {
        lines.push("- v úradných zónach ani v mapových údajoch pri štarte nič nebráni");
      }
    }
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
      const metres = Lookup.distance(lat, lon, at, lng);
      const circle = Math.min(20000, Math.max(20, size || 100));
      if (items.length < 60) {
        items.push({ type: "ai", level: "warn", title: String(parts[4]).slice(0, 120),
          text: parts.slice(5).join(" ").slice(0, 240), lat: at, lon: lng, circle, metres,
          inside: metres <= circle, lines: [] });
      }
    });
    return { items, verdict, skipped };
  }

  return { AIRPORTS, HOURS, REUSE, subcategory, documents, weather, kpList, assess, airports, read, savedSurroundings,
    fetchSurroundings, prompt, parse, stamp };
})();
