#!/usr/bin/env python3
"""Обновляет cameras.json: официальный слой Tark Tee + неподтверждённые точки из OpenStreetMap."""
import json, math, os, datetime, urllib.parse, urllib.request
from pathlib import Path

ARC = "https://tarktee.ee/tarktee/rest/services/tram/{}/MapServer/0/query"
OVERPASS = "https://overpass-api.de/api/interpreter"
OUT = Path(__file__).with_name("cameras.json")


def post(url, params):
    req = urllib.request.Request(url, urllib.parse.urlencode(params).encode(),
                                 {"User-Agent": "speedcam-map/0.1"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.load(r)
    if "error" in data:
        raise RuntimeError(data["error"])
    return data


def arc(layer, where):
    d = post(ARC.format(layer), {"f": "json", "where": where, "outFields": "*",
                                 "returnGeometry": "true", "outSR": 4326})
    if d.get("exceededTransferLimit"):
        raise RuntimeError(f"{layer}: ответ обрезан сервером")
    return [{**f["attributes"], "lon": f["geometry"]["x"], "lat": f["geometry"]["y"]}
            for f in d["features"]]


def dist(a, b):
    k = math.cos(math.radians(a["lat"]))
    return math.hypot((a["lon"] - b["lon"]) * k, a["lat"] - b["lat"]) * 111320


def bearing(a, b):
    k = math.cos(math.radians(a["lat"]))
    return round(math.degrees(math.atan2((b["lon"] - a["lon"]) * k, b["lat"] - a["lat"])) % 360)


def main():
    official = arc("speed_cameras", "1=1")
    if len(official) < 40:
        raise SystemExit(f"Подозрительно мало камер ({len(official)}), файл не меняю")
    where = " OR ".join(f"(road_nr={c['road_nr']} AND km>={math.floor(c['km']) - 1} AND km<={math.floor(c['km']) + 2})"
                        for c in official if c["road_nr"] and c["km"] is not None)
    posts = {}
    for p in arc("kilometer_points", where):
        posts.setdefault((p["road_nr"], p["km"]), p)
    osm = [{"lat": e["lat"], "lon": e["lon"], **e["tags"]} for e in post(OVERPASS, {"data":
           '[out:json][timeout:50];area["ISO3166-1"="EE"][admin_level=2]->.a;'
           'node["highway"="speed_camera"](area.a);out body;'})["elements"]]

    def num(v):
        return int(v) if str(v or "").isdigit() else None

    cams = []
    for c in official:
        near = min(osm, key=lambda o: dist(c, o))
        axis = None
        if c["km"] is not None:
            k = math.floor(c["km"])
            for a, b in ((k, k + 1), (k - 1, k), (k + 1, k + 2), (k - 1, k + 1), (k, k + 2)):
                a, b = posts.get((c["road_nr"], a)), posts.get((c["road_nr"], b))
                if a and b and dist(a, c) < 3000 and dist(b, c) < 3000:
                    axis = bearing(a, b)
                    break
        d = c["direction"]
        limit, src = c["speed_limit"], "tarktee"
        if not limit and dist(c, near) < 40 and num(near.get("maxspeed")):
            limit, src = num(near["maxspeed"]), "osm"
        cams.append({"id": f"t{c['objectid']}", "name": c["site_name"], "road": c["road_name"],
                     "km": c["km"], "lat": round(c["lat"], 6), "lon": round(c["lon"], 6),
                     "limit": limit, "limitSrc": src if limit else None, "axis": axis,
                     # куда едет машина, которую меряет камера; null = обе стороны или неизвестно
                     "dir": None if axis is None or d not in ("1", "2") else (axis if d == "1" else (axis + 180) % 360),
                     "both": d == "3", "official": True})
    for i, o in enumerate(osm):
        if min(dist(c, o) for c in official) > 150:
            cams.append({"id": f"o{i}", "name": o.get("name", "").replace(" kiiruskaamera", "") or None,
                         "road": None, "km": None, "lat": o["lat"], "lon": o["lon"],
                         "limit": num(o.get("maxspeed")), "limitSrc": "osm", "axis": None, "dir": None,
                         "both": False, "official": False})
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps({"updated": datetime.date.today().isoformat(), "cameras": cams},
                              ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, OUT)
    off = [c for c in cams if c["official"]]
    print(f"Официальных: {len(off)}, неподтверждённых: {len(cams) - len(off)}, "
          f"с направлением: {sum(c['dir'] is not None for c in off)}, без оси: {sum(c['axis'] is None for c in off)}, "
          f"без лимита: {sum(c['limit'] is None for c in off)}")


if __name__ == "__main__":
    main()
