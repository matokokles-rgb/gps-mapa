# GPS mapa pre iPhone (1.0)

Appka ukáže, kde stojíš, nakreslí mapu a po ťuknutí opíše, čo je na tom mieste – rovnako ako
„GPS z klipu“ vo verzii 2.3. Klipy sa nevkladajú. S pripraveným balíkom funguje aj bez signálu.

**Stav: pred odovzdaním nebola spustená ani otestovaná, ani v PC, ani na iPhone.**

## Čo potrebuješ
- appku „GPS z klipu“ v `D:\AI\GPS_METADATA` (aspoň raz spustenú)
- iPhone s iOS 16.4 alebo novším (Nastavenia → Všeobecné → Informácie)
- bezplatný účet na GitHub (na umiestnenie appky na internet)

## Krok 1 – daj appku na internet (iba raz)
iPhone pustí appku k polohe iba zo zabezpečenej adresy `https`. Bezplatne to ide cez GitHub Pages.
Stránky GitHubu sú v angličtine, tlačidlá sa volajú takto:

1. Na `https://github.com` si vytvor účet (**Sign up**) a prihlás sa.
2. Vpravo hore **+** → **New repository**. Do **Repository name** napíš `gps-mapa`, nechaj **Public**,
   klikni **Create repository**.
3. Klikni na odkaz **uploading an existing file**.
4. V Prieskumníkovi otvor `D:\AI\GPS_METADATA\iphone`, označ **všetko vnútri** (aj priečinok `vendor`)
   a pretiahni to myšou do okna prehliadača. Potom **Commit changes**.
5. **Settings** → vľavo **Pages** → **Source: Deploy from a branch** → **Branch: main**, priečinok
   **/ (root)** → **Save**.
6. O pár minút bude appka na adrese `https://TVOJE_MENO.github.io/gps-mapa/`.

Repozitár je verejný: ktokoľvek môže vidieť kód appky. Tvoja poloha ani balíky v ňom nie sú.
**Balíky na GitHub nenahrávaj.**

## Krok 2 – pridaj appku na plochu iPhonu
1. V **Safari** otvor adresu z kroku 1.
2. Ťukni na **Zdieľať** → **Pridať na plochu** → **Pridať**.
3. Otvor appku z ikony na ploche (prvý raz so signálom) a **povoľ polohu**.
4. V okne Balíky počkaj na vetu „Appka je uložená v telefóne“.

## Krok 3 – priprav balík v PC
1. Spusti `D:\AI\GPS_METADATA\BALIK_PRE_IPHONE.bat`.
2. Ak chceš ďalšiu krajinu, napíš jej kód (napr. `IT`), inak stlač Enter.
3. Zadaj súradnice stredu s bodkou (napr. `46.33790, 13.55230`), okolie v km (1 až 30, odporúčam
   začať s 10) a názov.
4. Hotový súbor je v `D:\AI\GPS_METADATA\balik\`.

Pri hraniciach (napríklad Soča blízko Talianska) obsahuje balík len krajiny, ktoré máš v PC.

## Krok 4 – prenes balík do iPhonu
1. Súbor `.gpsbalik` nahraj napríklad na iCloud Drive alebo Google Drive.
2. V iPhone ho ulož do appky **Súbory** (najlepšie **V mojom iPhone**), kým máš signál.
3. V appke ťukni vpravo dole na ikonu vrstiev (**Balíky**) → **Pridať balík zo súborov** → vyber súbor.
4. Po uložení ho už v Súboroch nepotrebuješ.

**Pred cestou k vode vyskúšaj appku doma v režime Lietadlo.**

## Ovládanie
- **Kde som** – súradnice, presnosť, výška, dedina a obec, najbližšia rieka so smerom toku,
  najbližšie miesta.
- **Ťuknutie do mapy** (priblíženej) – karta s údajmi o objekte; ďalšie objekty sú dole v zozname.
- Čiarka hore na paneli ho zväčší alebo zmenší.
- Vpravo dole: balíky, rieka (zapne šípky toku), moja poloha. Pri otvorenom paneli sú skryté,
  zavri ho krížikom.
- Hore: mapa **Offline** (z balíka), **OSM** a **Satelit** (obe potrebujú signál).

## Bez signálu
| Funguje | Nefunguje |
|---|---|
| poloha z GPS, mapa z balíka, údaje po ťuknutí, rieka, miesta | satelit a mapa OSM, nové opisy z Wikipédie, miesta mimo balíka |

Opis z Wikipédie, ktorý si už raz otvoril, appka 30 dní používa z pamäte (potom ho obnoví, keď
je signál; bez signálu ostane starý). Prvé zistenie polohy môže bez signálu trvať dlhšie.

## Rozdiely oproti appke v PC
- Offline mapa je jednoduchšia kresba z údajov OpenStreetMap, nie satelit ani plná mapa OSM.
  Nemá vrstevnice a popisy ciest sú až pri veľkom priblížení.
- Najbližšie miesta sa berú z OpenStreetMap (v PC z GeoNames) a šípka ukazuje smer **od teba k miestu**.
- Appka nezaznamenáva trasu a na pozadí polohu nesleduje.

## Internet a súkromie
- Keď je miesto v balíku, súradnice sa pri hľadaní nikam neposielajú.
- Mimo balíka sa vodné toky berú z mapových dlaždíc OpenFreeMap (https://openfreemap.org,
  © OpenMapTiles, údaje OpenStreetMap). Služba sa dozvie, ktorý štvorec mapy appka sťahuje.
- Mimo balíka (so signálom) sa súradnice ťuknutia pošlú službe Overpass (overpass.private.coffee, náhradne overpass-api.de; objekty na mieste vrátane
  vodných tokov) a službe Nominatim (obec). Pravidlá služby Nominatim
 
  (https://operations.osmfoundation.org/policies/nominatim/): najviac 1 požiadavka za sekundu, iba na
  ťuknutie používateľa, odpovede ukladať, uvádzať OpenStreetMap, žiadne hromadné vyhľadávanie.
  Appka to dodržiava; platí to pre každého, kto ju používa.
- Mapa OSM sa riadi pravidlami https://operations.osmfoundation.org/policies/tiles/ (nesmie sa
  hromadne sťahovať dopredu, preto je offline mapa z balíka).
- Údaje © OpenStreetMap contributors (ODbL), opisy Wikidata a Wikipédia (CC BY-SA).

## Dôležité
- iPhone môže údaje webovej appky vymazať, ak vymažeš ikonu z plochy alebo dáta webov v Safari.
  Súbor balíka si preto nechaj v PC.
- Po úprave súborov appky na GitHube ju v iPhone otvor so signálom, zavri a otvor znova.
- Ak niečo nejde, pošli snímku obrazovky a napíš, čo si urobil.
