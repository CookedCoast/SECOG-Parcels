# Crosswalk: assessor (CAMA) zone code -> zoning-map district and general category, by where that code's parcels sit.
import os, json, re, csv, collections
from shapely.geometry import shape, Point, Polygon, MultiPolygon
from shapely.strtree import STRtree

ZCATS = ["Residential", "Mixed Use", "Commercial", "Industrial", "Institutional", "Agricultural", "Open Space"]
HOME = re.compile(r"residen|dwelling|single|\bone-|1.family|detached|rural")
MULTI = re.compile(r"multi.?family|two.family|apartment|duplex|townhouse|attached|multiple.dwelling|elderly housing|affordable|middle housing")
def category(a):  # same rule as the Zoning layer and the Housing zoning map
    au = (a.get("AllowedUses") or "").lower(); i = au.find("special permit:"); m = au if i < 0 else au[:i]
    m = re.sub(r"accessory[^,;]*|adus?\b", "", m)
    if a.get("Zones_Gen") == "Residential" and HOME.search(m) and not MULTI.search(m): return "Single-family only"
    return a.get("Zones_Gen") if a.get("Zones_Gen") in ZCATS else "Other"

def esri_poly(g):  # rings -> shapely (outer rings clockwise in Esri JSON; holes counter-clockwise)
    polys, cur = [], None
    for r in g["rings"]:
        p = Polygon(r)
        if not p.is_valid: p = p.buffer(0)
        area = sum(( r[i][0] * r[i+1][1] - r[i+1][0] * r[i][1]) for i in range(len(r) - 1)) / 2
        if area < 0 or cur is None: polys.append(p); cur = p    # clockwise = outer
        else: polys[-1] = polys[-1].difference(p)               # counter-clockwise = hole of the last outer ring
    out = polys[0]
    for p in polys[1:]: out = out.union(p)
    return out

zoning = [f for f in json.load(open("data/zoning.json")) if f.get("geometry") and (f["attributes"].get("ZONECLASS") or "") not in ("ROW", "BRIDGE")]
geoms = [esri_poly(f["geometry"]) for f in zoning]
tree = STRtree(geoms)
cats = [category(f["attributes"]) for f in zoning]
_ALIAS = {n: town for town, names in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "region.json"))).get("zoningTownNames", {}).items() for n in names}
ZTOWN = lambda t: _ALIAS.get(t, t)   # zoning-map town names (e.g. "Groton City") -> the parcels' town name
print("zoning towns:", collections.Counter(f["attributes"]["TownName"] for f in zoning))

parcels = json.load(open("data/parcels.json"))
cama = json.load(open("data/cama.json"))
codes_by_link = collections.defaultdict(set)
for f in cama:
    a = f["attributes"]; z = (a.get("zone") or "").strip()
    if a.get("parcel_link") and z: codes_by_link[a["parcel_link"]].add(z)

# per (town, assessor code): counts of map district and category
tally = collections.defaultdict(lambda: {"n": 0, "outside": 0, "zone": collections.Counter(), "cat": collections.Counter()})
for f in parcels:
    a, c = f["attributes"], f.get("centroid")
    codes = codes_by_link.get(a.get("Link"))
    if not codes or not c: continue
    pt = Point(c["x"], c["y"])
    hit = None
    for idx in tree.query(pt):
        if ZTOWN(zoning[idx]["attributes"]["TownName"]) == a["Town_Name"] and geoms[idx].contains(pt): hit = idx; break
    for code in codes:
        t = tally[(a["Town_Name"], code)]
        t["n"] += 1
        if hit is None: t["outside"] += 1; continue
        t["zone"][zoning[hit]["attributes"]["ZONECLASS"]] += 1
        t["cat"][cats[hit]] += 1

rows = []
for (town, code), t in sorted(tally.items(), key=lambda kv: (kv[0][0], kv[0][1])):
    inside = t["n"] - t["outside"]
    cat, cn = t["cat"].most_common(1)[0] if t["cat"] else ("", 0)
    zone, zn = t["zone"].most_common(1)[0] if t["zone"] else ("", 0)
    second = t["cat"].most_common(2)[1] if len(t["cat"]) > 1 else None
    agree = cn / inside if inside else 0
    flag = "no parcels inside the zoning map" if not inside else "few parcels" if inside < 5 else "mixed" if agree < 0.8 else ""
    rows.append({"town": town, "assessor_code": code, "parcels": t["n"], "inside_map": inside, "category": cat, "category_share": round(agree, 3),
                 "map_zone": zone, "map_zone_share": round(zn / inside, 3) if inside else 0,
                 "second_category": second[0] if second else "", "second_share": round(second[1] / inside, 3) if second and inside else 0, "flag": flag})
with open("zone-crosswalk.csv", "w", newline="") as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
# compact lookup for the app: {town: {code: [category, share, map_zone]}}
lookup = collections.defaultdict(dict)
for r in rows:
    if r["category"]: lookup[r["town"]][r["assessor_code"]] = [r["category"], r["category_share"], r["map_zone"]]
json.dump(lookup, open("zone-crosswalk.json", "w"), separators=(",", ":"), sort_keys=True)
n = len(rows); fl = collections.Counter(r["flag"] for r in rows)
print("rows", n, "| flags", dict(fl))
print("parcel-weighted share in confident rows:", round(sum(r["parcels"] for r in rows if not r["flag"]) / sum(r["parcels"] for r in rows), 3))
