# Technický popis – GPS mapa pre iPhone

Webová appka (PWA) bez servera a bez zostavovania: čisté HTML, CSS a JavaScript, Leaflet 1.9.4
(`vendor\`, licencia BSD-2). Balíky pripravuje `..\balik.py` v PC.

| Súbor | Úloha |
|---|---|
| `index.html`, `app.css` | obrazovka a vzhľad |
| `app.js` | poloha, ovládanie, karta po ťuknutí, „Kde som“, rieka, balíky |
| `data.js` | import balíka, IndexedDB, rozbaľovanie častí, cache odpovedí z internetu |
| `lookup.js` | výber objektov, dedina a obec, miesta, rieka, Nominatim, Wikipédia |
| `draw.js` | offline mapa (canvas dlaždice), popisy, zvýraznenie objektu |
| `types.js` | slovenské názvy druhov objektov, vygenerované z `..\objekty.py` |
| `sw.js` | uloženie súborov appky na použitie bez signálu |
| `drones.js` | údaje o dronoch |
| `airspace.js` | úradné zóny, pravidlá troch farieb, verdikt, štátna hranica (bez kreslenia) |
| `zones.js` | farebná mapa v kruhu doletu a vrstva ZÓNY |
| `preflight.js` | počasie, Kp, doklady, objekty z Overpass, otázka pre AI a čítanie odpovede |
| `pilot.js` | sprievodca „Prelet dronom“ |
| `compass.js` | kompas: otáčanie mapy podľa mobilu a zóna pred pilotom |
| `tools/zony.py` | prevod úradného KML (ZIP) na `zony_sk.json` |
| `.github/workflows/zony.yml` | denné spustenie prevodníka |
| `manifest.webmanifest`, `icon-*.png` | názov a ikona na ploche |
| `..\balik.py`, `..\BALIK_PRE_IPHONE.bat` | export oblasti z `data\mapa\<KOD>.sqlite` |

## Kompas (`compass.js`)

Mapa sa v režime kompasu zväčší na štvorec okolo bodu otáčania a otáča sa cez CSS `transform`; ťukanie a posúvanie
sú vtedy vypnuté. Smer: na iPhone `webkitCompassHeading` (po `DeviceOrientationEvent.requestPermission()` priamo po
ťuknutí), inde `deviceorientationabsolute`; pripočíta sa natočenie displeja. Magnetická deklinácia sa neopravuje.
Čo leží pred pilotom, zisťuje `Zones.ahead()`: celý kruh nakreslí do obrázka tými istými pravidlami ako mapu
a prečíta farby na priamke daným smerom.

## Formát balíka `.gpsbalik`
`GPSBALIK1\n`, 4 bajty dĺžka hlavičky (little endian), hlavička JSON (`format`, `name`, `center`,
`radius_km`, `bbox`, `cell`, `created`, `countries`, `chunks` = názov → [posun, dĺžka]), za ňou časti,
každá samostatne gzip JSON:

- `c/<riadok>_<stĺpec>` – štvorec 0,02° × 0,03°; záznam `[druh n/w/r, OSM číslo, tvar 0 bod / 1 čiara /
  2 plocha, plocha v m², značky, čiary]`. Geometria je orezaná na štvorec s presahom 250 m, preto na
  hľadanie (dosah 150 m) stačí jeden štvorec.
- `overview` – zjednodušené hlavné cesty, rieky, vody a lesy pre priblíženie pod 13
- `places` – sídla do 30 km za okrajom: `[place, názov, všetky názvy, šírka, dĺžka]`
- `spots` – vrchy, pramene, hrady, chaty a pod.
- `rivers` – pomenované rieky, potoky a kanály do 10 km za okrajom, poradie bodov = po prúde

Body sú celé čísla (stupne × 100 000), prvý absolútne, ďalšie ako rozdiel.

## Logika prenesená z verzie 2.3
`lookup.js` zodpovedá `objekty.py` (poradie objektov, územia, dedina z plochy sídla, adresy alebo
najbližšieho stredu), `reky.py` (najbližšia rieka, smer z bodov 150 m proti prúdu a po prúde)
a funkciám smeru a vzdialenosti z `miesta.py`. Pri zmene pravidiel v PC treba upraviť obe miesta.
Ak sa zmenia názvy druhov v `objekty.py`, treba prepísať aj `types.js`.

## Úložisko v telefóne
IndexedDB `gpsbalik`: `packs` (hlavičky), `chunks` (zbalené časti), `cache` (Nominatim, Wikipédia,
30 dní). Balík sa zapíše do `packs` až po uložení všetkých častí. V pamäti ostáva najviac 90 štvorcov.
Rozbaľovanie používa `DecompressionStream` (iOS 16.4+).

## Režim bez signálu
`sw.js` uloží súbory appky a podáva ich z cache. **Po každej úprave zvýš `VERSION`** v `sw.js`.
Dlaždice OSM a satelitu sa zámerne neukladajú.

## Farby pre drony
- Zdroj zón: `zony_sk.json` `{source, sourceDate, checked, zones:[{id, name, ban, kind, text, valid,
  low, high, height, box, shapes}]}`. `checked` je čas posledného overenia; po 7 dňoch nie je zelená.
- Zóna sa netýka letu, keď jej spodná hranica `low` ≥ plánovaná výška. Platnosť `range` sa porovnáva
  s oknom štart + 3 h, `hours` a `unknown` sú oranžové. Do 50 m za hranicou zóny je oranžová.
- Objekty z mapy hodnotí `Airspace.rate` podľa podkategórie (neznáma = najprísnejší odstup).
  Červená z mapy je iba zástavba do 150 m v A3.
- Zelená na mape: stvorčeky spojené so štartom bez prekročenia štátnej hranice (pás 500 m),
  s načítanou dlaždicou; štát overuje Overpass (`is_in`).
- `sw.js` berie `zony_sk.json` najprv zo siete, bez signálu z cache.

## Známe obmedzenia
- Neotestované.
- Pri viacerých balíkoch sa pre bod použije ten, v ktorom je ďalej od okraja; miesta a rieka sa
  berú iba z neho.
- Export veľkej oblasti potrebuje viac pamäte a času (polomer je obmedzený na 30 km).
