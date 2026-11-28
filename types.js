// Nazvy druhov objektov, prevzate z objekty.py appky v PC.
"use strict";
const T = {
 "TYPE_KEYS": [
  "man_made",
  "historic",
  "tourism",
  "amenity",
  "shop",
  "leisure",
  "natural",
  "waterway",
  "water",
  "aeroway",
  "aerialway",
  "railway",
  "highway",
  "place",
  "power",
  "barrier",
  "landuse",
  "craft",
  "office",
  "military",
  "emergency",
  "building",
  "public_transport",
  "boundary"
 ],
 "KEY_NAMES": {
  "man_made": "stavba",
  "historic": "historický objekt",
  "tourism": "turistický objekt",
  "amenity": "vybavenosť",
  "shop": "obchod",
  "leisure": "oddychová plocha",
  "natural": "prírodný útvar",
  "waterway": "vodný tok",
  "water": "vodná plocha",
  "aeroway": "letecký objekt",
  "aerialway": "lanovka",
  "railway": "železničný objekt",
  "highway": "cesta",
  "place": "miesto",
  "power": "elektrické zariadenie",
  "barrier": "prekážka",
  "landuse": "využitie pôdy",
  "craft": "remeselná prevádzka",
  "office": "kancelária",
  "military": "vojenský objekt",
  "emergency": "záchranné zariadenie",
  "building": "budova",
  "public_transport": "verejná doprava",
  "boundary": "územie"
 },
 "TYPES": {
  "man_made": {
   "bridge": "most",
   "pier": "mólo",
   "tower": "veža",
   "mast": "stožiar",
   "water_tower": "vodojem",
   "storage_tank": "nádrž",
   "silo": "silo",
   "chimney": "komín",
   "water_well": "studňa",
   "dyke": "hrádza",
   "wastewater_plant": "čistiareň odpadových vôd",
   "water_works": "vodáreň",
   "cross": "kríž",
   "embankment": "násyp",
   "survey_point": "geodetický bod",
   "pipeline": "potrubie",
   "adit": "štôlňa",
   "groyne": "výhon (hrádzka v toku)",
   "works": "závod",
   "windmill": "veterný mlyn"
  },
  "historic": {
   "castle": "hrad alebo zámok",
   "ruins": "zrúcanina",
   "memorial": "pamätník",
   "monument": "monument",
   "archaeological_site": "archeologické nálezisko",
   "wayside_cross": "prícestný kríž",
   "wayside_shrine": "božia muka",
   "fort": "pevnosť",
   "tomb": "hrobka",
   "building": "historická budova",
   "church": "historický kostol",
   "mine": "baňa",
   "boundary_stone": "hraničný kameň",
   "trench": "zákop",
   "bunker": "bunker",
   "yes": "historický objekt"
  },
  "tourism": {
   "alpine_hut": "horská chata",
   "wilderness_hut": "útulňa",
   "camp_site": "kemping",
   "caravan_site": "miesto pre karavany",
   "hotel": "hotel",
   "guest_house": "penzión",
   "apartment": "apartmán",
   "hostel": "hostel",
   "chalet": "chata",
   "motel": "motel",
   "museum": "múzeum",
   "viewpoint": "vyhliadka",
   "information": "informácie pre turistov",
   "gallery": "galéria",
   "picnic_site": "piknikové miesto",
   "attraction": "turistická atrakcia",
   "artwork": "umelecké dielo"
  },
  "amenity": {
   "restaurant": "reštaurácia",
   "cafe": "kaviareň",
   "bar": "bar",
   "pub": "krčma",
   "fast_food": "rýchle občerstvenie",
   "parking": "parkovisko",
   "school": "škola",
   "place_of_worship": "bohoslužobné miesto",
   "kindergarten": "materská škola",
   "fuel": "čerpacia stanica",
   "bank": "banka",
   "atm": "bankomat",
   "pharmacy": "lekáreň",
   "hospital": "nemocnica",
   "doctors": "lekár",
   "post_office": "pošta",
   "townhall": "obecný úrad",
   "fire_station": "hasičská stanica",
   "police": "polícia",
   "grave_yard": "cintorín",
   "drinking_water": "pitná voda",
   "toilets": "WC",
   "shelter": "prístrešok",
   "bench": "lavička",
   "waste_basket": "odpadkový kôš",
   "recycling": "zber odpadu",
   "waste_disposal": "kontajner",
   "fountain": "fontána",
   "community_centre": "kultúrny dom",
   "library": "knižnica",
   "bus_station": "autobusová stanica",
   "charging_station": "nabíjacia stanica",
   "boat_rental": "požičovňa člnov",
   "hunting_stand": "poľovnícky posed"
  },
  "shop": {
   "supermarket": "supermarket",
   "convenience": "potraviny",
   "bakery": "pekáreň",
   "fishing": "rybárske potreby",
   "butcher": "mäsiarstvo",
   "hairdresser": "kaderníctvo"
  },
  "leisure": {
   "park": "park",
   "pitch": "ihrisko",
   "playground": "detské ihrisko",
   "garden": "záhrada",
   "swimming_pool": "bazén",
   "marina": "prístav",
   "slipway": "miesto na spúšťanie člnov",
   "nature_reserve": "prírodná rezervácia",
   "fishing": "rybárske miesto",
   "sports_centre": "športové centrum",
   "stadium": "štadión",
   "picnic_table": "piknikový stôl",
   "firepit": "ohnisko",
   "swimming_area": "miesto na kúpanie"
  },
  "natural": {
   "water": "vodná plocha",
   "wood": "les",
   "scrub": "kroviny",
   "grassland": "trávnatá plocha",
   "heath": "vresovisko",
   "shingle": "štrkový breh",
   "sand": "piesočnatá plocha",
   "beach": "pláž",
   "bare_rock": "holá skala",
   "rock": "skala",
   "stone": "balvan",
   "scree": "skalná sutina",
   "cliff": "skalná stena",
   "peak": "vrch",
   "saddle": "sedlo",
   "ridge": "hrebeň",
   "valley": "údolie",
   "spring": "prameň",
   "cave_entrance": "vstup do jaskyne",
   "tree": "strom",
   "tree_row": "stromoradie",
   "wetland": "mokraď",
   "waterfall": "vodopád",
   "gorge": "tiesňava",
   "glacier": "ľadovec",
   "bay": "zátoka",
   "reef": "útes",
   "sinkhole": "závrt"
  },
  "waterway": {
   "river": "rieka",
   "stream": "potok",
   "canal": "kanál",
   "ditch": "priekopa",
   "waterfall": "vodopád",
   "drain": "odvodňovací kanál",
   "weir": "hať",
   "dam": "priehrada",
   "rapids": "pereje",
   "lock_gate": "plavebná komora",
   "riverbank": "koryto rieky"
  },
  "water": {
   "river": "koryto rieky",
   "lake": "jazero",
   "pond": "rybník",
   "reservoir": "vodná nádrž",
   "oxbow": "mŕtve rameno",
   "stream": "potok",
   "canal": "kanál"
  },
  "aeroway": {
   "aerodrome": "letisko",
   "helipad": "heliport",
   "runway": "vzletová dráha"
  },
  "aerialway": {
   "cable_car": "kabínová lanovka",
   "chair_lift": "sedačková lanovka",
   "drag_lift": "lyžiarsky vlek",
   "zip_line": "lanová dráha (zipline)",
   "station": "stanica lanovky",
   "pylon": "stožiar lanovky"
  },
  "railway": {
   "rail": "železničná trať",
   "station": "železničná stanica",
   "halt": "železničná zastávka",
   "level_crossing": "železničné priecestie",
   "disused": "nepoužívaná trať",
   "abandoned": "zrušená trať",
   "narrow_gauge": "úzkorozchodná trať",
   "tram": "električková trať",
   "platform": "nástupište"
  },
  "highway": {
   "motorway": "diaľnica",
   "trunk": "rýchlostná cesta",
   "primary": "hlavná cesta",
   "secondary": "regionálna cesta",
   "tertiary": "spojovacia cesta",
   "unclassified": "miestna cesta",
   "residential": "ulica",
   "service": "obslužná cesta",
   "living_street": "obytná zóna",
   "track": "poľná alebo lesná cesta",
   "path": "chodník v teréne",
   "footway": "chodník",
   "cycleway": "cyklochodník",
   "bridleway": "jazdecká cesta",
   "steps": "schody",
   "pedestrian": "pešia zóna",
   "bus_stop": "autobusová zastávka",
   "crossing": "priechod pre chodcov",
   "street_lamp": "pouličná lampa",
   "turning_circle": "otočka"
  },
  "place": {
   "house": "adresný bod",
   "city": "mesto",
   "town": "mesto",
   "village": "dedina",
   "hamlet": "osada",
   "isolated_dwelling": "samota",
   "locality": "miestny názov",
   "suburb": "mestská časť",
   "neighbourhood": "štvrť",
   "island": "ostrov",
   "islet": "ostrovček",
   "farm": "usadlosť",
   "square": "námestie"
  },
  "power": {
   "line": "elektrické vedenie",
   "minor_line": "elektrické vedenie",
   "pole": "elektrický stĺp",
   "tower": "stožiar vedenia",
   "substation": "trafostanica",
   "transformer": "transformátor",
   "plant": "elektráreň",
   "generator": "generátor"
  },
  "barrier": {
   "fence": "plot",
   "wall": "múr",
   "gate": "brána",
   "hedge": "živý plot",
   "bollard": "stĺpik",
   "lift_gate": "závora",
   "retaining_wall": "oporný múr"
  },
  "landuse": {
   "forest": "les",
   "meadow": "lúka",
   "farmland": "pole",
   "farmyard": "hospodársky dvor",
   "orchard": "ovocný sad",
   "vineyard": "vinica",
   "grass": "trávnik",
   "residential": "obytná zástavba",
   "industrial": "priemyselný areál",
   "commercial": "komerčná zóna",
   "retail": "obchodná zóna",
   "cemetery": "cintorín",
   "quarry": "lom",
   "reservoir": "vodná nádrž",
   "basin": "nádrž",
   "allotments": "záhradkárska oblasť",
   "recreation_ground": "rekreačná plocha",
   "construction": "stavenisko",
   "military": "vojenský priestor",
   "brownfield": "opustený areál"
  },
  "emergency": {
   "defibrillator": "defibrilátor",
   "assembly_point": "zhromaždisko",
   "fire_hydrant": "hydrant"
  },
  "building": {
   "yes": "budova",
   "house": "rodinný dom",
   "detached": "rodinný dom",
   "residential": "obytný dom",
   "apartments": "bytový dom",
   "church": "kostol",
   "chapel": "kaplnka",
   "barn": "stodola",
   "farm": "hospodársky dom",
   "farm_auxiliary": "hospodárska budova",
   "garage": "garáž",
   "garages": "garáže",
   "shed": "kôlňa",
   "industrial": "priemyselná budova",
   "school": "škola",
   "commercial": "obchodná budova",
   "hotel": "hotel",
   "cabin": "chatka",
   "hut": "chatka",
   "roof": "prístrešok",
   "ruins": "zrúcanina budovy",
   "greenhouse": "skleník",
   "stable": "maštaľ"
  },
  "public_transport": {
   "platform": "nástupište",
   "stop_position": "zastávka",
   "station": "stanica"
  },
  "boundary": {
   "administrative": "administratívne územie",
   "protected_area": "chránené územie",
   "national_park": "národný park",
   "census": "štatistické územie",
   "political": "územný obvod"
  }
 },
 "VALUES": {
  "yes": "áno",
  "no": "nie",
  "asphalt": "asfalt",
  "concrete": "betón",
  "gravel": "štrk",
  "fine_gravel": "jemný štrk",
  "compacted": "zhutnený",
  "unpaved": "nespevnený",
  "paved": "spevnený",
  "ground": "zemina",
  "dirt": "hlina",
  "grass": "tráva",
  "sand": "piesok",
  "wood": "drevo",
  "metal": "kov",
  "paving_stones": "dlažba",
  "sett": "dlažobné kocky",
  "pebblestone": "okruhliaky",
  "rock": "skala",
  "private": "súkromný",
  "permissive": "povolený",
  "customers": "pre zákazníkov",
  "forestry": "lesné hospodárstvo",
  "agricultural": "poľnohospodárstvo",
  "broadleaved": "listnatý",
  "needleleaved": "ihličnatý",
  "mixed": "zmiešaný",
  "christian": "kresťanstvo",
  "roman_catholic": "rímskokatolícka",
  "catholic": "katolícka",
  "limited": "obmedzený"
 },
 "DETAILS": [
  [
   [
    "description:sk",
    "description"
   ],
   "Popis",
   ""
  ],
  [
   [
    "ref"
   ],
   "Označenie",
   ""
  ],
  [
   [
    "ele"
   ],
   "Nadmorská výška",
   " m"
  ],
  [
   [
    "height"
   ],
   "Výška",
   " m"
  ],
  [
   [
    "width"
   ],
   "Šírka",
   " m"
  ],
  [
   [
    "surface"
   ],
   "Povrch",
   ""
  ],
  [
   [
    "leaf_type"
   ],
   "Typ porastu",
   ""
  ],
  [
   [
    "sport"
   ],
   "Šport",
   ""
  ],
  [
   [
    "religion"
   ],
   "Náboženstvo",
   ""
  ],
  [
   [
    "denomination"
   ],
   "Cirkev",
   ""
  ],
  [
   [
    "start_date"
   ],
   "Vznik",
   ""
  ],
  [
   [
    "operator"
   ],
   "Prevádzkovateľ",
   ""
  ],
  [
   [
    "opening_hours"
   ],
   "Otváracie hodiny",
   ""
  ],
  [
   [
    "access"
   ],
   "Prístup",
   ""
  ],
  [
   [
    "fee"
   ],
   "Poplatok",
   ""
  ],
  [
   [
    "capacity"
   ],
   "Kapacita",
   ""
  ],
  [
   [
    "maxspeed"
   ],
   "Najvyššia rýchlosť",
   " km/h"
  ],
  [
   [
    "intermittent"
   ],
   "Občasný tok",
   ""
  ],
  [
   [
    "phone",
    "contact:phone"
   ],
   "Telefón",
   ""
  ],
  [
   [
    "website",
    "contact:website",
    "url"
   ],
   "Web",
   ""
  ]
 ],
 "MINOR": [
  "amenity=waste_basket",
  "barrier=bollard",
  "highway=crossing",
  "highway=street_lamp",
  "power=pole",
  "power=tower"
 ],
 "SETTLEMENTS": {
  "city": [
   "mesto",
   5000,
   2.5
  ],
  "town": [
   "mesto",
   4000,
   1.6
  ],
  "village": [
   "dedina",
   2500,
   1.0
  ],
  "hamlet": [
   "osada",
   1000,
   0.8
  ],
  "isolated_dwelling": [
   "samota",
   250,
   0.3
  ]
 },
 "PARTS": {
  "suburb": [
   "mestská časť",
   1500
  ],
  "quarter": [
   "štvrť",
   900
  ],
  "neighbourhood": [
   "štvrť",
   600
  ],
  "locality": [
   "miestny názov",
   400
  ]
 }
};
