// Kompas pre pilota: mapa sa toci podla mobilu, takze to, co je hore, je pred tebou.
// Dole je napisane, aka zona lezi tym smerom a ako daleko. Farby cita zo zones.js (Zones.ahead).
// Pouziva premenne z app.js: map, me, flight, activeLayer.
"use strict";

const Compass = (() => {
  const NAMES = ["sever", "severovýchod", "východ", "juhovýchod", "juh", "juhozápad", "západ", "severozápad"];
  const COLORS = {
    green: { title: "Zelená", meaning: "povolené za bežných pravidiel" },
    orange: { title: "Oranžová", meaning: "neisté, najprv over" },
    red: { title: "Červená", meaning: "zákaz alebo len s povolením" },
  };
  const LETTERS = [["S", 0], ["V", 90], ["J", 180], ["Z", 270]];

  let active = false;
  let target = null;          // posledny smer zo senzora v stupnoch; null = este ziadny
  let shown = 0;              // vyhladeny smer, ktory je prave na obrazovke
  let accuracy = 0;           // presnost z iPhonu v stupnoch; zaporna = nenakalibrovany
  let steep = false;          // mobil je drzany prilis zvislo
  let denied = false;
  let started = 0;
  let frame = 0;
  let written = 0;
  let closer = 0;             // o kolko priblizit oproti celemu doletu
  let spot = null;            // bod, okolo ktoreho sa mapa toci
  let before = null;          // pohlad mapy pred zapnutim
  let lock = null;            // aby displej nezhasol

  const screenAngle = () => (screen.orientation ? screen.orientation.angle : window.orientation) || 0;
  const turn = (from, to) => ((to - from) % 360 + 540) % 360 - 180;

  function onOrientation(event) {
    let heading = null;
    if (typeof event.webkitCompassHeading === "number") {
      accuracy = event.webkitCompassAccuracy;
      // iPhone niekedy hlasi presnost -1 aj pri pouzitelnom smere; smer berieme, upozornenie ostane v texte
      if (event.webkitCompassHeading >= 0) heading = event.webkitCompassHeading;
    } else if (event.alpha !== null && (event.absolute || event.type === "deviceorientationabsolute")) {
      heading = 360 - event.alpha;
    }
    if (heading === null) return;
    steep = Math.abs(event.beta || 0) > 65;
    const next = (heading + screenAngle() + 360) % 360;
    if (target === null) shown = next;
    target = next;
  }

  const EVENTS = ["deviceorientationabsolute", "deviceorientation"];

  async function keepAwake() {
    try {
      lock = navigator.wakeLock ? await navigator.wakeLock.request("screen") : null;
      if (!active && lock) lock.release();
    } catch (error) {
      lock = null;                // starsi telefon: displej moze zhasnut ako inokedy
    }
  }

  /* Bod, od ktoreho sa ukazuje: moja poloha, ak som v kruhu doletu, inak miesto startu. */
  function origin() {
    const mine = me && Lookup.distance(me.lat, me.lon, flight.lat, flight.lon) < flight.radius - 5;
    return mine ? { lat: me.lat, lon: me.lon, mine: true } : { lat: flight.lat, lon: flight.lon, mine: false };
  }

  /* Zvacsi mapu na stvorec okolo bodu otacania, aby pri otoceni neostali prazdne rohy. */
  function layout() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const top = $("#compass-top").getBoundingClientRect().bottom;
    const bottom = $("#compass-card").getBoundingClientRect().top;
    const pivot = { x: width / 2, y: top + (bottom - top) * 0.6 };
    const reach = Math.ceil(Math.hypot(width / 2, Math.max(pivot.y, height - pivot.y)));
    Object.assign($("#map").style, { left: `${pivot.x - reach}px`, top: `${pivot.y - reach}px`,
      right: "auto", bottom: "auto", width: `${2 * reach}px`, height: `${2 * reach}px` });
    Object.assign($("#compass-me").style, { left: `${pivot.x}px`, top: `${pivot.y}px` });
    map.invalidateSize({ pan: false, animate: false });
    spot = { ...spot, space: Math.max(90, Math.min(width / 2 - 12, pivot.y - top - 8)) };
    center(true);
  }

  /* Vystredi mapu na bod otacania; priblizenie tak, aby bol vidno cely dolet pred tebou. */
  function center(force) {
    const next = origin();
    if (!force && spot.mine === next.mine && Lookup.distance(spot.lat, spot.lon, next.lat, next.lon) < 3) return;
    spot = { ...spot, ...next };
    const whole = Math.log2(spot.space * 40075017 * Math.cos(spot.lat * Math.PI / 180) / (256 * flight.radius));
    map.setView([spot.lat, spot.lon], Math.min(18, Math.max(9, whole + closer)), { animate: false });
  }

  const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

  /* Veta o tom, co lezi pred tebou. Cervena ma prednost, aj ked pred nou je este oranzovy okraj. */
  function headline(parts, mine) {
    if (!parts.length) return { color: "orange", title: "Si na okraji doletu", text: "Týmto smerom už appka nič neukazuje." };
    const [here, next] = parts;
    const far = (metres) => Lookup.formatDistance(metres);
    const red = parts.find((p, i) => i > 0 && p.color === "red");
    if (!next) {
      return { color: here.color, title: `${COLORS[here.color].title} až po okraj doletu`,
        text: `${far(here.to)} · ${COLORS[here.color].meaning}` };
    }
    if (here.color === "green") {
      const first = red || next;
      const sooner = red && red !== next ? ` Oranžová už o ${far(next.from)}.` : "";
      return { color: first.color, title: `${COLORS[first.color].title} o ${far(first.from)}`,
        text: `${capital(COLORS[first.color].meaning)}.${sooner || " Dovtedy zelená."}` };
    }
    const more = red && red !== next && here.color !== "red" ? ` Červená o ${far(red.from)}.` : "";
    return { color: here.color,
      title: `${mine ? "Si" : "Štart je"} v zóne: ${COLORS[here.color].title.toLowerCase()}`,
      text: `${capital(COLORS[here.color].meaning)}. Týmto smerom o ${far(next.from)}: `
        + `${COLORS[next.color].title.toLowerCase()}.${more}` };
  }

  /* Vypise smer a to, co lezi pred tebou. */
  function write() {
    const heading = Math.round((shown % 360 + 360) % 360) % 360;
    let direction = `${NAMES[Math.round(heading / 45) % 8]} ${heading}°`;
    let note = spot.mine ? "Hore je smer, kam mieri mobil." : "Od miesta štartu. Hore je smer, kam mieri mobil.";
    if (denied) {
      direction = "Kompas nie je povolený";
      note = "Zavri appku úplne, otvor ju znova a povoľ Pohyb a orientáciu.";
    } else if (target === null) {
      direction = "Hľadám kompas…";
      note = Date.now() - started > 4000 ? "Smer z telefónu nechodí. Pohni mobilom v tvare osmičky alebo appku zavri a otvor."
        : "Chvíľu počkaj.";
    } else if (accuracy > 30) {
      note = "Kompas je nepresný: pohni mobilom v tvare osmičky.";
    } else if (steep) {
      note = "Drž mobil viac naplocho.";
    }
    $("#compass-dir").textContent = direction;
    $("#compass-note").textContent = note;
    $("#compass-wind").textContent = Wind.sentence(target !== null && !denied ? heading : null);

    // bez smeru zo senzora by veta "pred tebou" klamala
    const known = target !== null && !denied;
    const parts = known ? Zones.ahead(spot.lat, spot.lon, heading) : [];
    const result = known ? headline(parts, spot.mine)
      : { color: "none", title: "Smer nepoznám", text: "Mapa je otočená na sever." };
    $("#compass-card").dataset.color = result.color;
    $("#compass-ahead").textContent = result.title;
    $("#compass-text").textContent = result.text;
    const length = parts.length ? parts[parts.length - 1].to : 0;
    $("#compass-bar").innerHTML = parts.map((p) =>
      `<i class="${p.color}" style="flex:${((p.to - p.from) / length).toFixed(4)}"></i>`).join("");
    $("#compass-from").textContent = spot.mine ? "ty" : "štart";
    $("#compass-end").textContent = length ? Lookup.formatDistance(length) : "";
    $("#compass-credit").textContent = activeLayer === "sat" ? "© Esri, Maxar" : "© OpenStreetMap";
  }

  function rotate() {
    $("#map").style.transform = `rotate(${-shown}deg)`;
    LETTERS.forEach(([letter, angle]) => {
      const at = (angle - shown) * Math.PI / 180;
      const mark = $(`#compass-${letter}`);
      mark.setAttribute("x", (50 + 33 * Math.sin(at)).toFixed(1));
      mark.setAttribute("y", (50 - 33 * Math.cos(at)).toFixed(1));
    });
    $("#compass-north").setAttribute("transform", `rotate(${(-shown).toFixed(1)} 50 50)`);
  }

  function tick(time) {
    if (!active) return;
    if (target !== null) shown += turn(shown, target) * 0.18;
    rotate();
    if (time - written > 200) {
      written = time;
      center(false);
      write();
    }
    frame = requestAnimationFrame(tick);
  }

  function start() {
    if (active || !flight) return;
    // iPhone sa na kompas pyta iba priamo po tuknuti, preto je to prva vec
    const Sensor = window.DeviceOrientationEvent;
    const asked = Sensor && typeof Sensor.requestPermission === "function"
      ? Sensor.requestPermission().catch(() => "denied") : Promise.resolve("granted");
    closeSheet();
    active = true;
    target = null;
    shown = 0;
    accuracy = 0;
    steep = false;
    denied = false;
    closer = 0;
    written = 0;
    started = Date.now();
    follow = false;
    updateLocateButton();
    before = { center: map.getCenter(), zoom: map.getZoom(), snap: map.options.zoomSnap };
    map.options.zoomSnap = 0;
    document.body.classList.add("compass-on");
    $("#compass").hidden = false;
    spot = origin();
    layout();
    write();
    asked.then((answer) => {
      if (!active) return;
      denied = answer !== "granted";
      if (!denied) EVENTS.forEach((type) => window.addEventListener(type, onOrientation));
    });
    keepAwake();
    frame = requestAnimationFrame(tick);
  }

  function stop() {
    if (!active) return;
    active = false;
    cancelAnimationFrame(frame);
    EVENTS.forEach((type) => window.removeEventListener(type, onOrientation));
    if (lock) lock.release().catch(() => {});
    lock = null;
    document.body.classList.remove("compass-on");
    $("#compass").hidden = true;
    ["left", "top", "right", "bottom", "width", "height", "transform"].forEach((name) => {
      $("#map").style[name] = "";
    });
    map.invalidateSize({ pan: false, animate: false });
    map.options.zoomSnap = before.snap;
    map.setView(before.center, before.zoom, { animate: false });
  }

  function zoom(step) {
    if (!active) return;
    closer = Math.min(3, Math.max(-1, closer + step));
    center(true);
  }

  window.addEventListener("resize", () => { if (active) layout(); });
  document.addEventListener("visibilitychange", () => {
    if (active && document.visibilityState === "visible") keepAwake();
  });

  return { start, stop, zoom };
})();
