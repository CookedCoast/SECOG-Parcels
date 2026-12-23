# Download parcel centers, CAMA zones and zoning districts for the crosswalk.
import json, sys, time, requests
SVC = "https://services6.arcgis.com/c8bwOPjaFB6olbad/arcgis/rest/services/"
PARCELS = SVC + "Tax_Parcels_SECOG_WFL1/FeatureServer/1/query"
CAMA = SVC + "Tax_Parcels_SECOG_WFL1/FeatureServer/4/query"
ZONING = SVC + "Zoning_public_0cbc5bef4b974348a124240af384c110/FeatureServer/0/query"
s = requests.Session()
def page_all(url, params, page=2000):
    out, off = [], 0
    while True:
        p = dict(params, f="json", resultOffset=off, resultRecordCount=page, orderByFields="OBJECTID")
        for attempt in range(4):
            try:
                j = s.post(url, data=p, timeout=120).json(); break
            except Exception as e:
                if attempt == 3: raise
                time.sleep(2 + attempt * 3)
        if "error" in j: raise SystemExit(json.dumps(j["error"]))
        feats = j.get("features", [])
        out += feats; off += len(feats)
        print(url.split("/")[-4], off, file=sys.stderr, end="\r")
        if not feats or not j.get("exceededTransferLimit"): break
    print(file=sys.stderr)
    return out
z = page_all(ZONING, {"where": "1=1", "outFields": "OBJECTID,TownName,ZONECLASS,Zones_Gen,AllowedUses,ZONEDESC", "returnGeometry": "true", "outSR": "4326"}, page=100)
json.dump(z, open("data/zoning.json", "w"))
p = page_all(PARCELS, {"where": "1=1", "outFields": "OBJECTID,Link,Town_Name,Parcel_ID", "returnGeometry": "false", "returnCentroid": "true", "outSR": "4326"})
json.dump(p, open("data/parcels.json", "w"))
c = page_all(CAMA, {"where": "1=1", "outFields": "OBJECTID,parcel_link,zone,zone_description,property_city"})
json.dump(c, open("data/cama.json", "w"))
print("zoning", len(z), "parcels", len(p), "cama", len(c))
print("parcel with centroid:", sum(1 for f in p if f.get("centroid")))
