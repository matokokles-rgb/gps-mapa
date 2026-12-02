// Ulozi subory appky v telefone, aby sa spustila aj bez signalu.
// Po kazdej uprave suborov appky treba zvysit cislo vo VERSION aj APP_VERSION v app.js a prepisat NOTES.
"use strict";

const VERSION = "gps-mapa-3.20";
const NOTES = [
  "3DF: tlačidlá majú nad sebou tmavý odstup, aby ich systémové rozmazanie iPhonu pri hornom okraji nezasiahlo.",
  "3DF: horný pás sa už nerozmazáva (3D obrazovka nie je fixná a hlavná appka sa úplne odstráni z vrstvy).",                    // text pre okno s upozornenim na tuto verziu
  "3DF: hlavná appka sa pod 3D pohľadom skryje, takže ju už nerozmazáva horný pás.",
  "3DF: horná a dolná lišta sú plne ostré a nepriehľadné, 3D pohľad je medzi nimi a nič ho neprekrýva.",
  "3DF: preťažený server s prázdnou odpoveďou sa už nepočíta ako „0 domov“; skúša sa ďalší server (štyri naraz).",
  "3DF: domy sa načítajú zo všetkých serverov naraz s časovým limitom, pri zlyhaní je tlačidlo ↻ Domy a v stave je dôvod chyby.",
  "Nové tlačidlo 3DF: 3D okolie bodu – schematické domy z OpenStreetMap, terén a satelit. Načítaš dráhu letu (SRT z DJI, GPX, CSV, JSON) a prehráš ju nad domami; úsek blízko budovy sa vyfarbí oranžovo a červene.",
  "3DR: pri výškach vrchov je aj ich názov.",
  "3DR: ukáže miesto a dolet dronu z hlavnej mapy, strohé výšky kopcov (aspoň 50 m nad miestom) a väčší sklon cez tlačidlá Sklon − a Sklon +.",
  "Nové tlačidlo 3DR: 3D reliéf okolo tvojej polohy. Jeden prst posúva, dva prsty otáčajú a nakláňajú, štipnutie približuje. Zobrazí aj dolet dronu.",
  "Pri štarte appka najprv ukáže okno Aktivujem kompas v mobile; po Pokračovať sa iPhone raz spýta na povolenie senzora smeru.",
  "Krížik v hornom okne Rádius len skryje okno (kruh, vietor a zóny ostanú). Ťuknutím na pole s vetrom sa okno vráti. Rádius zrušíš v Podrobnostiach vetra.",
  "Vlnovky: voda sa ukáže len v dosahu drona, modrou plochou alebo čiarou, s názvom, smerom toku a vzdialenosťou od štartu. Bez vody v dosahu to appka napíše.",
  "Ťuknutie na pole Okolie štartu vráti na mapu dolet, vietor a ostatné.",
  "Tlačidlo vlnoviek: modrou vrstvou vyznačí najbližšiu vodu (rieku, potok, jazero) cez internet, napíše názov a vzdialenosť od tvojho GPS.",
  "Tlačidlo Rieka funguje aj bez offline balíka (hľadá cez internet) a hlási, čo našlo.",
  "Kompas sa spustí aj na iPhone, ktorý hlási nízku presnosť; pri slabom signáli kompasu povie, čo robiť.",
  "Nové tlačidlo PEAK: obzor s názvami vrchov a vzdialenosťou od tvojej GPS, otáča sa s mobilom.",
  "V PEAK sa pozrieš aj z výšky drona (30, 50 alebo 120 m).",
  "Vietor priamo v mape a dolet drona podľa vetra a batérie.",
  "Počasie sa ukáže hneď, na kontrolu okolia sa už nečaká.",
];
const FILES = [
  "./", "index.html", "app.css", "app.js", "types.js", "data.js", "lookup.js", "draw.js", "sights.js", "drones.js",
  "airspace.js", "preflight.js", "zones.js", "wind.js", "pilot.js", "compass.js", "peak.js", "relief.js", "threedf.js",
  "zony_sk.json",
  "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
  "vendor/leaflet.js", "vendor/leaflet.css", "vendor/maplibre-gl.js", "vendor/maplibre-gl.css", "vendor/three.module.min.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(download());
});

/* Stiahne vsetky subory. Ak server este vydava stary app.js, instalacia zlyha a skusi sa nabuduce. */
async function download() {
  const cache = await caches.open(VERSION);
  await cache.addAll(FILES.map((url) => new Request(url, { cache: "reload" })));
  const code = await (await cache.match("app.js")).text();
  if (!code.includes(`APP_VERSION = "${VERSION.replace("gps-mapa-", "")}"`)) {
    await caches.delete(VERSION);
    throw new Error("subory novej verzie este nie su kompletne");
  }
}

/* Appka sa pyta na cislo verzie, alebo po potvrdeni v okne prepne na novu. */
self.addEventListener("message", (event) => {
  if (event.data === "info" && event.ports[0]) {
    event.ports[0].postMessage({ version: VERSION.replace("gps-mapa-", ""), notes: NOTES });
  }
  if (event.data === "apply") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith("gps-mapa-") && n !== VERSION)
      .map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

/* Iba vlastne subory appky. Mapy a udaje z internetu idu mimo tejto casti. */
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (new URL(request.url).pathname.endsWith("/zony_sk.json")) {
    event.respondWith(freshFirst(request));
    return;
  }
  event.respondWith(caches.open(VERSION)
    .then((cache) => cache.match(request, { ignoreSearch: true }))
    .then((saved) => saved || fetch(request)));
});

/* Uradne zony sa menia casto: najprv zo siete, bez signalu posledne ulozene. */
async function freshFirst(request) {
  const cache = await caches.open(VERSION);
  try {
    const response = await fetch(request.url, { cache: "no-cache", signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`chyba ${response.status}`);
    await cache.put("zony_sk.json", response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match("zony_sk.json");
    if (saved) return saved;
    throw error;
  }
}
