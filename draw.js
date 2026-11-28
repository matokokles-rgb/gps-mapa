// Mapa nakreslena priamo z balika (bez internetu), popisy v mape a zvyraznenie objektu.
"use strict";

const Draw = (() => {
  const DETAIL_ZOOM = 13;       // od tohto priblizenia sa kreslia stvorce, nizsie iba prehlad
  const LAND = "#121a24";

  const world = ([lat, lon]) => {
    const s = Math.sin(lat * Math.PI / 180);
    return [(lon + 180) / 360 * 256,
      (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
  };

  /* ---------- vzhlad objektov ---------- */
  const ROADS = {          // trieda: [sirka pri priblizeni 15, farba, poradie, ciarkovana]
    motorway: [6, "#e2915a", 9], trunk: [5.5, "#e2915a", 8], primary: [5, "#d9ac5c", 7],
    secondary: [4.5, "#cdbf78", 6], tertiary: [4, "#b7c2cf", 5], unclassified: [3, "#8d9db0", 4],
    residential: [3, "#8d9db0", 4], living_street: [3, "#8d9db0", 4], pedestrian: [2.5, "#7f8ea2", 3],
    service: [1.8, "#66768b", 3], track: [1.4, "#9a875f", 2, true], path: [1, "#8fa1b6", 1, true],
    footway: [1, "#8fa1b6", 1, true], cycleway: [1, "#74a4a0", 1, true],
    bridleway: [1, "#8fa1b6", 1, true], steps: [1.6, "#8fa1b6", 1, true],
  };
  const GREEN = ["scrub", "grassland", "heath", "meadow", "grass"];
  const BARE = ["sand", "beach", "shingle", "scree", "bare_rock"];

  function areaColor(tags) {
    if (tags.building && tags.building !== "no") return "#37495e";
    if (tags.natural === "water" || tags.waterway === "riverbank" || tags.water
      || ["reservoir", "basin"].includes(tags.landuse) || tags.leisure === "swimming_pool") return "#1d4c73";
    if (tags.natural === "wetland") return "#1b3b39";
    if (tags.landuse === "forest" || tags.natural === "wood") return "#17372a";
    if (GREEN.includes(tags.natural) || GREEN.includes(tags.landuse)
      || ["park", "garden"].includes(tags.leisure) || tags.landuse === "recreation_ground") return "#1c3428";
    if (BARE.includes(tags.natural)) return "#4b4736";
    if (["farmland", "orchard", "vineyard", "allotments", "farmyard"].includes(tags.landuse)) return "#222c22";
    if (tags.leisure === "pitch" || tags.leisure === "playground") return "#215040";
    if (tags.landuse === "residential") return "#1b2531";
    if (["industrial", "commercial", "retail", "construction", "quarry"].includes(tags.landuse)) return "#282636";
    if (tags.landuse === "cemetery" || tags.amenity === "grave_yard") return "#20332e";
    if (tags.amenity === "parking" || tags.man_made === "bridge" || tags.man_made === "pier"
      || tags.highway || tags.waterway === "dam") return "#303c4b";
    return null;
  }

  function lineStyle(tags, zoom) {
    const grow = Math.pow(1.55, Math.min(zoom, 19) - 15);
    if (tags.highway) {
      const road = ROADS[String(tags.highway).replace(/_link$/, "")];
      if (!road || (zoom < 14 && road[2] < 2)) return null;
      return { width: Math.max(0.7, road[0] * grow), color: road[1], order: 10 + road[2], dash: road[3],
        casing: !road[3] && road[2] >= 3, alpha: tags.tunnel ? 0.4 : 1 };
    }
    if (tags.waterway) {
      const width = { river: 5, canal: 3, stream: 1.8, ditch: 1, drain: 1, weir: 2.5, dam: 4 }[tags.waterway];
      if (!width) return null;
      const color = ["weir", "dam"].includes(tags.waterway) ? "#8d9db0" : "#3187c4";
      return { width: Math.max(0.8, width * grow), color, order: 1, alpha: tags.tunnel ? 0.35 : 1 };
    }
    if (tags.railway === "rail" || tags.railway === "narrow_gauge" || tags.railway === "tram") {
      return { width: Math.max(1, 2 * grow), color: "#a8b4c4", order: 25, dash: true };
    }
    if (tags.aerialway) return { width: 1.4, color: "#a98fd0", order: 26, dash: true };
    if (tags.natural === "cliff") return { width: 1.5, color: "#77705f", order: 2 };
    if (tags.man_made === "pier" || tags.man_made === "bridge") {
      return { width: Math.max(1, 2.5 * grow), color: "#6b7b90", order: 3 };
    }
    if (zoom >= 17 && (tags.barrier || tags.power)) return { width: 0.7, color: "#46576b", order: 4 };
    return null;
  }

  function trace(ctx, line, project) {
    for (let i = 0; i < line.length; i++) {
      const [x, y] = project(line[i]);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
  }

  /* Body kazdej ciary prepocitane do suradnic mapy iba raz. */
  const flat = (record) => record.world || (record.world = record.lines.map((line) => line.map(world)));

  function drawCell(ctx, records, zoom, project) {
    const areas = [];
    const lines = [];
    const points = [];
    records.forEach((record) => {
      const { shape, tags } = record;
      if (shape === 2) {
        if (zoom < 15 && tags.building) return;
        const color = areaColor(tags);
        if (color) areas.push({ record, color });
      } else if (shape === 1) {
        const style = lineStyle(tags, zoom);
        if (style) lines.push({ record, style });
      } else if (zoom >= 14) {
        points.push(record);
      }
    });

    // budovy navrch, ostatne plochy od najvacsej
    areas.sort((a, b) => (a.record.tags.building ? 1 : 0) - (b.record.tags.building ? 1 : 0)
      || b.record.size - a.record.size);
    const paintArea = ({ record, color }) => {
      ctx.beginPath();
      flat(record).forEach((line) => trace(ctx, line, project));
      ctx.fillStyle = color;
      ctx.fill("evenodd");
      if (record.tags.building && zoom >= 16) {
        ctx.strokeStyle = "#56708a";
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    };
    areas.filter((a) => !a.record.tags.building).forEach(paintArea);

    lines.sort((a, b) => a.style.order - b.style.order);
    const paintLine = ({ record, style }, casing) => {
      ctx.beginPath();
      flat(record).forEach((line) => trace(ctx, line, project));
      ctx.globalAlpha = style.alpha === undefined ? 1 : style.alpha;
      ctx.setLineDash(style.dash && !casing ? [Math.max(3, style.width * 2.5), Math.max(2.5, style.width * 1.8)] : []);
      ctx.strokeStyle = casing ? "#0b1119" : style.color;
      ctx.lineWidth = casing ? style.width + 2.4 : style.width;
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    lines.filter((l) => l.style.casing).forEach((l) => paintLine(l, true));
    lines.forEach((l) => paintLine(l, false));
    ctx.setLineDash([]);
    areas.filter((a) => a.record.tags.building).forEach(paintArea);

    points.forEach((record) => {
      const tags = record.tags;
      const [x, y] = project(flat(record)[0][0]);
      if (tags.natural === "peak") {
        ctx.beginPath();
        ctx.moveTo(x, y - 6);
        ctx.lineTo(x + 5, y + 3);
        ctx.lineTo(x - 5, y + 3);
        ctx.closePath();
        ctx.fillStyle = "#c9a27a";
        ctx.fill();
        return;
      }
      let color = null;
      if (tags.natural === "spring" || tags.amenity === "drinking_water" || tags.waterway === "waterfall") color = "#4cc3ff";
      else if (zoom >= 17 && (tags.amenity || tags.tourism || tags.shop || tags.historic)
        && tags.amenity !== "waste_basket" && tags.amenity !== "bench") color = "#45d6a0";
      if (!color) return;
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
    });
  }

  /* ---------- prehladova mapa ---------- */
  const overviews = new WeakMap();
  function prepareOverview(raw) {
    if (!overviews.has(raw)) {
      overviews.set(raw, raw.map(([kind, parts]) => {
        const lines = parts.map((numbers) => Store.decodeLine(numbers).map(world));
        let box = [256, 256, 0, 0];
        lines.forEach((line) => line.forEach(([x, y]) => {
          box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
        }));
        return { kind, lines, box };
      }));
    }
    return overviews.get(raw);
  }

  function drawOverview(ctx, features, zoom, project, view) {
    const order = ["forest", "water", "river", "rail", "road"];
    const width = Math.max(0.6, Math.pow(1.35, zoom - 11));
    order.forEach((kind) => {
      features.forEach((f) => {
        if (f.kind !== kind || f.box[2] < view[0] || f.box[0] > view[2]
          || f.box[3] < view[1] || f.box[1] > view[3]) return;
        ctx.beginPath();
        f.lines.forEach((line) => trace(ctx, line, project));
        if (kind === "forest" || kind === "water") {
          ctx.fillStyle = kind === "forest" ? "#17372a" : "#1d4c73";
          ctx.fill("evenodd");
        } else {
          ctx.strokeStyle = { river: "#3187c4", rail: "#7d8999", road: "#c3a867" }[kind];
          ctx.lineWidth = (kind === "river" ? 1.8 : kind === "road" ? 1.4 : 0.8) * width;
          ctx.stroke();
        }
      });
    });
  }

  const PackLayer = L.GridLayer.extend({
    createTile(coords, done) {
      const tile = L.DomUtil.create("canvas", "leaflet-tile");
      const size = this.getTileSize();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      tile.width = size.x * ratio;
      tile.height = size.y * ratio;
      this.paint(tile, coords, ratio).then(() => done(null, tile), (error) => {
        console.error(error);
        done(error, tile);
      });
      return tile;
    },

    async paint(tile, coords, ratio) {
      const ctx = tile.getContext("2d");
      ctx.scale(ratio, ratio);
      const zoom = coords.z;
      const scale = Math.pow(2, zoom);
      const left = coords.x * 256;
      const top = coords.y * 256;
      const project = ([x, y]) => [x * scale - left, y * scale - top];
      const view = [left / scale, top / scale, (left + 256) / scale, (top + 256) / scale];
      const unproject = (x, y) => [
        Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 256))) * 180 / Math.PI, x / 256 * 360 - 180];
      const [north, west] = unproject(view[0], view[1]);
      const [south, east] = unproject(view[2], view[3]);
      const packs = Store.list().filter((p) => p.bbox[0] < north && p.bbox[2] > south
        && p.bbox[1] < east && p.bbox[3] > west);
      if (!packs.length) return;

      const rectangle = (s, w, n, e) => {
        const [x1, y1] = project(world([n, w]));
        const [x2, y2] = project(world([s, e]));
        return [x1 - 0.4, y1 - 0.4, x2 - x1 + 0.8, y2 - y1 + 0.8];
      };

      if (zoom < DETAIL_ZOOM) {
        for (const pack of packs) {
          const features = prepareOverview(await Store.part(pack, "overview"));
          ctx.save();
          ctx.beginPath();
          ctx.rect(...rectangle(...pack.bbox));
          ctx.clip();
          ctx.fillStyle = LAND;
          ctx.fill();
          ctx.lineCap = "round";
          drawOverview(ctx, features, zoom, project, view);
          ctx.restore();
        }
        return;
      }

      const [stepLat, stepLon] = packs[0].cell;
      for (let row = Math.floor(south / stepLat); row <= Math.floor(north / stepLat); row++) {
        for (let column = Math.floor(west / stepLon); column <= Math.floor(east / stepLon); column++) {
          const pack = packs.find((p) => p.chunks[`c/${row}_${column}`]);
          if (!pack) continue;
          const records = await Store.cell(pack, row, column);
          ctx.save();
          ctx.beginPath();
          ctx.rect(...rectangle(row * stepLat, column * stepLon, (row + 1) * stepLat, (column + 1) * stepLon));
          ctx.clip();
          ctx.fillStyle = LAND;
          ctx.fill();
          drawCell(ctx, records, zoom, project);
          ctx.restore();
        }
      }
    },
  });

  /* ---------- popisy v mape ---------- */
  const PLACE_ZOOM = { city: 0, town: 0, village: 11, hamlet: 13, suburb: 13, quarter: 15,
    neighbourhood: 15, locality: 15, isolated_dwelling: 15 };
  const PRIORITY = ["city", "town", "village", "suburb", "hamlet"];
  let labelRun = 0;

  async function labels(map, group) {
    const run = ++labelRun;
    const zoom = map.getZoom();
    const view = map.getBounds().pad(0.05);
    const wanted = [];
    const packs = Store.list().filter((p) => view.intersects(
      [[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]]));
    for (const pack of packs) {
      (await Store.part(pack, "places")).forEach(([kind, name, , lat, lon]) => {
        if (PLACE_ZOOM[kind] !== undefined && zoom >= PLACE_ZOOM[kind] && view.contains([lat, lon])) {
          const rank = PRIORITY.indexOf(kind);
          wanted.push({ name, at: [lat, lon], css: `place-label ${kind}`, rank: rank < 0 ? 8 : rank });
        }
      });
      if (zoom >= 11) {
        const centre = map.getCenter();
        const best = new Map();
        (await Store.part(pack, "rivers")).forEach(([kind, name, , numbers]) => {
          if (zoom < 14 && kind !== "river") return;
          Store.decodeLine(numbers).forEach((at) => {
            if (!view.contains(at)) return;
            const away = Math.hypot(at[0] - centre.lat, (at[1] - centre.lng) * 0.7);
            if (!best.has(name) || away < best.get(name).away) best.set(name, { at, away });
          });
        });
        best.forEach(({ at }, name) => wanted.push({ name, at, css: "water-label", rank: 5 }));
      }
      if (zoom >= 14) {
        (await Store.part(pack, "spots")).forEach(([, name, lat, lon]) => {
          if (view.contains([lat, lon])) wanted.push({ name, at: [lat, lon], css: "spot-label", rank: 9 });
        });
      }
      if (zoom >= 17) {
        const [stepLat, stepLon] = pack.cell;
        for (let row = Math.floor(view.getSouth() / stepLat); row <= Math.floor(view.getNorth() / stepLat); row++) {
          for (let col = Math.floor(view.getWest() / stepLon); col <= Math.floor(view.getEast() / stepLon); col++) {
            (await Store.cell(pack, row, col)).forEach(({ shape, tags, lines }) => {
              if (!tags.name || tags.place || tags.boundary || tags.waterway) return;
              const line = lines[0];
              const middle = shape === 2
                ? [line.reduce((s, p) => s + p[0], 0) / line.length, line.reduce((s, p) => s + p[1], 0) / line.length]
                : line[Math.floor(line.length / 2)];
              if (view.contains(middle)) {
                wanted.push({ name: tags.name, at: middle, css: tags.highway ? "street-label" : "spot-label",
                  rank: tags.highway ? 11 : 10 });
              }
            });
          }
        }
      }
    }
    if (run !== labelRun) return;          // mapa sa medzitym posunula

    group.clearLayers();
    const taken = [];
    const names = new Set();
    let count = 0;
    wanted.sort((a, b) => a.rank - b.rank).forEach((label) => {
      if (count >= 45 || names.has(label.name)) return;
      const point = map.latLngToContainerPoint(label.at);
      const half = Math.min(110, label.name.length * 3.6 + 8);
      const box = [point.x - half, point.y - 11, point.x + half, point.y + 11];
      if (taken.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) return;
      taken.push(box);
      names.add(label.name);
      count += 1;
      const safe = label.name.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
      L.marker(label.at, { interactive: false, keyboard: false, icon: L.divIcon({ className: "",
        html: `<div class="label ${label.css}">${safe}</div>`, iconSize: [0, 0] }) }).addTo(group);
    });
  }

  /* ---------- zvyraznenie ---------- */
  function clipRing(ring, rect) {
    const [south, west, north, east] = rect;
    const last = ring[ring.length - 1];
    let points = ring.length > 1 && ring[0][0] === last[0] && ring[0][1] === last[1] ? ring.slice(0, -1) : ring;
    [[0, south, true], [0, north, false], [1, west, true], [1, east, false]].forEach(([axis, limit, above]) => {
      if (!points.length) return;
      const out = [];
      const isIn = (p) => above ? p[axis] >= limit : p[axis] <= limit;
      let previous = points[points.length - 1];
      points.forEach((point) => {
        if (isIn(point) !== isIn(previous)) {
          const t = (limit - previous[axis]) / (point[axis] - previous[axis]);
          out.push([previous[0] + t * (point[0] - previous[0]), previous[1] + t * (point[1] - previous[1])]);
        }
        if (isIn(point)) out.push(point);
        previous = point;
      });
      points = out;
    });
    return points.length > 2 ? points.concat([points[0]]) : [];
  }

  /* Useky ciary vnutri obdlznika; useky leziace na okraji (vznikli orezanim) sa vynechaju. */
  function visibleSegments(line, rect) {
    const [south, west, north, east] = rect;
    const near = (a, b) => Math.abs(a - b) < 1e-7;
    const parts = [];
    let current = null;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i];
      const b = line[i + 1];
      const dy = b[0] - a[0];
      const dx = b[1] - a[1];
      let t0 = 0;
      let t1 = 1;
      let hidden = false;
      [[-dy, a[0] - south], [dy, north - a[0]], [-dx, a[1] - west], [dx, east - a[1]]].forEach(([p, q]) => {
        if (p === 0) {
          if (q < 0) hidden = true;
        } else if (p < 0) t0 = Math.max(t0, q / p);
        else t1 = Math.min(t1, q / p);
      });
      const border = [[0, south], [0, north], [1, west], [1, east]]
        .some(([axis, limit]) => near(a[axis], limit) && near(b[axis], limit));
      if (hidden || t0 > t1 || border) { current = null; continue; }
      const start = [a[0] + t0 * dy, a[1] + t0 * dx];
      const end = [a[0] + t1 * dy, a[1] + t1 * dx];
      if (!current || t0 > 0) {
        current = [start];
        parts.push(current);
      }
      current.push(end);
      if (t1 < 1) current = null;
    }
    return parts;
  }

  const violet = { color: "#b79cff", weight: 3.5, fillColor: "#b79cff", fillOpacity: 0.2, interactive: false };

  function paintShape(group, type, lines, strokes) {
    if (type === "polygon") L.polygon(lines, { ...violet, stroke: false }).addTo(group);
    L.polyline(strokes, { color: "#14101f", weight: 7, opacity: 0.55, interactive: false }).addTo(group);
    L.polyline(strokes, { ...violet, fill: false }).addTo(group);
  }

  /* Zvyrazni objekt. Z balika sa zlozi aj zo susednych stvorcov. */
  async function highlight(group, item, pack, latlng, stillWanted) {
    group.clearLayers();
    const dot = () => L.circleMarker(latlng, { radius: 6, color: "#fff", weight: 2, fillColor: "#7c5cd6",
      fillOpacity: 1, interactive: false }).addTo(group);
    dot();
    if (!item) return;
    const { type, lines } = item.shape;
    if (type === "point") {
      L.circleMarker(lines[0][0], { ...violet, radius: 14 }).addTo(group);
    } else if (!pack) {
      paintShape(group, type, lines, lines);
    } else {
      const [row, column] = Store.cellOf(pack, latlng.lat, latlng.lng);
      const [stepLat, stepLon] = pack.cell;
      for (let r = row - 1; r <= row + 1; r++) {
        for (let c = column - 1; c <= column + 1; c++) {
          const records = await Store.cell(pack, r, c);
          if (!stillWanted()) return;
          const record = records.find((x) => x.kind === item.kind && x.number === item.number);
          if (!record) continue;
          const rect = [r * stepLat, c * stepLon, (r + 1) * stepLat, (c + 1) * stepLon];
          const fill = type === "polygon" ? record.lines.map((l) => clipRing(l, rect)).filter((l) => l.length) : [];
          const strokes = record.lines.flatMap((l) => visibleSegments(l, rect));
          if (fill.length || strokes.length) paintShape(group, type, fill, strokes);
        }
      }
    }
    group.eachLayer((layer) => { if (layer.options.fillColor === "#7c5cd6") group.removeLayer(layer); });
    dot();                                  // bod tuknutia ostava navrchu
  }

  return { PackLayer, labels, highlight };
})();
