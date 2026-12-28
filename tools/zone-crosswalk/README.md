# Assessor zone code crosswalk

Maps each town's assessor (CAMA) zone codes to the regional zoning map's district and general category,
based on where that code's parcels sit: each parcel's center is placed in a zoning-map district, and the code
gets the district and category most of its parcels fall in.

    pip install shapely requests
    python fetch.py   # downloads zoning districts, parcel centers and CAMA zones into data/
    python build.py   # writes zone-crosswalk.csv (full table) and zone-crosswalk.json (app lookup)

Copy both outputs to `data/` at the repo root. Re-run after a CAMA or zoning-map update.

CSV columns: town, assessor_code, parcels, inside_map, category, category_share, map_zone, map_zone_share,
second_category, second_share, flag. Flags: `mixed` (under 80% of the code's parcels share one category),
`few parcels` (under 5), `no parcels inside the zoning map`.

Categories follow the Zoning layer / Housing zoning map rule, including "Single-family only".
Both scripts read the services from region.json at the repository root. A town that appears on the zoning map under other names (SECOG's map names Groton as "Groton Town" and "Groton City") is matched through `zoningTownNames` there.
