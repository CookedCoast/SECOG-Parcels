# SECOG Parcel Viewer

A public web map of tax parcels joined to town assessor (CAMA) records, with sales, comps, zoning, environmental
overlays, markup, printing and a plain-English Ask bar. Live site: https://parcels.secogct.gov

## Files

| File | What it is |
| --- | --- |
| `index.html` | The whole app: one page, ArcGIS Maps SDK for JavaScript 4.30 |
| `region.json` | **Everything specific to one region**: names, logos, services, towns, villages, links, example questions |
| `src/worker.js` | Cloudflare Worker: serves the site and the Ask bar endpoints (Workers AI) |
| `wrangler.jsonc` | Cloudflare settings, including the Ask bar's per-visitor limit |
| `_headers` | Security headers, including which sites may show the map in a frame |
| `vendor/` | jsPDF (PDF export), served from this site |
| `tools/test-hardening.mjs` | Tests for text escaping, CSV export and the Ask bar's checks: `node tools/test-hardening.mjs` |
| `CHANGELOG.md` | What changed, and what it means for users |
| `data/zone-crosswalk.json` | Assessor zone codes matched to zoning-map categories (built by `tools/zone-crosswalk`) |
| `tools/check-region.mjs` | Checks `region.json` against the live services |

## Deploy it for your region

Connecticut COGs already collect each town's parcels and CAMA every year in the state's standard format (OPM 7-100l),
and this app's field names follow that format (`Link`, `Town_Name`, `Location`, `parcel_link`, `owner`, `sale_date` and so on).
`tools/check-region.mjs` lists any field your data names differently.

1. **Publish your data on ArcGIS Online**, shared publicly: one hosted feature service with the parcel polygons, the CAMA
   table and (optionally) mailing addresses, with relationships from parcels to CAMA and to mailing addresses on the link
   field. A zoning layer with `TownName`, `ZONECLASS`, `Zones_Gen` and `AllowedUses` (plus `FileLink` and `MapLink` for the
   regulation links). Regulated wetlands, sewer and water service areas, housing activity and TIP projects are optional.
2. **Copy this repository** (GitHub "Use this template" or fork).
3. **Edit `region.json`**: titles, organization name, site address, map center, your planning region's name as the state
   writes it (for example `"Naugatuck Valley"`), the service addresses and layer numbers, your towns, village names that
   people type instead of a town, and the example questions. Leave an optional layer out and its row shows "unavailable".
   In `_headers`, replace `secogct.gov` with the sites allowed to embed your map.
4. **Replace the logos** named in `region.json` (`logo` for the splash screen, `mark` for the header).
5. **Check it:** `node tools/check-region.mjs` (Node 18 or newer). Fix every FAIL; WARN lines are features that will be
   missing or partial.
6. **Build the zoning crosswalk:** `cd tools/zone-crosswalk && pip install shapely requests && python fetch.py && python build.py`,
   then copy `zone-crosswalk.json` and `zone-crosswalk.csv` into `data/`.
7. **Google key (optional):** create a Maps JavaScript API key restricted to your site's address and put it in `googleMapsKey`.
   Without one, the Google buttons open Google Maps in a new tab.
8. **Host on Cloudflare (free plan):** in Cloudflare, Workers & Pages > Create > import this repository with Workers Builds.
   Change `name` in `wrangler.jsonc` first. The Workers AI binding is already declared. Add your custom domain under the
   worker's Settings > Domains.
9. **Test** search, filters, each parcel tab, Sales in a few towns, print, and the Ask bar, on a phone and a desktop.

Each change merged into `main` is published by Workers Builds in about a minute.

## Limits

Screening information only: not a survey, appraisal or zoning determination. CAMA data lags the assessor's current
records; the Sales tab counts back from the newest sale in the data. See the Parcel Viewer documentation for the
full list of data sources and caveats.
