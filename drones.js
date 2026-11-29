// Parametre dronov DJI z webu vyrobcu (zistene v novembri 2026).
// Su to laboratorne cisla: bez vetra, pri hladine mora, bateria sa vyletala do konca.
"use strict";

/* Jeden dron: name, group, weight, vmax (km/h), maxWind (km/h, prepocet z m/s zaokruhleny nadol), url zdroja,
   own = vlastna rychlost s rezervou, prefer = profil ponuknuty ako prvy, note = poznamka.
   Bateria: minutes pri rychlosti speed (guess = rychlost, pri ktorej to DJI meral, nie je overena),
   km = dolet jednym smerom, kmSpeed = rychlost, pri ktorej ho DJI meral. Chybajuce udaje su neoverene. */
const DRONES = (() => {
  const GOGGLES = "Pri lietaní s okuliarmi (FPV) musí vedľa teba stáť pozorovateľ, ktorý drona vidí.";
  const FAST = "Pri rýchlom lietaní vydrží batéria výrazne kratšie.";
  const NOT_EU = "Batériu Plus DJI v Európe nepredáva.";
  const SOME = "Batéria Plus sa predáva iba v niektorých krajinách.";
  const one = (minutes, speed, km, kmSpeed, more) =>
    [{ id: "std", name: "Štandardná batéria", minutes, speed, km, kmSpeed, ...more }];
  const two = (std, plus) => [
    { id: "std", name: "Štandardná batéria", ...std },
    { id: "plus", name: "Batéria Plus", heavy: true, ...plus },
  ];
  const guess = { guess: true };
  const page = (path) => `https://www.dji.com/${path}`;
  const MINI_GUIDE = "https://support.dji.com/help/content?customId=en-us03400007462&spaceId=34&re=US&lang=en";

  return {
    /* Mavic */
    m3p: { name: "DJI Mavic 3 Pro", group: "Mavic", weight: "958 g (Cine 963 g)", vmax: 75, maxWind: 43, own: 35,
      batteries: one(43, 32.4, 28, 50.4), url: page("mavic-3-pro/specs") },
    m4p: { name: "DJI Mavic 4 Pro", group: "Mavic", weight: "1063 g", vmax: 90, maxWind: 43,
      batteries: one(51, 32.4, 0, 0, guess), url: page("nl/support/product/mavic-4-pro") },
    m3c: { name: "DJI Mavic 3 Classic", group: "Mavic", weight: "895 g", vmax: 75, maxWind: 43,
      batteries: one(46, 32.4, 30, 50.4), url: page("mavic-3-classic/specs") },
    m3: { name: "DJI Mavic 3", group: "Mavic", vmax: 75, maxWind: 43,
      batteries: one(46, 32.4), url: page("sk/mavic-3/specs") },
    mpp: { name: "DJI Mavic Pro Platinum", group: "Mavic", vmax: 65,
      batteries: one(30, 25, 15), url: page("support/product/mavic-pro-platinum") },
    mp: { name: "DJI Mavic Pro", group: "Mavic", vmax: 65,
      batteries: one(27, 25, 13, 50), url: page("mavic/info") },

    /* Air */
    air2s: { name: "DJI Air 2S", group: "Air", weight: "595 g", vmax: 68, maxWind: 38,
      batteries: one(31, 32.4, 18.5), url: page("support/product/air-2s") },
    air3s: { name: "DJI Air 3S", group: "Air", weight: "724 g", vmax: 75, maxWind: 43,
      batteries: one(45, 32.4, 32, 48.6), url: page("air-3s/specs") },
    air3: { name: "DJI Air 3", group: "Air", weight: "720 g", vmax: 75, maxWind: 43,
      batteries: one(46, 28.8, 32), url: page("support/product/air-3") },
    air2: { name: "DJI Mavic Air 2", group: "Air", weight: "570 g", vmax: 68, maxWind: 29,
      batteries: one(34, 25, 18.5, 0, guess), url: page("support/product/mavic-air-2"),
      note: "Vietor: DJI udáva 29 až 38 km/h, appka počíta s nižšou hodnotou." },
    air1: { name: "DJI Mavic Air", group: "Air", weight: "430 g", vmax: 68, maxWind: 29,
      batteries: one(21, 25, 10), url: page("support/product/mavic-air"),
      note: "Vietor: DJI udáva 29 až 38 km/h, appka počíta s nižšou hodnotou." },

    /* Mini */
    mini5p: { name: "DJI Mini 5 Pro", group: "Mini", weight: "do 250 g (trieda C0)", vmax: 64,
      batteries: two({ minutes: 36, speed: 21.6, km: 21, guess: true },
        { minutes: 52, speed: 21.6, km: 32, guess: true, region: NOT_EU }),
      url: page("nl/support/product/mini-5-pro") },
    mini4p: { name: "DJI Mini 4 Pro", group: "Mini", weight: "do 249 g", vmax: 57, maxWind: 38,
      batteries: two({ minutes: 34, speed: 21.6, km: 18, kmSpeed: 40.7 },
        { minutes: 45, speed: 21.6, km: 25, kmSpeed: 44.3, region: NOT_EU }),
      url: page("support/product/mini-4-pro") },
    mini3p: { name: "DJI Mini 3 Pro", group: "Mini", weight: "do 249 g", vmax: 57, maxWind: 38,
      batteries: two({ minutes: 34, speed: 21.6, km: 18, kmSpeed: 43.2 },
        { minutes: 47, speed: 21.6, km: 25, kmSpeed: 43.2, weight: "asi 290 g", region: SOME }),
      url: page("support/product/mini-3-pro") },
    mini3: { name: "DJI Mini 3", group: "Mini", weight: "do 249 g",
      batteries: two({ minutes: 38, speed: 21.6, km: 18 }, { minutes: 51, speed: 21.6, km: 25, region: SOME }),
      url: page("mini-3/specs") },
    mini4k: { name: "DJI Mini 4K / Mini 2 SE", group: "Mini", weight: "do 249 g", vmax: 57, maxWind: 38,
      batteries: one(31, 21.6, 0, 0, guess), url: page("mini-2-se/specs") },
    mini2: { name: "DJI Mini 2", group: "Mini", weight: "do 249 g",
      batteries: one(31, 21.6, 0, 0, guess), url: MINI_GUIDE },
    minise: { name: "DJI Mini SE", group: "Mini", weight: "do 249 g", maxWind: 28,
      batteries: one(30, 21.6, 0, 0, guess), url: MINI_GUIDE },
    mavicmini: { name: "DJI Mavic Mini", group: "Mini",
      batteries: one(30, 21.6, 0, 0, guess), url: page("uk/support/product/mavic-mini") },

    /* Lito, Flip, Neo */
    litox1: { name: "DJI Lito X1", group: "Lito, Flip, Neo", weight: "249 g",
      batteries: two({ minutes: 36, speed: 21.6, km: 21, guess: true },
        { minutes: 52, speed: 21.6, km: 32, guess: true }),
      url: page("global/products/comparison-consumer-drones") },
    lito1: { name: "DJI Lito 1", group: "Lito, Flip, Neo",
      batteries: one(36, 21.6), url: "https://store.dji.com/ph/product/dji-lito-1" },
    flip: { name: "DJI Flip", group: "Lito, Flip, Neo", weight: "do 249 g", vmax: 43, maxWind: 38,
      batteries: one(31, 21.6, 14, 32.4), url: page("support/product/flip") },
    neo2: { name: "DJI Neo 2", group: "Lito, Flip, Neo", maxWind: 38, prefer: "range",
      batteries: one(19, 21.6, 7, 32.4, guess), url: page("nl/support/product/neo-2") },
    neo: { name: "DJI Neo", group: "Lito, Flip, Neo", weight: "asi 135 g", vmax: 57, maxWind: 28, prefer: "range",
      batteries: one(18, 7.2, 7, 28.8), url: page("neo/specs") },

    /* FPV */
    fpv: { name: "DJI FPV", group: "FPV", weight: "asi 795 g", vmax: 140, maxWind: 39,
      batteries: one(20, 40, 16.8), url: page("dji-fpv/specs"),
      note: `Vietor: DJI udáva 39 až 49 km/h, appka počíta s nižšou hodnotou. ${FAST} ${GOGGLES}` },
    avata360: { name: "DJI Avata 360", group: "FPV", weight: "asi 455 g", vmax: 64, maxWind: 38,
      batteries: one(23, 21.6, 0, 0, guess), url: page("de/support/product/avata-360"), note: `${FAST} ${GOGGLES}` },
    avata2: { name: "DJI Avata 2", group: "FPV", weight: "asi 377 g", vmax: 97, maxWind: 38,
      batteries: one(23, 21.6, 13, 43.2), url: page("avata-2/specs"), note: `${FAST} ${GOGGLES}` },
    avata: { name: "DJI Avata", group: "FPV", weight: "asi 410 g", vmax: 97, maxWind: 38,
      batteries: one(18, 21.6, 11.6, 0, guess), url: page("support/product/avata"),
      note: `18 min je údaj DJI pre visenie. ${FAST} ${GOGGLES}` },

    other: { name: "Iný dron", group: "Ostatné" },
  };
})();
