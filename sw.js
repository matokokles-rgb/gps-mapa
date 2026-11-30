// Ulozi subory appky v telefone, aby sa spustila aj bez signalu.
// Po kazdej uprave suborov appky treba zvysit cislo vo VERSION, inak telefon drzi stare.
"use strict";

const VERSION = "gps-mapa-2.4";
const FILES = [
  "./", "index.html", "app.css", "app.js", "types.js", "data.js", "lookup.js", "draw.js", "sights.js", "drones.js",
  "preflight.js", "zones.js", "pilot.js",
  "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
  "vendor/leaflet.js", "vendor/leaflet.css",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION)
    .then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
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
