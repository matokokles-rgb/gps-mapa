// Zaujimavosti v okoli miesta: z balika v telefone, inak z mapovych dlazdic (OpenFreeMap).
// Text o obci je z Wikipedie.
"use strict";

const Sights = (() => {
  const REACH = 2000;         // m od miesta, kde sa zoznam otvoril
  const GROUPS = [
    ["history", "Pamiatky a múzeá", "star"],
    ["church", "Kostoly a kaplnky", "house"],
    ["cemetery", "Cintoríny", "tree"],
    ["bike", "Cyklotrasy", "route"],
    ["stay", "Kempy a ubytovanie", "house"],
    ["food", "Reštaurácie a kaviarne", "house"],
    ["nature", "Príroda, voda a ryby", "waves"],
    ["other", "Ostatné", "pin"],
  ];
  // hodnota znacky v OpenStreetMap: [kluc, skupina, popis]
  const KINDS = {
    museum: ["tourism", "history", "múzeum"],
    gallery: ["tourism", "history", "galéria"],
    attraction: ["tourism", "history", "zaujímavosť"],
    viewpoint: ["tourism", "history", "vyhliadka"],
    artwork: ["tourism", "history", "umelecké dielo"],
    zoo: ["tourism", "other", "zoologická záhrada"],
    theme_park: ["tourism", "other", "zábavný park"],
    castle: ["historic", "history", "hrad / zámok"],
    manor: ["historic", "history", "kaštieľ"],
    ruins: ["historic", "history", "zrúcanina"],
    memorial: ["historic", "history", "pamätník"],
    monument: ["historic", "history", "pomník"],
    archaeological_site: ["historic", "history", "archeologické nálezisko"],
    wayside_cross: ["historic", "history", "kríž pri ceste"],
    wayside_shrine: ["historic", "history", "božia muka"],
    camp_site: ["tourism", "stay", "kemp"],
    caravan_site: ["tourism", "stay", "miesto pre karavany"],
    hotel: ["tourism", "stay", "hotel"],
    motel: ["tourism", "stay", "motel"],
    guest_house: ["tourism", "stay", "penzión"],
    hostel: ["tourism", "stay", "hostel"],
    apartment: ["tourism", "stay", "apartmán"],
    chalet: ["tourism", "stay", "chata"],
    alpine_hut: ["tourism", "stay", "horská chata"],
    wilderness_hut: ["tourism", "stay", "útulňa"],
    restaurant: ["amenity", "food", "reštaurácia"],
    fast_food: ["amenity", "food", "rýchle občerstvenie"],
    cafe: ["amenity", "food", "kaviareň"],
    pub: ["amenity", "food", "krčma"],
    bar: ["amenity", "food", "bar"],
    ice_cream: ["amenity", "food", "zmrzlina"],
    nature_reserve: ["leisure", "nature", "prírodná rezervácia"],
    marina: ["leisure", "nature", "prístav pre lode"],
    fishing: ["leisure", "nature", "rybárske miesto"],
    beach_resort: ["leisure", "nature", "kúpalisko pri vode"],
    swimming_area: ["leisure", "nature", "miesto na kúpanie"],
    picnic_site: ["tourism", "nature", "miesto na piknik"],
    peak: ["natural", "nature", "vrch"],
    spring: ["natural", "nature", "prameň"],
    cave_entrance: ["natural", "nature", "jaskyňa"],
    beach: ["natural", "nature", "pláž"],
    waterfall: ["waterway", "nature", "vodopád"],
    dam: ["waterway", "nature", "priehrada"],
    weir: ["waterway", "nature", "hať"],
    park: ["leisure", "other", "park"],
    playground: ["leisure", "other", "ihrisko pre deti"],
    sports_centre: ["leisure", "other", "športové centrum"],
    stadium: ["leisure", "other", "štadión"],
    water_park: ["leisure", "other", "aquapark"],
    library: ["amenity", "other", "knižnica"],
    theatre: ["amenity", "other", "divadlo"],
    cinema: ["amenity", "other", "kino"],
    townhall: ["amenity", "other", "obecný / mestský úrad"],
    arts_centre: ["amenity", "other", "kultúrne centrum"],
    community_centre: ["amenity", "other", "kultúrny dom"],
    marketplace: ["amenity", "other", "trhovisko"],
    pharmacy: ["amenity", "other", "lekáreň"],
    fuel: ["amenity", "other", "čerpacia stanica"],
    supermarket: ["shop", "other", "supermarket"],
    convenience: ["shop", "other", "potraviny"],
    bakery: ["shop", "other", "pekáreň"],
  };
  const UNNAMED = ["church", "cemetery", "bike"];     // tieto sa vypisu aj bez nazvu
  const TILE_LAYERS = { poi: [1], landuse: [3], transportation: [2], transportation_name: [2] };

  const own = (key) => Object.prototype.hasOwnProperty.call(KINDS, key) ? KINDS[key] : null;
  const result = (group, label) => ({ group, label });

  /* Skupina a popis podla znaciek z balika, alebo null. */
  function fromTags(tags) {
    if (tags.amenity === "place_of_worship" || tags.building === "church" || tags.building === "chapel") {
      const chapel = tags.building === "chapel" || tags.place_of_worship === "chapel";
      return result("church", chapel ? "kaplnka" : "kostol / modlitebňa");
    }
    if (tags.landuse === "cemetery" || tags.amenity === "grave_yard") return result("cemetery", "cintorín");
    if (tags.highway === "cycleway"
      || (["path", "track"].includes(tags.highway) && tags.bicycle === "designated")) {
      return result("bike", "cyklochodník");
    }
    for (const key of ["tourism", "historic", "amenity", "leisure", "natural", "waterway", "shop"]) {
      const kind = tags[key] && own(tags[key]);
      if (kind && kind[0] === key) return result(kind[1], kind[2]);
    }
    if (tags.shop === "fishing") return result("nature", "rybárske potreby");
    if (tags.historic && tags.historic !== "no") return result("history", "historická pamiatka");
    return null;
  }

  /* To iste pre prvok z mapovej dlazdice. */
  function fromFeature(feature) {
    const { layer, className, subclass } = feature;
    if (layer === "transportation" || layer === "transportation_name") {
      return subclass === "cycleway" ? result("bike", "cyklochodník") : null;
    }
    if (layer === "landuse") return className === "cemetery" ? result("cemetery", "cintorín") : null;
    if (className === "place_of_worship") return result("church", "kostol / modlitebňa");
    if (className === "cemetery" || subclass === "grave_yard") return result("cemetery", "cintorín");
    const kind = own(subclass) || own(className);
    return kind ? result(kind[1], kind[2]) : null;
  }

  /* Z dlazdice si appka odlozi iba zaujimavosti. */
  const keep = (features) => features.flatMap((feature) => {
    const kind = fromFeature(feature);
    if (!kind || !feature.lines.length) return [];
    return [{ ...kind, name: feature.name, lines: feature.lines, tags: null, osm: null }];
  });

  function metresPerDegree(lat) {
    return [110540, 111320 * Math.cos(lat * Math.PI / 180)];
  }

  async function fromPack(pack, lat, lon) {
    const [perLat, perLon] = metresPerDegree(lat);
    const [firstRow, firstColumn] = Store.cellOf(pack, lat - REACH / perLat, lon - REACH / perLon);
    const [lastRow, lastColumn] = Store.cellOf(pack, lat + REACH / perLat, lon + REACH / perLon);
    const found = new Map();
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        for (const record of await Store.cell(pack, row, column)) {
          const kind = fromTags(record.tags);
          if (!kind) continue;
          const id = `${record.kind}/${record.number}`;
          if (found.has(id)) {                     // objekt rozdeleny na viac stvorcov
            found.get(id).lines.push(...record.lines);
          } else {
            found.set(id, { ...kind, name: record.tags["name:sk"] || record.tags.name || null,
              lines: [...record.lines], tags: record.tags,
              osm: `https://www.openstreetmap.org/${id}` });
          }
        }
      }
    }
    return [...found.values()];
  }

  /* Je cele okolie bodu vnutri balika? */
  function covers(pack, lat, lon) {
    const [perLat, perLon] = metresPerDegree(lat);
    const [south, west, north, east] = pack.bbox;
    return lat - REACH / perLat >= south && lat + REACH / perLat <= north
      && lon - REACH / perLon >= west && lon + REACH / perLon <= east;
  }

  /* Vzdialenost od miesta, zlucenie opakovanych zaznamov a zoradenie. */
  function combine(raw, lat, lon) {
    const ways = new Map();
    const spots = [];
    raw.forEach((entry) => {
      if (!entry.name && !UNNAMED.includes(entry.group)) return;
      if (entry.group === "bike") {                // useky s rovnakym nazvom su jedna polozka
        const key = entry.name || "";
        const lines = entry.lines.filter((line) => line.length > 1);
        if (!lines.length) return;
        if (ways.has(key)) ways.get(key).lines.push(...lines);
        else ways.set(key, { ...entry, lines });
        return;
      }
      const points = entry.lines[0];
      if (!points || !points.length) return;
      const at = [0, 1].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);
      spots.push({ ...entry, at });
    });

    const unique = [];
    spots.sort((a, b) => Number(Boolean(b.name)) - Number(Boolean(a.name))
      || Number(Boolean(b.tags)) - Number(Boolean(a.tags)));
    spots.forEach((spot) => {
      const same = unique.some((other) => other.group === spot.group
        && (!spot.name || other.name === spot.name)
        && Lookup.distance(other.at[0], other.at[1], spot.at[0], spot.at[1]) <= 150);
      if (!same) unique.push(spot);
    });

    ways.forEach((way) => {
      const nearest = way.lines.reduce((best, line) => {
        const here = Lookup.nearestOnLine(lat, lon, line);
        return here && (!best || here.metres < best.metres) ? here : best;
      }, null);
      if (!nearest) return;
      unique.push({ ...way, name: way.name || "Cyklochodníky v okolí", at: nearest.point,
        metres: nearest.metres, course: way.lines });
    });

    return unique.map((spot) => ({ ...spot,
      metres: spot.metres === undefined ? Lookup.distance(lat, lon, spot.at[0], spot.at[1]) : spot.metres }))
      .filter((spot) => spot.metres <= REACH)
      .sort((a, b) => a.metres - b.metres)
      .map((spot, index) => ({
        id: `sight/${index}`,
        group: spot.group,
        label: spot.label,
        name: spot.name,
        icon: GROUPS.find((g) => g[0] === spot.group)[2],
        lat: spot.at[0],
        lon: spot.at[1],
        distance_text: Lookup.formatDistance(spot.metres),
        direction: Lookup.direction(lat, lon, spot.at[0], spot.at[1]),
        details: spot.tags ? Lookup.detailsOf(spot.tags) : [],
        wikidata: (spot.tags && spot.tags.wikidata) || null,
        wikipedia: (spot.tags && spot.tags.wikipedia) || null,
        osm: spot.osm,
        shape: spot.course ? { type: "line", lines: spot.course }
          : { type: "point", lines: [[spot.at]] },
      }));
  }

  /* Zoznam zaujimavosti okolo bodu. Vrati {items, note}. */
  async function around(lat, lon) {
    const pack = Store.packAt(lat, lon);
    let raw = [];
    let note = "";
    if (pack) {
      try {
        raw = await fromPack(pack, lat, lon);
      } catch (error) {
        note = `Balík sa nepodarilo prečítať: ${error.message}`;
      }
    }
    if (!pack || note || !covers(pack, lat, lon)) {
      const answers = await Promise.allSettled(Lookup.tileNumbers(lat, lon, REACH)
        .map(([x, y]) => Lookup.loadTile("ofs", x, y, TILE_LAYERS, keep)));
      const loaded = answers.filter((a) => a.status === "fulfilled");
      raw = raw.concat(loaded.flatMap((a) => a.value));
      if (loaded.length < answers.length) {
        if (!loaded.length && !raw.length) throw new Error("Server mapy neodpovedá, skús to o chvíľu.");
        note = "Časť okolia sa nenačítala (signál alebo server), zoznam nemusí byť úplný.";
      }
    }
    return { items: combine(raw, lat, lon), note };
  }

  /* Kratky text o obci zo slovenskej Wikipedie. Pri inom mieste s rovnakym menom vrati null. */
  async function town(name, lat, lon) {
    try {
      const page = encodeURIComponent(name.replace(/ /g, "_"));
      const data = await Store.cached(`town:${name}`,
        () => Lookup.getJson(`https://sk.wikipedia.org/api/rest_v1/page/summary/${page}`));
      const at = data.coordinates;
      if (!data.extract || !at || Lookup.distance(lat, lon, at.lat, at.lon) > 10000) return null;
      return { title: data.title || name, text: data.extract,
        url: ((data.content_urls || {}).mobile || {}).page || null };
    } catch (error) {
      return null;
    }
  }

  return { around, town, groups: GROUPS };
})();
