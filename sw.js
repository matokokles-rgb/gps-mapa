// Ulozi subory appky v telefone, aby sa spustila aj bez signalu.
// Po kazdej uprave suborov appky treba zvysit cislo vo VERSION aj APP_VERSION v app.js a prepisat NOTES.
"use strict";

const VERSION = "gps-mapa-2.9";
const NOTES = [                    // text pre okno s upozornenim na tuto verziu
  "Keď priamo na bode voda nie je, ukáže sa Voda v okolí do 500 m s názvami a vyznačením v mape.",
  "Číslo verzie vidíš na úvodnej obrazovke aj vpravo hore pod menom.",
  "Appka pri spustení sama overí, či je novšia verzia, stiahne ju a upozorní ťa.",
];
const FILES = [
  "./", "index.html", "app.css", "app.js", "types.js", "data.js", "lookup.js", "draw.js", "sights.js", "drones.js",
  "preflight.js", "zones.js", "pilot.js",
  "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
  "vendor/leaflet.js", "vendor/leaflet.css",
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
  event.respondWith(caches.open(VERSION)
    .then((cache) => cache.match(request, { ignoreSearch: true }))
    .then((saved) => saved || fetch(request)));
});
