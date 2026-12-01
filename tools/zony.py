"""Stiahne oficialne zemepisne oblasti UAS z Dopravneho uradu a vytvori zony_sk.json pre appku.

Pouzitie:  python tools/zony.py                 (stiahne aktualny subor z webu uradu)
           python tools/zony.py cesta.zip|.kml  (spracuje uz stiahnuty subor)
Pri akejkolvek chybe skonci s chybou a povodny zony_sk.json neprepise.
"""
import datetime as dt
import html
import io
import json
import os
import re
import sys
import urllib.parse
import urllib.request
import zipfile
import xml.etree.ElementTree as ET

PAGE = "https://letectvo.nsat.sk/bezpilotne-letectvo/zemepisne-oblasti-uas/"
HOST = "letectvo.nsat.sk"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "zony_sk.json")
K = "{http://www.opengis.net/kml/2.2}"
LIMIT = 30 * 1024 * 1024
FEET = 0.3048


def fetch(url):
    parts = urllib.parse.urlsplit(url)
    if parts.hostname != HOST:
        raise ValueError(f"neocakavana adresa: {url}")
    url = urllib.parse.urlunsplit(("https", parts.netloc, urllib.parse.quote(parts.path, safe="/%"), parts.query, ""))
    request = urllib.request.Request(url, headers={"User-Agent": "gps-mapa zony (github.com/matokokles-rgb/gps-mapa)"})
    with urllib.request.urlopen(request, timeout=60) as response:
        data = response.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("subor je necakane velky")
    return data


def latest_link(page):
    """Odkaz na ZIP s najnovsim datumom v nazve (Aktualne-DD.MM.RRRR.zip)."""
    found = []
    for link in re.findall(r'href="([^"]+\.zip)"', page):
        date = re.search(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", urllib.parse.unquote(link))
        if date:
            day, month, year = map(int, date.groups())
            found.append((dt.date(year, month, day), html.unescape(link)))
    if not found:
        raise ValueError("na stranke uradu som nenasiel ZIP so zonami")
    return max(found)


def read_kml(data):
    if data[:2] == b"PK":
        archive = zipfile.ZipFile(io.BytesIO(data))
        names = [i for i in archive.infolist() if i.filename.lower().endswith(".kml")]
        if len(names) != 1 or names[0].file_size > LIMIT:
            raise ValueError("v archive necakam iny pocet alebo velkost KML suborov")
        data = archive.read(names[0])
    text = data.decode("utf-8-sig")
    if "<!DOCTYPE" in text or "<!ENTITY" in text:
        raise ValueError("KML obsahuje nepovolenu definiciu")
    # subor uradu pouziva predponu xsi bez jej deklaracie
    if "xsi:" in text and "xmlns:xsi" not in text:
        text = text.replace("<kml ", '<kml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ', 1)
    return ET.fromstring(text.encode("utf-8"))


def plain(description):
    text = re.sub(r"</tr>", "\n", description or "")
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    return [" ".join(line.split()) for line in text.split("\n") if line.strip()]


def between(lines, start, end):
    try:
        first = lines.index(start) + 1
        last = lines.index(end) if end else len(lines)
    except ValueError:
        return ""
    return " ".join(lines[first:last]).strip()


def slovak(text):
    return re.split(r"\s*/\s*(?=[A-Z])", text)[0].strip()


def metres(number, unit):
    return round(float(number.replace(",", ".")) * (FEET if unit == "ft" else 1))


def height(text):
    """'GND - 120m AGL' -> (0, 120, 'AGL'). Neznamy tvar plati v kazdej vyske."""
    found = re.match(r"\s*(GND|\d+(?:[.,]\d+)?\s*(?:m|ft)?)\s*-\s*(\d+(?:[.,]\d+)?)\s*(m|ft)\s*(AGL|AMSL)", text)
    if not found:
        return 0, None, ""
    low, high, unit, ref = found.groups()
    if low == "GND":
        bottom = 0
    elif ref == "AGL":
        part = re.match(r"([\d.,]+)\s*(m|ft)?", low)
        bottom = metres(part.group(1), part.group(2) or unit)
    else:
        bottom = 0                     # spodnu hranicu nad morom appka nevie porovnat s vyskou nad zemou
    return bottom, metres(high, unit), ref


def moment(date, clock, offset):
    day = dt.datetime.strptime(date, "%d.%m.%Y")
    hour, minute = map(int, clock.split(":"))
    zone = dt.timezone(dt.timedelta(hours=int(offset)))
    return (day.replace(tzinfo=zone) + dt.timedelta(hours=hour, minutes=minute)).isoformat()


def validity(text):
    if re.search(r"st[áa]l[ae]|permanent", text, re.I):
        return {"type": "always"}
    stamp = r"(\d{1,2}\.\d{1,2}\.\d{4})\s+(\d{1,2}:\d{2})\s+(?:GMT|UTC)\s*([+-]\d{1,2})"
    found = re.search(stamp + r"\s*[–-]\s*" + stamp, text)
    if found:
        g = found.groups()
        return {"type": "range", "from": moment(*g[:3]), "to": moment(*g[3:])}
    if re.search(r"prev[áa]dzkov", text, re.I):
        return {"type": "hours", "text": re.split(r"\s+During\s", text)[0]}
    return {"type": "unknown", "text": text[:300]}


def ring(element):
    points = []
    for item in element.text.split():
        lon, lat = item.split(",")[:2]
        point = [round(float(lat), 5), round(float(lon), 5)]
        if not (44 < point[0] < 52 and 13 < point[1] < 26):
            raise ValueError(f"bod mimo okolia Slovenska: {point}")
        if not points or points[-1] != point:
            points.append(point)
    return points


def zones(root):
    result = []
    for mark in root.iter(K + "Placemark"):
        name = (mark.findtext(K + "name") or "").strip()
        lines = plain(mark.findtext(K + "description"))
        shapes = []
        for polygon in mark.iter(K + "Polygon"):
            rings = [ring(polygon.find(f"{K}outerBoundaryIs/{K}LinearRing/{K}coordinates"))]
            rings += [ring(c) for c in polygon.findall(f"{K}innerBoundaryIs/{K}LinearRing/{K}coordinates")]
            if len(rings[0]) < 4:
                raise ValueError(f"zona {name} nema plochu")
            shapes.append(rings)
        if not shapes:
            raise ValueError(f"zona {name} nema plochu")
        ident = between(lines, "Identification", "Obmedzenie") or name
        restriction = slovak(between(lines, "Restriction", "Doba platnosti"))
        period = between(lines, "Validity period", "Výška")
        level = between(lines, "Height", None)
        low, high, ref = height(level)
        outer = [p for shape in shapes for p in shape[0]]
        airport = re.search(r"(LZ[A-Z]{2})(AD|CTR)", ident)
        result.append({
            "id": ident,
            "name": name,
            "ban": bool(lines) and "ZAKÁZAN" in lines[0].upper(),
            "kind": airport.group(2).lower() if airport else "",
            "text": restriction or "Podmienky sa nepodarilo prečítať, pozri rozhodnutie k zóne.",
            "valid": validity(period),
            "low": low,
            "high": high,
            "height": level,
            "box": [min(p[0] for p in outer), min(p[1] for p in outer),
                    max(p[0] for p in outer), max(p[1] for p in outer)],
            "shapes": shapes,
        })
    return result


def build(data, source, source_date, previous=None, now=None):
    found = zones(read_kml(data))
    if len(found) < 20 or not any(z["kind"] == "ctr" for z in found):
        raise ValueError(f"v subore je podozrivo malo zon ({len(found)}) alebo chybaju riadene okrsky")
    if previous and len(found) < 0.6 * len(previous.get("zones", [])):
        raise ValueError(f"zon je zrazu o vela menej ({len(found)}), over subor rucne")
    return {
        "source": source,
        "sourceDate": source_date,
        "checked": (now or dt.datetime.now(dt.timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "zones": found,
    }


def main(argv):
    if len(argv) > 1:
        with open(argv[1], "rb") as handle:
            data = handle.read()
        source = os.path.basename(argv[1])
        date = re.search(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", source)
        source_date = f"{date[3]}-{int(date[2]):02d}-{int(date[1]):02d}" if date else ""
    else:
        date, source = latest_link(fetch(PAGE).decode("utf-8", "replace"))
        data = fetch(source)
        source_date = date.isoformat()
    previous = None
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as handle:
            previous = json.load(handle)
    result = build(data, source, source_date, previous)
    with open(OUT + ".tmp", "w", encoding="utf-8", newline="\n") as handle:
        json.dump(result, handle, ensure_ascii=False, separators=(",", ":"))
    os.replace(OUT + ".tmp", OUT)
    kinds = {}
    for zone in result["zones"]:
        kinds[zone["valid"]["type"]] = kinds.get(zone["valid"]["type"], 0) + 1
    print(f"Hotovo: {len(result['zones'])} zon, subor uradu z {source_date}, platnosti {kinds}")


if __name__ == "__main__":
    try:
        main(sys.argv)
    except Exception as error:                      # noqa: BLE001 - jedna zrozumitelna sprava
        print(f"CHYBA: {error}. Povodne zony ostali bez zmeny.", file=sys.stderr)
        sys.exit(1)
