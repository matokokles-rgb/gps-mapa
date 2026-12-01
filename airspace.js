// Uradne zony pre drony (Dopravny urad SR) a pravidla troch farieb: cervena, oranzova, zelena.
// Cervena = zakaz alebo len s povolenim. Zelena = iba ked su vsetky udaje overene. Vsetko ostatne je oranzove.
// Iba pocita, nic nekresli.
"use strict";

const Airspace = (() => {
  const SOURCE = "zony_sk.json";    // pripravuje ho tools/zony.py z uradneho KML
  const STALE_DAYS = 7;             // po tolkych dnoch bez overenia sa zelena nezobrazi
  const MARGIN = 50;                // m: tesne za hranicou zony je to este oranzove
  const BORDER = 500;               // m: pas okolo statnej hranice
  const HOURS = 3;                  // cas letu, ktory sa posudzuje
  const OPEN_MAX = 120;             // m nad zemou v otvorenej kategorii
  const RANK = { green: 0, orange: 1, red: 2 };

  let data = null;
  let problem = "";
  let pending = null;
  let loadedAt = 0;

  /* ---------- udaje ---------- */
  function use(json) {
    if (!json || !Array.isArray(json.zones) || json.zones.length < 20) throw new Error("súbor so zónami je neúplný");
    data = json;
    problem = "";
    loadedAt = Date.now();
  }

  /* Nacita zony; kazdu hodinu skusi, ci nie su novsie. Pri chybe ostanu posledne dobre. */
  function load(force) {
    if (pending) return pending;
    if (data && !force && Date.now() - loadedAt < 3600000) return Promise.resolve(true);
    pending = fetch(SOURCE, { cache: "no-cache" })
      .then((response) => {
        if (!response.ok) throw new Error(`server odpovedal chybou ${response.status}`);
        return response.json();
      })
      .then(use)
      .catch((error) => { problem = error.message; })
      .then(() => { pending = null; return Boolean(data); });
    return pending;
  }

  const date = (text) => {
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? "neznámeho dňa" : `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
  };

  /* Su udaje cerstve? ok = false znamena, ze zelena sa nesmie zobrazit. */
  function status(now = Date.now()) {
    if (!data) {
      if (pending) return { ok: false, text: "Načítavam úradné zóny…" };
      return { ok: false, text: `Úradné zóny nemám${problem ? ` (${problem})` : ""}. Over ich ručne.` };
    }
    const days = (now - Date.parse(data.checked)) / 86400000;
    const info = `Úradné zóny Dopravného úradu zo súboru k ${date(data.sourceDate)}, overené ${date(data.checked)}.`;
    if (!(days >= -2 && days <= STALE_DAYS)) {
      return { ok: false, text: `${info} Sú staršie než ${STALE_DAYS} dní, over ich ručne.` };
    }
    return { ok: true, text: info };
  }

  const zones = () => (data ? data.zones : []);

  /* ---------- zona v case a vo vyske ---------- */
  function height(value) {
    const n = Number(String(value === undefined || value === null ? "" : value).replace(",", ".").trim() || NaN);
    return Number.isFinite(n) && n > 0 ? n : OPEN_MAX;       // nevyplnena vyska = najvyssia mozna
  }

  /* "red" / "orange" / "" (zony sa tento let netyka). options = {height, from} */
  function active(zone, options) {
    if (zone.low >= height(options.height)) return "";
    const valid = zone.valid || { type: "unknown" };
    if (valid.type === "always") return "red";
    if (valid.type === "range") {
      const from = Number(options.from) || Date.now();
      const start = Date.parse(valid.from);
      const end = Date.parse(valid.to);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return "orange";
      return start < from + HOURS * 3600000 && end > from ? "red" : "";
    }
    return "orange";                                          // prevadzkove hodiny alebo nejasna platnost
  }

  /* ---------- geometria ---------- */
  function inRing(lat, lon, ring) {
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = [ring[i], ring[j]];
      if ((a[0] > lat) !== (b[0] > lat) && lon < a[1] + (lat - a[0]) / (b[0] - a[0]) * (b[1] - a[1])) odd = !odd;
    }
    return odd;
  }

  function ringDistance(lat, lon, ring) {
    const wide = 111320 * Math.cos(lat * Math.PI / 180);
    let best = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[j][1] - lon) * wide;
      const ay = (ring[j][0] - lat) * 110540;
      const dx = (ring[i][1] - lon) * wide - ax;
      const dy = (ring[i][0] - lat) * 110540 - ay;
      const length = dx * dx + dy * dy;
      const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return best;
  }

  function nearBox(box, lat, lon, metres) {
    const high = metres / 110540;
    const wide = metres / (111320 * Math.cos(lat * Math.PI / 180));
    return lat >= box[0] - high && lat <= box[2] + high && lon >= box[1] - wide && lon <= box[3] + wide;
  }

  /* {inside, metres} bodu voci zone; shapes = [[obrys, diera, ...], ...] */
  function relation(zone, lat, lon) {
    const inside = zone.shapes.some(([outer, ...holes]) =>
      inRing(lat, lon, outer) && !holes.some((hole) => inRing(lat, lon, hole)));
    if (inside) return { inside, metres: 0 };
    return { inside, metres: Math.min(...zone.shapes.flatMap((s) => s.map((ring) => ringDistance(lat, lon, ring)))) };
  }

  /* Zony, ktore sa tykaju bodu: vnutri v ich farbe, tesne vedla oranzovo. */
  function at(lat, lon, options) {
    return zones().flatMap((zone) => {
      if (!nearBox(zone.box, lat, lon, MARGIN)) return [];
      const color = active(zone, options);
      if (!color) return [];
      const where = relation(zone, lat, lon);
      if (where.inside) return [{ zone, color, ...where }];
      return where.metres <= MARGIN ? [{ zone, color: "orange", ...where }] : [];
    }).sort((a, b) => RANK[b.color] - RANK[a.color] || Number(b.zone.ban) - Number(a.zone.ban));
  }

  /* Ostatne zony v dosahu letu (start v nich nie je), najblizsie prve. */
  function around(lat, lon, radius, options) {
    return zones().flatMap((zone) => {
      if (!nearBox(zone.box, lat, lon, radius)) return [];
      const color = active(zone, options);
      if (!color) return [];
      const where = relation(zone, lat, lon);
      return !where.inside && where.metres > MARGIN && where.metres <= radius ? [{ zone, color, ...where }] : [];
    }).sort((a, b) => a.metres - b.metres);
  }

  /* ---------- objekty z mapy ---------- */
  // sub: "A1", "A2", "A3" alebo "" (neznama, pouzije sa najprisnejsi odstup)
  // vysledok: "stop" = cervena, "warn" = oranzova, "info" = iba vypisat, "" = nezaujima nas
  function rate(item, sub) {
    const near = (metres) => Boolean(item.inside) || item.metres <= metres;
    const careful = (metres) => (near(metres) ? "warn" : "info");
    switch (item.type) {
      case "built": return near(150) ? { A3: "stop", A1: "", A2: "" }[sub] ?? "warn" : "";
      case "house": return (sub === "A3" || !sub) && near(150) ? "warn" : "";
      case "airfield": return careful(5500);
      case "heliport": return careful(500);
      case "military": return careful(100);
      case "protected": return item.inside ? "warn" : "info";
      case "prison": return careful(150);
      case "airport": return item.inside ? "stop" : "info";      // nahradny zoznam, ked nie su uradne zony
      case "line": return near(200) ? "info" : "";
      case "tower": return near(300) ? "info" : "";
      case "crowd": return "info";
      case "ai": return "warn";
      default: return "";
    }
  }

  /* ---------- verdikt pre miesto startu ---------- */
  function describe(hit) {
    const { zone } = hit;
    const layer = `${zone.height}`;
    const kind = zone.ban ? "Zakázaná zóna" : "Zóna s povolením";
    let text = zone.text || "";
    if (zone.valid && zone.valid.type === "hours") text = `Platí: ${zone.valid.text}. ${text}`;
    if (zone.valid && zone.valid.type === "unknown") text = `Platnosť si over. ${text}`;
    if (!hit.inside) text = `Hranica je asi ${Math.round(hit.metres)} m od štartu. ${text}`;
    return { title: `${kind} ${zone.id} ${zone.name === zone.id ? "" : zone.name} (${layer})`.replace("  ", " "),
      text: text.slice(0, 400), ban: zone.ban };
  }

  /* input = {hits, items, sub, height, status, mapOk, country, border}
     items uz maju level z rate(). country = "SK" / "other" / "". */
  function verdict(input) {
    const red = [];
    const orange = [];
    const add = (list, title, text = "", ban = false, item = null) => list.push({ title, text, ban, item });
    if (height(input.height) > OPEN_MAX) {
      add(red, `Výška nad ${OPEN_MAX} m`, "V otvorenej kategórii sa lieta najviac 120 m nad zemou.", true);
    }
    (input.hits || []).forEach((hit) => (hit.color === "red" ? red : orange).push(describe(hit)));
    (input.items || []).forEach((item) => {
      if (item.level === "stop") {
        add(red, item.title, item.type === "built" ? "V podkategórii A3 musíš byť aspoň 150 m od zástavby." : item.text,
          item.type === "built", item);
      } else if (item.level === "warn") add(orange, item.title, item.text, false, item);
    });
    const state = input.status || status();
    if (!state.ok) add(orange, "Úradné zóny nie sú overené", state.text);
    if (!input.mapOk) {
      add(orange, "Okolie na mape nie je skontrolované", "Chýbajú údaje z mapy (signál alebo preťažený server).");
    } else if (input.country !== "SK") {
      add(orange, input.country ? "Miesto nie je na Slovensku" : "Neviem overiť, že si na Slovensku",
        "Appka pozná iba úradné zóny SR.");
    } else if (input.border) {
      add(orange, `Do ${BORDER} m je štátna hranica`, "Za hranicou platia zóny, ktoré appka nepozná.");
    }
    const color = red.length ? "red" : orange.length ? "orange" : "green";
    const title = {
      red: `ČERVENÁ: ${red.some((r) => r.ban) ? "ZÁKAZ" : "LEN S POVOLENÍM"}`,
      orange: "ORANŽOVÁ: NEISTÉ, NAJPRV OVER",
      green: "ZELENÁ: POVOLENÉ ZA BEŽNÝCH PRAVIDIEL",
    }[color];
    return { color, title, red, orange };
  }

  /* Farba z riadka "VERDIKT: ..." od AI; nejasna odpoved je oranzova. */
  function answerColor(line) {
    const text = String(line || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
      .replace(/^.*?VERDIKT\s*:\s*/, "");
    if (!text) return "";
    if (/^(CERVEN|ZAKAZ|NEPOVOL|LEN S POVOL)/.test(text) && !/NEIST/.test(text)) return "red";
    if (/^(ZELEN[A-Z]*\W+)?POVOLEN/.test(text) && !/NEIST|OVER|\//.test(text)) return "green";
    return "orange";
  }

  /* AI smie farbu iba sprisnit, nikdy uvolnit. */
  const worst = (a, b) => (b && RANK[b] > RANK[a] ? b : a);

  /* ---------- statna hranica na mape ---------- */
  /* Stvorceky okolo startu, ktore su s nim spojene bez prekrocenia hranice a maju nacitanu mapu.
     lines = useky statnej hranice, known(lat, lon) = mapa tohto miesta je nacitana. */
  function reach(lat, lon, radius, lines, known, n = 120) {
    const wide = radius / (111320 * Math.cos(lat * Math.PI / 180));
    const high = radius / 110540;
    const south = lat - high;
    const west = lon - wide;
    const stepLat = 2 * high / n;
    const stepLon = 2 * wide / n;
    const blocked = new Uint8Array(n * n);
    const open = new Uint8Array(n * n);
    const margin = Math.max(1, Math.ceil(BORDER / (2 * radius / n)));    // pas okolo hranice v stvorcekoch
    lines.forEach((line) => {
      for (let i = 0; i + 1 < line.length; i++) {
        const [a, b] = [line[i], line[i + 1]];
        if (Math.max(a[0], b[0]) < south - margin * stepLat || Math.min(a[0], b[0]) > lat + high + margin * stepLat
          || Math.max(a[1], b[1]) < west - margin * stepLon || Math.min(a[1], b[1]) > lon + wide + margin * stepLon) {
          continue;
        }
        const parts = Math.ceil(4 * Math.max(Math.abs(b[0] - a[0]) / stepLat, Math.abs(b[1] - a[1]) / stepLon)) + 1;
        for (let k = 0; k <= parts; k++) {
          const row = Math.floor((a[0] + (b[0] - a[0]) * k / parts - south) / stepLat);
          const column = Math.floor((a[1] + (b[1] - a[1]) * k / parts - west) / stepLon);
          for (let r = Math.max(0, row - margin); r <= Math.min(n - 1, row + margin); r++) {
            for (let c = Math.max(0, column - margin); c <= Math.min(n - 1, column + margin); c++) {
              blocked[r * n + c] = 1;
            }
          }
        }
      }
    });
    const queue = [];
    const visit = (r, c) => {
      if (r < 0 || c < 0 || r >= n || c >= n || open[r * n + c] || blocked[r * n + c]) return;
      if (!known(south + (r + 0.5) * stepLat, west + (c + 0.5) * stepLon)) return;
      open[r * n + c] = 1;
      queue.push([r, c]);
    };
    const middle = Math.floor(n / 2);
    visit(middle, middle);
    for (let i = 0; i < queue.length; i++) {
      const [r, c] = queue[i];
      visit(r + 1, c);
      visit(r - 1, c);
      visit(r, c + 1);
      visit(r, c - 1);
    }
    return { n, south, west, stepLat, stepLon, open };
  }

  return { BORDER, OPEN_MAX, use, load, status, zones, height, active, relation, at, around, rate, verdict,
    answerColor, worst, reach };
})();
