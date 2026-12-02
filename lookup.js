// Co je na mieste, najblizsie miesta a rieka. Prenesene z objekty.py, miesta.py a reky.py.
// Z balika sa hlada priamo v telefone. Internet (Nominatim, Wikipedia) iba ked je signal.
"use strict";

const Lookup = (() => {
  const RIVER_REACH = 150;
  const ADDRESS_REACH = 60;
  const ON_LINE = 12;         // do tejto vzdialenosti si tukol priamo na ciaru
  const TILES = "https://tiles.openfreemap.org/planet";
  const TILE_ZOOM = 14;
  const TILE_REACH = 500;     // okolie bodu pre vodne toky z dlazdic (smer toku a sipky)
  const LAKE_REACH = 1500;    // popis s nazvom vodnej plochy moze byt dalej od tuknutia
  const AROUND_WATER = 500;   // voda v okoli, ktora sa ukaze, ked priamo pod tuknutim nie je
  const NEAR_WATER = 30;      // do tejto vzdialenosti od ciary toku si tukol na vodu
  const ON_WATER = 20;        // vodny tok je siroky a ciara v mape je v jeho strede
  // skusaju sa v tomto poradi; ked prvy neodpovie, pride na rad dalsi
  const OVERPASS = ["https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter"];
  const PLACE_RADIUS = 5000;
  const RIVER_RADIUS = 10000;
  const STREAM_RADIUS = 2000;
  const KIND_NAMES = { river: "rieka", stream: "potok", canal: "kanál" };
  const LANGUAGES = [["sk", "slovensky"], ["cs", "česky"], ["sl", "po slovinsky"], ["en", "po anglicky"]];
  const DIRECTIONS = ["sever", "severovýchod", "východ", "juhovýchod",
    "juh", "juhozápad", "západ", "severozápad"];

  /* ---------- geometria ---------- */
  const rad = (degrees) => degrees * Math.PI / 180;

  function distance(lat1, lon1, lat2, lon2) {
    const h = Math.sin(rad(lat2 - lat1) / 2) ** 2
      + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
  }

  function direction(fromLat, fromLon, toLat, toLon) {
    const a = rad(fromLat);
    const b = rad(toLat);
    const d = rad(toLon - fromLon);
    const y = Math.sin(d) * Math.cos(b);
    const x = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d);
    const bearing = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    return DIRECTIONS[Math.floor((bearing + 22.5) / 45) % 8];
  }

  function formatDistance(metres) {
    if (metres < 995) return `${Math.round(metres / 10) * 10} m`;
    return `${(metres / 1000).toFixed(1).replace(".", ",")} km`;
  }
  const metresText = (metres) => metres < 100 ? `${Math.round(metres)} m` : formatDistance(metres);

  /* Vrati {metres, segment, point} pre lomenu ciaru, alebo null. */
  function nearestOnLine(lat, lon, line) {
    const sx = 111320 * Math.cos(rad(lat));
    const sy = 110540;
    let best = null;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i];
      const b = line[i + 1];
      const ax = (a[1] - lon) * sx;
      const ay = (a[0] - lat) * sy;
      const dx = (b[1] - lon) * sx - ax;
      const dy = (b[0] - lat) * sy - ay;
      const length = dx * dx + dy * dy;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length));
      const metres = Math.hypot(ax + t * dx, ay + t * dy);
      if (!best || metres < best.metres) {
        best = { metres, segment: i, point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] };
      }
    }
    return best;
  }

  const toLines = (lat, lon, lines) => lines.reduce((best, line) => {
    const found = nearestOnLine(lat, lon, line);
    return found ? Math.min(best, found.metres) : best;
  }, Infinity);

  function insideRings(lat, lon, lines) {
    let inside = false;
    lines.forEach((line) => {
      for (let i = 0; i + 1 < line.length; i++) {
        const [y1, x1] = line[i];
        const [y2, x2] = line[i + 1];
        if ((y1 > lat) !== (y2 > lat) && lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1)) inside = !inside;
      }
    });
    return inside;
  }

  /* ---------- vyklad znaciek ---------- */
  const has = (tags, key) => tags[key] !== undefined && tags[key] !== "no";
  const own = (table, key) => Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

  function classify(tags) {
    let key = T.TYPE_KEYS.find((k) => has(tags, k)) || null;
    if (tags.building === "church" || tags.building === "chapel") key = "building";
    if (tags.natural === "water" && tags.water) key = "water";
    if (key === null) {
      if (has(tags, "bridge")) return { key: "bridge", value: "yes", label: "most", icon: "bridge" };
      return { key: "", value: "", label: "objekt", icon: "info" };
    }
    const value = tags[key];
    let label = own(own(T.TYPES, key) || {}, value);
    if (label === undefined) {
      const name = own(T.KEY_NAMES, key) || key;
      label = value === "yes" ? name : `${name} (${String(value).replace(/_/g, " ")})`;
    }
    if ((key === "highway" || key === "railway") && has(tags, "bridge")) {
      return { key, value, label: `most – ${label}`, icon: "bridge" };
    }
    let icon = "info";
    if (key === "waterway" || key === "water" || ["water", "spring", "waterfall"].includes(value)) icon = "waves";
    else if (value === "bridge") icon = "bridge";
    else if (["highway", "railway", "aeroway", "aerialway"].includes(key)) icon = "route";
    else if (["building", "amenity", "shop", "craft", "office"].includes(key)) icon = "house";
    else if (["natural", "landuse", "leisure"].includes(key)) icon = "tree";
    else if (key === "historic") icon = "star";
    else if (key === "tourism") icon = "pin";
    else if (key === "place") icon = "city";
    return { key, value, label, icon };
  }

  function detailsOf(tags) {
    const rows = [];
    T.DETAILS.forEach(([keys, label, unit]) => {
      const found = keys.find((k) => tags[k]);
      if (!found) return;
      let value = String(tags[found]);
      let url = null;
      if (label === "Web") {
        url = /^https?:\/\//.test(value) ? value : `https://${value}`;
      } else if (label !== "Popis") {
        value = value.split(";").map((p) => own(T.VALUES, p.trim()) || p.trim().replace(/_/g, " ")).join(", ");
        if (unit && /^[\d.,]+$/.test(value)) value += unit;
      }
      rows.push({ label, value, url });
    });
    const street = [tags["addr:street"] || tags["addr:place"], tags["addr:housenumber"]].filter(Boolean).join(" ");
    const town = [tags["addr:postcode"], tags["addr:city"]].filter(Boolean).join(" ");
    const address = [street, town].filter(Boolean).join(", ");
    if (address) rows.unshift({ label: "Adresa", value: address, url: null });
    return rows;
  }

  function makeItem(kind, number, tags, metres, inside, shape) {
    const type = classify(tags);
    const name = tags["name:sk"] || tags.name || tags.official_name || null;
    const others = [];
    ["name", "name:sl", "name:it", "name:de", "alt_name", "old_name"].forEach((tag) => {
      const other = tags[tag];
      if (other && other !== name && !others.includes(other)) others.push(other);
    });
    return {
      id: `${kind}/${number}`,
      kind, number,
      osm: `https://www.openstreetmap.org/${kind}/${number}`,
      name,
      others: others.join(", "),
      address: tags["addr:housenumber"]
        ? [tags["addr:street"] || tags["addr:place"], tags["addr:housenumber"]].filter(Boolean).join(" ") : "",
      type: type.label,
      icon: type.icon,
      inside,
      distance_text: inside ? "" : metres < 100 ? `${Math.round(metres)} m` : formatDistance(metres),
      details: detailsOf(tags),
      wikidata: tags.wikidata || null,
      wikipedia: tags.wikipedia || null,
      shape,
    };
  }

  function judge(record, lat, lon) {
    const { kind, number, shape, tags } = record;
    if (shape === 0) {
      const metres = distance(lat, lon, record.lines[0][0][0], record.lines[0][0][1]);
      if (metres > 40) return null;
      const type = classify(tags);
      if (!type.key && !tags.name) return null;
      const item = makeItem(kind, number, tags, metres, false, { type: "point", lines: record.lines });
      if (T.MINOR.includes(`${type.key}=${type.value}`)) return { rank: [4, metres], item };
      return { rank: [metres <= 20 ? 0 : 3, metres], item };
    }
    const lines = record.lines.filter((line) => line.length > 1);
    if (!lines.length || (classify(tags).key === "" && !tags.name)) return null;
    const area = shape === 2;
    const inside = area && insideRings(lat, lon, lines);
    const metres = inside ? 0 : toLines(lat, lon, lines);
    if (!inside && metres > 40) return null;
    const item = makeItem(kind, number, tags, metres, inside,
      { type: area ? "polygon" : "line", lines });
    let rank;
    if (inside) rank = tags.building !== undefined ? [0, 0] : [2, record.size];
    else if (!area && metres <= (tags.waterway ? ON_WATER : ON_LINE)) rank = [1, metres];
    else rank = [3, metres];
    return { rank, item };
  }

  function areaEntry(tags) {
    const name = tags["name:sk"] || tags.name;
    if (!name) return null;
    if (tags.boundary === "administrative") {
      const level = tags.admin_level || "";
      const kind = own({ 2: "štát", 4: "región", 6: "kraj", 8: "obec",
        9: "miestna časť", 10: "miestna časť" }, level) || "územie";
      return { order: [1, /^\d+$/.test(level) ? -Number(level) : 0], name, type: kind };
    }
    return { order: [0, 0], name, type: classify(tags).label };
  }

  function isRegion(tags) {
    if (["highway", "waterway", "barrier"].some((key) => tags[key] !== undefined)) return false;
    return ["administrative", "protected_area", "national_park"].includes(tags.boundary)
      || tags.leisure === "nature_reserve" || classify(tags).key === "boundary";
  }

  /* ---------- dedina / mesto ---------- */
  const fold = (text) => String(text).toLocaleLowerCase("sk");

  async function settlement(pack, lat, lon, insidePlace, addresses) {
    const near = (await Store.part(pack, "places"))
      .map(([kind, name, names, y, x]) => ({ kind, name, names: names.map(fold),
        metres: distance(lat, lon, y, x) }))
      .filter((p) => p.metres <= PLACE_RADIUS);
    const byDistance = (a, b) => a.metres - b.metres;

    let part = null;
    const parts = near.filter((p) => own(T.PARTS, p.kind) && p.metres <= T.PARTS[p.kind][1]).sort(byDistance);
    if (parts.length) {
      part = { name: parts[0].name, type: T.PARTS[parts[0].kind][0], metres: parts[0].metres };
    }

    if (insidePlace.length) {
      const { tags } = insidePlace.sort((a, b) => a.size - b.size)[0];
      return { place: { name: tags["name:sk"] || tags.name, type: T.SETTLEMENTS[tags.place][0], metres: null }, part };
    }

    const villages = near.filter((p) => own(T.SETTLEMENTS, p.kind)).sort(byDistance);
    for (const { tags } of addresses.sort(byDistance)) {
      for (const key of ["addr:place", "addr:street"]) {
        const wanted = fold(tags[key] || "");
        const same = wanted && villages.find((p) => p.names.includes(wanted));
        if (same) {
          return { place: { name: same.name, type: T.SETTLEMENTS[same.kind][0], metres: null }, part };
        }
      }
      if (tags["addr:place"]) {
        return { place: { name: tags["addr:place"], type: "miesto", metres: null }, part };
      }
    }

    const weight = (p) => p.metres / T.SETTLEMENTS[p.kind][2];
    const best = villages.filter((p) => p.metres <= T.SETTLEMENTS[p.kind][1])
      .sort((a, b) => weight(a) - weight(b))[0];
    if (!best) return { place: null, part };
    return { place: { name: best.name, type: T.SETTLEMENTS[best.kind][0], metres: best.metres }, part };
  }

  const compare = (a, b) => {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
  };

  /* Zoradi najdene objekty a vodnej ploche bez nazvu da meno toku, ktory cez nu tecie.
     water = {metres, tags} najblizsieho pomenovaneho toku, alebo null. */
  function order(found, water) {
    // plochy okolo bodu od najmensej; inde maju prednost objekty s nazvom
    const key = (f) => [f.rank[0], f.rank[0] !== 2 && f.item.name === null ? 1 : 0, f.rank[1]];
    const items = [];
    const seen = new Set();
    found.sort((a, b) => compare(key(a), key(b))).forEach(({ item }) => {
      if (water && item.inside && !item.name && (item.icon === "waves" || item.type === "koryto rieky")) {
        item.name = water.tags.name;
        item.wikidata = water.tags.wikidata || null;
        item.wikipedia = water.tags.wikipedia || null;
      }
      const same = `${item.name}|${item.type}`;
      if (!seen.has(same)) {                  // cesta rozdelena na useky iba raz
        seen.add(same);
        items.push(item);
      }
    });
    return items;
  }

  /* Vodnym tokom s nazvom doplni smer toku a ciary na sipky v mape. */
  function addFlow(items, records, lat, lon) {
    items.forEach((item) => {
      if (item.icon !== "waves" || !item.name) return;
      const lines = records.filter(({ kind, tags }) => kind === "way" && tags.waterway
        && (tags["name:sk"] || tags.name) === item.name)
        .flatMap((record) => record.lines).filter((line) => line.length > 1);
      if (!lines.length) return;
      const { flow } = describe(lat, lon, "stream", item.name, lines);
      if (!flow) return;
      item.flow = flow;
      item.course = lines;
    });
    return items;
  }

  /* Blizsi z dvoch pomenovanych tokov. */
  function nearerWater(best, lat, lon, { kind, tags, lines }) {
    if (kind !== "way" || !tags.waterway || !tags.name) return best;
    const metres = toLines(lat, lon, lines);
    return metres <= RIVER_REACH && (!best || metres < best.metres) ? { metres, tags } : best;
  }

  /* Vsetky objekty v bode a okolo neho z balika. Jeden stvorec staci, ma presah 250 m. */
  async function details(pack, lat, lon) {
    const [row, column] = Store.cellOf(pack, lat, lon);
    const records = await Store.cell(pack, row, column);
    const high = RIVER_REACH / 110540;
    const wide = RIVER_REACH / (111320 * Math.cos(rad(lat)));
    const found = [];
    const areas = [];
    const insidePlace = [];
    const addresses = [];
    let river = null;

    records.forEach((record) => {
      const [south, west, north, east] = record.box;
      if (north < lat - high || south > lat + high || east < lon - wide || west > lon + wide) return;
      const { kind, shape, tags, lines } = record;
      if (shape === 2 && own(T.SETTLEMENTS, tags.place) && tags.name && insideRings(lat, lon, lines)) {
        insidePlace.push({ size: record.size, tags });
      }
      if (tags["addr:place"] || tags["addr:street"]) {
        let metres;
        if (shape === 0) metres = distance(lat, lon, lines[0][0][0], lines[0][0][1]);
        else if (insideRings(lat, lon, lines)) metres = 0;
        else metres = toLines(lat, lon, lines);
        if (metres <= ADDRESS_REACH) addresses.push({ metres, tags });
      }
      if (isRegion(tags)) {
        if (shape === 2 && insideRings(lat, lon, lines)) {
          const entry = areaEntry(tags);
          if (entry) areas.push(entry);
        }
        return;
      }
      river = nearerWater(river, lat, lon, record);
      const judged = judge(record, lat, lon);
      if (judged) found.push(judged);
    });

    const items = addFlow(order(found, river), records, lat, lon);
    let unique = [];
    const names = new Set();
    areas.sort((a, b) => compare(a.order, b.order)).forEach((area) => {
      if (!names.has(area.name)) {
        names.add(area.name);
        unique.push({ name: area.name, type: area.type });
      }
    });

    let place = null;
    if (items.length || unique.length) {
      const result = await settlement(pack, lat, lon, insidePlace, addresses);
      place = result.place;
      const rows = [place, result.part].filter(Boolean).map((entry) => ({ name: entry.name,
        type: entry.metres === null ? entry.type : `${entry.type} (${metresText(entry.metres)})` }));
      const shown = new Set(rows.map((r) => r.name));
      unique = rows.concat(unique.filter((a) => !shown.has(a.name) || a.type === "obec"));
      if (place) {
        place = { name: place.name, type: place.type,
          distance_text: place.metres === null ? "" : metresText(place.metres) };
      }
    }
    return { items: items.slice(0, 12), areas: unique, place };
  }

  /* ---------- najblizsie miesta a rieka ---------- */
  async function nearby(pack, lat, lon) {
    const places = (await Store.part(pack, "places"))
      .map(([kind, name, , y, x]) => ({ kind, name, lat: y, lon: x, metres: distance(lat, lon, y, x) }));
    const spots = (await Store.part(pack, "spots"))
      .map(([kind, name, y, x]) => ({ kind, name, lat: y, lon: x, metres: distance(lat, lon, y, x) }));
    const closest = (list) => list.reduce((best, p) => !best || p.metres < best.metres ? p : best, null);
    return [
      ["Miesto", "star", closest(spots)],
      ["Dedina / osada", "house", closest(places.filter((p) => p.kind === "village" || p.kind === "hamlet"))],
      ["Mesto", "city", closest(places.filter((p) => p.kind === "town" || p.kind === "city"))],
    ].filter((row) => row[2]).map(([label, icon, p]) => ({
      label, icon, name: p.name, lat: p.lat, lon: p.lon,
      kind: label === "Miesto" ? p.kind : label,
      distance_text: formatDistance(p.metres),
      direction: direction(lat, lon, p.lat, p.lon),
    }));
  }

  const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];

  /* Bod 150 m po prude (alebo proti prudu), aj cez dalsie useky. */
  function pointAlong(path, lines, used, downstream) {
    let travelled = 0;
    let position = 0;
    for (;;) {
      while (position + 1 < path.length) {
        const a = path[position];
        const b = path[position + 1];
        const step = distance(a[0], a[1], b[0], b[1]);
        if (travelled + step >= 150 && step > 0) {
          const t = (150 - travelled) / step;
          return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        }
        travelled += step;
        position += 1;
      }
      const last = path[path.length - 1];
      const next = lines.findIndex((line, n) => !used.has(n)
        && samePoint(downstream ? line[0] : line[line.length - 1], last));
      if (next < 0) return last;
      used.add(next);
      const rest = downstream ? lines[next].slice(1) : lines[next].slice().reverse().slice(1);
      path = path.concat(rest);
    }
  }

  function describe(lat, lon, kind, name, lines) {
    let best = null;
    lines.forEach((line, number) => {
      const found = nearestOnLine(lat, lon, line);
      if (found && (!best || found.metres < best.metres)) best = { ...found, number };
    });
    const line = lines[best.number];
    const down = pointAlong([best.point].concat(line.slice(best.segment + 1)), lines,
      new Set([best.number]), true);
    const up = pointAlong([best.point].concat(line.slice(0, best.segment + 1).reverse()), lines,
      new Set([best.number]), false);
    return {
      name, kind: KIND_NAMES[kind], distance: best.metres, distance_text: formatDistance(best.metres),
      flow: samePoint(up, down) ? "" : direction(up[0], up[1], down[0], down[1]),
      lines, point: best.point,
    };
  }

  /* Zo skupin {kind, name, lines} vyberie hlavny tok a blizsi potok/kanal. */
  function chooseRivers(lat, lon, groups) {
    const all = [...groups.values()].map((g) => describe(lat, lon, g.kind, g.name, g.lines))
      .filter((r) => r.distance <= (r.kind === "rieka" ? RIVER_RADIUS : STREAM_RADIUS))
      .sort((a, b) => a.distance - b.distance);
    const river = all.find((r) => r.kind === "rieka") || null;
    const other = all.find((r) => r.kind !== "rieka") || null;
    if (!river) return { main: other, closer: null };
    return { main: river, closer: other && other.distance < river.distance ? other : null };
  }

  /* {main: hlavny tok alebo null, closer: blizsi potok/kanal alebo null} */
  async function rivers(pack, lat, lon) {
    const ways = await Store.part(pack, "rivers");
    const sx = 111320 * Math.cos(rad(lat));
    const groups = new Map();
    ways.forEach(([kind, name, , numbers]) => {
      const radius = kind === "river" ? RIVER_RADIUS : STREAM_RADIUS;
      const line = Store.decodeLine(numbers);
      if (line.some(([y, x]) => Math.abs(y - lat) < radius / 110540 && Math.abs(x - lon) < radius / sx)) {
        const key = `${kind}|${name}`;
        if (!groups.has(key)) groups.set(key, { kind, name, lines: [] });
        groups.get(key).lines.push(line);
      }
    });
    return chooseRivers(lat, lon, groups);
  }

  /* ---------- internet ---------- */
  async function getJson(url, limit = 12000, signal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    const cancel = () => controller.abort();
    if (signal && signal.aborted) cancel();
    else if (signal) signal.addEventListener("abort", cancel, { once: true });
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`server odpovedal chybou ${response.status}`);
      return await response.json();
    } catch (error) {
      if (error.name === "AbortError" || error.name === "TypeError") throw new Error("server je nedostupný");
      throw error;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", cancel);
    }
  }

  let quickest = 0;                 // server, ktory odpovedal naposledy, sa nabuduce skusi prvy

  /* Dotaz na Overpass bez cakania v rade: ked prvy server do `hedge` ms neodpovie (alebo zlyha),
     spyta sa aj dalsieho. Plati prva uplna odpoved, ostatne poziadavky sa zrusia. */
  function overpass(data, { limit = 30000, hedge = 5000, signal } = {}) {
    const params = new URLSearchParams({ data });
    const order = OVERPASS.map((server, i) => (quickest + i) % OVERPASS.length);
    return new Promise((resolve, reject) => {
      const stop = new AbortController();
      let next = 0;
      let running = 0;
      let done = false;
      let timer = null;
      const finish = (act, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", cancel);
        stop.abort();
        act(value);
      };
      const cancel = () => finish(reject, new Error("zrušené"));
      const start = () => {
        clearTimeout(timer);
        if (done || next >= order.length) return;
        const index = order[next++];
        running += 1;
        if (next < order.length) timer = setTimeout(start, hedge);
        getJson(`${OVERPASS[index]}?${params}`, limit, stop.signal).then((answer) => {
          if (answer.remark) throw new Error("server je preťažený");   // neuplna odpoved neplati
          if (!done) quickest = index;
          finish(resolve, answer);
        }).catch((error) => {
          running -= 1;
          if (next < order.length) start();
          else if (!running) finish(reject, error);
        });
      };
      if (signal && signal.aborted) {
        cancel();
        return;
      }
      if (signal) signal.addEventListener("abort", cancel, { once: true });
      start();
    });
  }

  let queue = Promise.resolve();
  let lastRequest = 0;

  /* Objekty z Overpass v rovnakom tvare ako zaznamy z balika. */
  function toRecord(element) {
    const { type, id, tags } = element;
    if (!tags) return null;
    const toLine = (points) => points.filter(Boolean).map((p) => [p.lat, p.lon]);
    let lines;
    if (type === "node") lines = [[[element.lat, element.lon]]];
    else if (type === "way") lines = [toLine(element.geometry || [])];
    else lines = (element.members || []).filter((m) => m.geometry).map((m) => toLine(m.geometry));
    if (!lines.length || !lines[0].length) return null;
    const first = lines[0][0];
    const closed = type === "way" && lines[0].length > 3
      && samePoint(first, lines[0][lines[0].length - 1]);
    const area = type === "relation" || (closed && (tags.area === "yes"
      || !["highway", "barrier", "waterway", "railway"].some((k) => tags[k] !== undefined)));
    let size = 0;
    if (area) {
      const sx = 111320 * Math.cos(rad(first[0]));
      lines.forEach((line) => {
        for (let i = 0; i + 1 < line.length; i++) {
          size += (line[i][1] - first[1]) * sx * (line[i + 1][0] - first[0]) * 110540
            - (line[i + 1][1] - first[1]) * sx * (line[i][0] - first[0]) * 110540;
        }
      });
      size = Math.abs(size) / 2;
    }
    return { kind: type, number: id, shape: type === "node" ? 0 : area ? 2 : 1, size, tags, lines };
  }

  function fromElements(elements, lat, lon) {
    // vztahy bez geometrie nesu iba udaje o celom toku (Wikipedia)
    const streams = elements.filter((e) => e.type === "relation" && !e.members && e.tags);
    const found = [];
    const done = new Set();
    const records = [];
    let water = null;
    elements.forEach((element) => {
      const key = `${element.type}/${element.id}`;
      const record = done.has(key) ? null : toRecord(element);
      if (!record) return;
      done.add(key);
      records.push(record);
      const { tags } = record;
      if (tags.waterway && tags.name) {
        const whole = streams.find((s) => s.tags.name === tags.name);
        if (whole) {
          record.tags = { ...tags };
          ["wikidata", "wikipedia", "old_name"].forEach((k) => {
            if (!record.tags[k] && whole.tags[k]) record.tags[k] = whole.tags[k];
          });
        }
      }
      if (isRegion(record.tags)) return;
      water = nearerWater(water, lat, lon, record);
      const judged = judge(record, lat, lon);
      if (judged) found.push(judged);
    });
    return addFlow(order(found, water).slice(0, 12), records, lat, lon);
  }

  async function around(lat, lon, wanted) {
    const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
    const query = `[out:json][timeout:10];`
      + `(node(around:40,${at})[~"."~"."];way(around:40,${at})[~"."~"."];`
      + `way(around:${RIVER_REACH},${at})[waterway];)->.near;`
      + `.near out tags geom;`
      + `rel(bw.near)[type=waterway];out tags;`
      + `is_in(${at})->.here;`
      + `way(pivot.here);out tags geom;`
      + `rel(pivot.here)[natural=water];out geom;`;
    const data = await Store.cached(`ovp:${lat.toFixed(5)},${lon.toFixed(5)}`, async () => {
      if (!wanted()) throw new Error("nahradené novším ťuknutím");
      let failure;
      for (const server of OVERPASS) {
        try {
          const answer = await getJson(`${server}?${new URLSearchParams({ data: query })}`, 10000);
          if (answer.remark) throw new Error("server je preťažený");   // neuplnu odpoved neukladat
          return answer;
        } catch (error) {
          failure = error;
        }
      }
      throw failure;
    });
    return fromElements(data.elements || [], lat, lon);
  }

  /* ---------- vodne toky z mapovych dlazdic (OpenFreeMap) ---------- */
  /* Rozbali spravu protobuf na zoznam [cislo pola, hodnota]. */
  function fields(bytes) {
    const out = [];
    let at = 0;
    const varint = () => {
      let value = 0;
      let scale = 1;
      let byte;
      do {
        byte = bytes[at++];
        value += (byte & 127) * scale;
        scale *= 128;
      } while (byte & 128);
      return value;
    };
    while (at < bytes.length) {
      const key = varint();
      const wire = key & 7;
      if (wire === 0) out.push([key >>> 3, varint()]);
      else if (wire === 2) {
        const length = varint();
        out.push([key >>> 3, bytes.subarray(at, at += length)]);
      } else at += wire === 1 ? 8 : 4;      // desatinne cisla appka nepotrebuje
    }
    return out;
  }

  function packed(bytes) {
    const out = [];
    let value = 0;
    let scale = 1;
    bytes.forEach((byte) => {
      value += (byte & 127) * scale;
      scale *= 128;
      if (!(byte & 128)) {
        out.push(value);
        value = 0;
        scale = 1;
      }
    });
    return out;
  }

  // vrstva dlazdice -> povolene typy prvkov (bod 1, ciara 2, plocha 3)
  // nazov vodnej plochy byva bod alebo ciara
  const WATER_LAYERS = { water: [3], waterway: [2], water_name: [1, 2] };

  /* Prvky vybranych vrstiev z jednej dlazdice (format Mapbox Vector Tile). */
  function decodeTile(buffer, tileX, tileY, layers = WATER_LAYERS, zoom = TILE_ZOOM) {
    const text = new TextDecoder();
    const found = [];
    const size = 2 ** zoom;
    fields(new Uint8Array(buffer)).forEach(([number, layer]) => {
      if (number !== 3) return;
      const parts = fields(layer);
      const all = (wanted) => parts.filter(([n]) => n === wanted).map(([, value]) => value);
      const name = text.decode(all(1)[0]);
      if (!own(layers, name)) return;
      const keys = all(3).map((k) => text.decode(k));
      const values = all(4).map((v) => {
        const entry = fields(v)[0];
        if (!entry) return entry;
        if (entry[0] === 1) return text.decode(entry[1]);
        // cele cislo so znamienkom (pole 6) je zakodovane "cik-cak": 2 sa ulozi ako 4
        return entry[0] === 6 ? (entry[1] % 2 ? -(entry[1] + 1) / 2 : entry[1] / 2) : entry[1];
      });
      const extent = all(5)[0] || 4096;
      const point = (x, y) => [
        Math.atan(Math.sinh(Math.PI * (1 - 2 * (tileY + y / extent) / size))) * 180 / Math.PI,
        (tileX + x / extent) / size * 360 - 180,
      ];
      all(2).forEach((feature) => {
        const data = Object.fromEntries(fields(feature));
        const type = data[3];
        if (!layers[name].includes(type) || !data[4]) return;
        const properties = {};
        const pairs = data[2] ? packed(data[2]) : [];
        for (let i = 0; i + 1 < pairs.length; i += 2) properties[keys[pairs[i]]] = values[pairs[i + 1]];
        const commands = packed(data[4]);
        const lines = [];
        let x = 0;
        let y = 0;
        let line = null;
        for (let i = 0; i < commands.length;) {
          const command = commands[i] & 7;
          let count = Math.floor(commands[i++] / 8);
          if (command === 7) {              // uzavretie obrysu plochy
            if (line) line.push(line[0]);
            continue;
          }
          while (count--) {
            const dx = commands[i++];
            const dy = commands[i++];
            x += dx % 2 ? -(dx + 1) / 2 : dx / 2;
            y += dy % 2 ? -(dy + 1) / 2 : dy / 2;
            if (command === 1) lines.push(line = [point(x, y)]);
            else line.push(point(x, y));
          }
        }
        found.push({ layer: name, className: properties.class, subclass: properties.subclass,
          name: properties["name:sk"] || properties.name || null, level: properties.admin_level,
          maritime: properties.maritime, ele: properties.ele, rank: properties.rank, lines });
      });
    });
    return found;
  }

  let tilePattern = null;

  /* Stiahne dlazdicu a ulozi z nej to, co vrati convert. */
  async function loadTile(prefix, x, y, layers, convert = (features) => features, zoom = TILE_ZOOM) {
    return Store.cached(`${prefix}:${zoom}/${x}/${y}`, async () => {
      if (!tilePattern) {
        tilePattern = getJson(TILES, 8000).then((data) => data.tiles[0]);
        tilePattern.catch(() => { tilePattern = null; });
      }
      const url = (await tilePattern).replace("{z}", zoom).replace("{x}", x).replace("{y}", y);
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error(`server odpovedal chybou ${response.status}`);
        return convert(decodeTile(await response.arrayBuffer(), x, y, layers, zoom));
      } catch (error) {
        tilePattern = null;                 // nabuduce si adresu vypyta znova
        throw error;
      }
    });
  }

  const tile = (x, y) => loadTile("ofm", x, y, WATER_LAYERS);

  /* Cisla [x, y] dlazdic, ktore zasahuju do okolia bodu. */
  function tileNumbers(lat, lon, reach, zoom = TILE_ZOOM) {
    const size = 2 ** zoom;
    const column = (x) => Math.floor((x + 180) / 360 * size);
    const row = (y) => Math.floor((1 - Math.asinh(Math.tan(rad(y))) / Math.PI) / 2 * size);
    const high = reach / 110540;
    const wide = reach / (111320 * Math.cos(rad(lat)));
    const numbers = [];
    for (let x = column(lon - wide); x <= column(lon + wide); x++) {
      for (let y = row(lat + high); y <= row(lat - high); y++) numbers.push([x, y]);
    }
    return numbers;
  }

  /* Vsetky vodne prvky z dlazdic, ktore zasahuju do okolia bodu. */
  async function tilesAround(lat, lon, reach) {
    const wanted = tileNumbers(lat, lon, reach).map(([x, y]) => tile(x, y));
    return (await Promise.all(wanted)).flat();
  }

  /* Nazov vodnej plochy, na ktoru si tukol. Plocha je v dlazdiciach rozrezana, preto sa
     k tuknutemu obrysu najprv pripoja vsetky obrysy, ktore sa s nim prekryvaju. */
  function lakeName(lat, lon, features) {
    const rings = features.filter((f) => f.layer === "water" && f.className !== "river")
      .flatMap((f) => f.lines);
    const within = ([y, x], ring) => insideRings(y, x, [ring]);
    const same = rings.filter((ring) => within([lat, lon], ring));
    let rest = rings.filter((ring) => !same.includes(ring));
    for (let i = 0; i < same.length; i++) {
      const joined = rest.filter((ring) => ring.some((p) => within(p, same[i]))
        || same[i].some((p) => within(p, ring)));
      same.push(...joined);
      rest = rest.filter((ring) => !joined.includes(ring));
    }
    const label = features.find((f) => f.layer === "water_name" && f.name
      && f.lines.some((line) => line.some((p) => same.some((ring) => within(p, ring)))));
    return label ? label.name : null;
  }

  /* Voda priamo pod tuknutim: jazero, tok alebo plocha pomenovana po toku. Prazdne pole = nie je tu. */
  async function waterAt(lat, lon) {
    const features = await tilesAround(lat, lon, TILE_REACH);
    const records = features.filter((f) => f.layer === "waterway").map((f, number) => ({
      kind: "way", number, shape: 1, size: 0, lines: f.lines,
      tags: f.name ? { waterway: f.className, name: f.name } : { waterway: f.className },
    }));
    const area = features.find((f) => f.layer === "water" && insideRings(lat, lon, f.lines));
    const river = Boolean(area) && area.className === "river";
    let lake = area && !river ? lakeName(lat, lon, features) : null;
    if (area && !river && !lake) {
      // popis moze byt v dalsej dlazdici; ked sa nenacita, ostane plocha bez nazvu
      lake = await tilesAround(lat, lon, LAKE_REACH)
        .then((wider) => lakeName(lat, lon, wider), () => null);
    }
    let best = null;
    records.forEach((record) => {
      if (lake) return;                     // pomenovane jazero ma prednost pred tokom
      const metres = toLines(lat, lon, record.lines);
      const named = Boolean(record.tags.name);
      // siroka rieka: ked si v jej ploche, plati aj vzdialenejsia stredova ciara
      if (metres > (river ? RIVER_REACH * 3 : NEAR_WATER)) return;
      if (!best || (named && !best.named) || (named === best.named && metres < best.metres)) {
        best = { record, metres, named };
      }
    });
    let item;
    if (best) {
      const { record } = best;
      item = makeItem("way", record.number, record.tags, area ? 0 : best.metres, Boolean(area),
        { type: "line", lines: record.lines });
    } else if (area) {
      const tags = { natural: "water", water: area.className };
      if (lake) tags.name = lake;
      item = makeItem("way", 0, tags, 0, true, { type: "polygon", lines: area.lines });
    } else return [];
    item.id = `tile/${lat.toFixed(5)},${lon.toFixed(5)}`;
    item.osm = null;                        // dlazdice nenesu cislo objektu v OpenStreetMap
    item.metres = area ? 0 : best.metres;
    return addFlow([item], records, lat, lon);
  }

  /* Toky a vodne plochy v okoli bodu, najblizsie prve. Kusy z viacerych dlazdic sa spoja. */
  async function waterNear(lat, lon) {
    const features = await tilesAround(lat, lon, AROUND_WATER);
    const found = [];
    const streams = new Map();
    features.filter((f) => f.layer === "waterway" && (f.name || !["ditch", "drain"].includes(f.className)))
      .forEach((f) => {
        const key = `${f.className}|${f.name || ""}`;
        const tags = f.name ? { waterway: f.className, name: f.name } : { waterway: f.className };
        if (!streams.has(key)) streams.set(key, { tags, type: "line", lines: [] });
        streams.get(key).lines.push(...f.lines);
      });
    found.push(...streams.values());

    const still = features.filter((f) => f.layer === "water" && !["river", "swimming_pool"].includes(f.className));
    let rest = still.flatMap((f) => f.lines.map((ring) => ({ ring, kind: f.className })));
    const within = ([y, x], ring) => insideRings(y, x, [ring]);
    const touch = (a, b) => a.some((p) => within(p, b)) || b.some((p) => within(p, a));
    while (rest.length) {
      const lake = [rest.shift()];
      for (let i = 0; i < lake.length; i++) {
        const joined = rest.filter((other) => touch(other.ring, lake[i].ring));
        lake.push(...joined);
        rest = rest.filter((other) => !joined.includes(other));
      }
      const lines = lake.map((part) => part.ring);
      const label = features.find((f) => f.layer === "water_name" && f.name
        && f.lines.some((line) => line.some((p) => lines.some((ring) => within(p, ring)))));
      const tags = { natural: "water", water: lake[0].kind };
      if (label) tags.name = label.name;
      found.push({ tags, type: "polygon", lines });
    }

    const records = [...streams.values()].map((s) => ({ kind: "way", tags: s.tags, lines: s.lines }));
    const items = found.map((w) => ({ ...w, metres: toLines(lat, lon, w.lines) }))
      .filter((w) => w.metres <= AROUND_WATER)
      .sort((a, b) => a.metres - b.metres).slice(0, 6)
      .map((w, number) => {
        const item = makeItem("way", number, w.tags, w.metres, false, { type: w.type, lines: w.lines });
        return Object.assign(item, { id: `near/${number}/${lat.toFixed(5)},${lon.toFixed(5)}`, osm: null,
          metres: w.metres, nearby: true });
      });
    return addFlow(items, records, lat, lon);
  }

  /* Cela voda v okoli bodu pre vrstvu v mape: toky aj plochy, aj s nazvom, najblizsia prva.
     Kazda polozka: {name, kind, type, lines, metres, point (najblizsi bod vody), inside}. */
  const WATER_KINDS = { river: "rieka", stream: "potok", canal: "kanál", ditch: "priekopa", drain: "odvodňovací kanál" };
  const STILL_KINDS = { lake: "jazero", pond: "rybník", reservoir: "nádrž", river: "rieka", basin: "nádrž",
    ocean: "more", sea: "more" };

  async function waterMap(lat, lon, reach) {
    const features = await tilesAround(lat, lon, reach);
    const items = [];
    const streams = new Map();
    features.filter((f) => f.layer === "waterway" && (f.name || !["ditch", "drain"].includes(f.className)))
      .forEach((f) => {
        const key = `${f.className}|${f.name || ""}`;
        if (!streams.has(key)) {
          streams.set(key, { name: f.name || null, kind: WATER_KINDS[f.className] || "vodný tok",
            className: f.className, type: "line", lines: [] });
        }
        streams.get(key).lines.push(...f.lines);
      });
    items.push(...streams.values());

    const within = ([y, x], ring) => insideRings(y, x, [ring]);
    const touch = (a, b) => a.some((p) => within(p, b)) || b.some((p) => within(p, a));
    let rest = features.filter((f) => f.layer === "water" && f.className !== "swimming_pool")
      .flatMap((f) => f.lines.map((ring) => ({ ring, kind: f.className })));
    while (rest.length) {
      const lake = [rest.shift()];
      for (let i = 0; i < lake.length; i++) {
        const joined = rest.filter((other) => touch(other.ring, lake[i].ring));
        lake.push(...joined);
        rest = rest.filter((other) => !joined.includes(other));
      }
      const lines = lake.map((part) => part.ring);
      const label = features.find((f) => f.layer === "water_name" && f.name
        && f.lines.some((line) => line.some((p) => lines.some((ring) => within(p, ring)))));
      const className = (lake.find((part) => part.kind !== "river") || lake[0]).kind;
      let name = label ? label.name : null;
      if (!name && className === "river") {            // siroka rieka: nazov ma jej osova ciara
        const axis = [...streams.values()].find((s) => s.name && s.className === "river"
          && s.lines.some((line) => line.some((p) => lines.some((ring) => within(p, ring)))));
        if (axis) name = axis.name;
      }
      items.push({ name, kind: STILL_KINDS[className] || "vodná plocha", className, type: "polygon", lines });
    }

    return items.map((w) => {
      let best = null;
      w.lines.forEach((line) => {
        const found = nearestOnLine(lat, lon, line);
        if (found && (!best || found.metres < best.metres)) best = found;
      });
      if (!best) return null;
      const inside = w.type === "polygon" && insideRings(lat, lon, w.lines);
      return { ...w, inside, metres: inside ? 0 : best.metres, point: best.point };
    }).filter(Boolean).sort((a, b) => a.metres - b.metres);
  }

  /* Z internetu: voda z dlazdic, ostatne objekty z Overpass, obec z Nominatim. */
  async function quick(lat, lon, wanted) {
    const [water, town] = await Promise.allSettled(
      [waterAt(lat, lon), reverse(lat, lon, wanted)]);
    if (water.status === "fulfilled" && water.value.length) {
      // na vodu netreba cakat na pomaly server s objektmi
      const known = town.status === "fulfilled" ? town.value : { areas: [], place: null };
      return { areas: known.areas, place: known.place, items: water.value };
    }
    const [objects] = await Promise.allSettled([around(lat, lon, wanted)]);
    const address = town;
    const base = address.status === "fulfilled" ? address.value : { items: [], areas: [], place: null };
    const near = await waterNear(lat, lon).catch(() => []);
    const withWater = (items) => [...items, ...near.filter((w) =>
      !(w.name && items.some((i) => i.icon === "waves" && i.name === w.name)))];
    if (objects.status === "fulfilled") {
      // nic priamo pri bode: vzdialeny objekt z Nominatim sa za toto miesto nevydava
      return { ...base, items: withWater(objects.value) };
    }
    if (address.status !== "fulfilled" && !near.length) throw address.reason;
    const items = base.items.filter((item) => item.inside || item.metres <= 40);
    return { ...base, items: withWater(items), partial: true };
  }

  /* Najblizsi adresovatelny objekt (Nominatim): najviac 1 poziadavka za sekundu, iba po tuknuti. */
  async function reverse(lat, lon, wanted) {
    const params = new URLSearchParams({
      format: "jsonv2", lat: lat.toFixed(6), lon: lon.toFixed(6), zoom: "18", addressdetails: "1",
      extratags: "1", namedetails: "1", polygon_geojson: "1", polygon_threshold: "0.00001",
      layer: "address,poi,natural,manmade,railway", "accept-language": "sk,cs,sl,en",
    });
    const data = await Store.cached(`nom:${lat.toFixed(5)},${lon.toFixed(5)}`, () => {
      const result = queue.then(async () => {
        if (!wanted()) throw new Error("nahradené novším ťuknutím");
        await new Promise((r) => setTimeout(r, Math.max(0, lastRequest + 1100 - Date.now())));
        try {
          return await getJson(`https://nominatim.openstreetmap.org/reverse?${params}`);
        } finally {
          lastRequest = Date.now();
        }
      });
      queue = result.catch(() => {});
      return result;
    });
    if (!data.osm_id) return { items: [], areas: [], place: null };

    const tags = { ...(data.extratags || {}), ...(data.namedetails || {}) };
    tags[data.category || ""] = data.type || "yes";
    if (data.name && !tags.name) tags.name = data.name;
    const geometry = data.geojson || {};
    const c = geometry.coordinates;
    let groups = [];
    let type = "point";
    if (geometry.type === "LineString") { groups = [c]; type = "line"; }
    else if (geometry.type === "MultiLineString") { groups = c; type = "line"; }
    else if (geometry.type === "Polygon") { groups = c; type = "polygon"; }
    else if (geometry.type === "MultiPolygon") { groups = c.flat(); type = "polygon"; }
    let lines = groups.map((group) => group.map(([x, y]) => [y, x]));
    if (!lines.length) lines = [[[Number(data.lat), Number(data.lon)]]];
    const inside = type === "polygon" && insideRings(lat, lon, lines);
    const metres = inside ? 0 : type === "point"
      ? distance(lat, lon, lines[0][0][0], lines[0][0][1]) : toLines(lat, lon, lines);
    const item = makeItem(data.osm_type, data.osm_id, tags, metres, inside, { type, lines });
    const address = data.address || {};
    const areas = [["hamlet", "osada"], ["village", "dedina"], ["town", "mesto"], ["city", "mesto"],
      ["municipality", "obec"], ["country", "štát"]]
      .filter(([k]) => address[k]).map(([k, label]) => ({ name: address[k], type: label }));
    const first = areas.find((a) => ["osada", "dedina", "mesto"].includes(a.type));
    return { items: [{ ...item, metres }], areas,
      place: first ? { name: first.name, type: first.type, distance_text: "" } : null };
  }

  /* Opis z Wikipedie v jazyku sk, cs, sl alebo en. Vrati null, ak nie je. */
  async function wiki(wikidata, wikipedia) {
    const names = Object.fromEntries(LANGUAGES);
    let description = "";
    let language = null;
    let title = null;
    if (wikidata && /^Q\d+$/.test(wikidata)) {
      const data = await Store.cached(`wikidata:${wikidata}`, () => getJson(
        "https://www.wikidata.org/w/api.php?" + new URLSearchParams({
          action: "wbgetentities", ids: wikidata, format: "json", props: "descriptions|sitelinks",
          languages: "sk|cs|sl|en", sitefilter: "skwiki|cswiki|slwiki|enwiki", origin: "*" })));
      const entity = (data.entities || {})[wikidata] || {};
      const texts = entity.descriptions || {};
      const links = entity.sitelinks || {};
      const text = LANGUAGES.find(([code]) => texts[code]);
      if (text) description = texts[text[0]].value + (text[0] === "sk" ? "" : ` (${text[1]})`);
      const link = LANGUAGES.find(([code]) => links[`${code}wiki`]);
      if (link) {
        language = link[0];
        title = links[`${link[0]}wiki`].title;
      }
    }
    const direct = !title && wikipedia && /^([a-z-]{2,12}):(.+)$/.exec(wikipedia);
    if (direct) [, language, title] = direct;
    if (!title) return description ? { description } : null;

    const page = encodeURIComponent(title.replace(/ /g, "_"));
    const data = await Store.cached(`wikipedia:${language}:${title}`, () =>
      getJson(`https://${language}.wikipedia.org/api/rest_v1/page/summary/${page}`));
    let text = data.extract || "";
    if (text.length > 700) {
      const cut = text.lastIndexOf(". ", 700);
      text = cut > 200 ? text.slice(0, cut + 1) : `${text.slice(0, 700)}…`;
    }
    return {
      title: data.title || title, description, text, language: names[language] || language,
      url: ((data.content_urls || {}).mobile || {}).page || null,
      image: (data.thumbnail || {}).source || null,
    };
  }

  return { details, nearby, rivers, waterMap, quick, wiki, classify, distance, formatDistance,
    direction, nearestOnLine, detailsOf, getJson, overpass, loadTile, tileNumbers };
})();
