# Changelog

What changed, and what it means for people using or running the Parcel Viewer.

## 2026-12-28: Output, Ask bar and header hardening

| Change | What users may notice | What it means for staff |
| --- | --- | --- |
| Assessor and added-layer text is always shown as plain text (parcel panel, results list, layer list) | Nothing. `&` in owner names still shows as `&` | None |
| Property Card, Sketch and Building Photo links open only if they are web addresses | Nothing today: every filled-in link in the data is one | If a town supplies another kind of link, it shows as "—" |
| CSV cells that start like a formula (`=`, `+`, `-`, `@`) get a leading `'`. Numbers and a lone `-` are left alone | Rarely, a `'` before a value in an exported file. When this was written, one mailing address in the region was affected | Remove the `'` before printing labels if one appears |
| The Ask bar's limit of 20 requests a minute per visitor address is now counted by Cloudflare, not separately by each running copy of the site | People sharing one internet connection, such as a town hall, share the 20. Past it, searches use the built-in word matching, and help and parcel questions say to try later | Change `limit` in `wrangler.jsonc` if it's too low. Needs Wrangler 4.36 or newer |
| The Ask bar answers only requests from the site's own pages, up to 32 KB | Nothing | Other sites, scripts or tools that called `/api/ask` or `/api/explain` stop working |
| Only secogct.gov sites can show the map in a frame | An embedded map on any other site, such as a town website or a StoryMap, goes blank. Links still work | Add allowed sites to `frame-ancestors` in `_headers` |
| Browsers always use the secure address (HTTPS) for a year after a visit | Nothing | The site must keep a valid certificate. Cloudflare manages it |
| The page can use the microphone (Ask bar) but not the camera or location | Nothing: the app doesn't use either | A future "find my location" button needs `geolocation` changed in `_headers` |
| A fuller content policy runs in report-only mode | Nothing: it blocks nothing | Violations show in the browser console. Fix those before enforcing it |
| PDF export uses jsPDF 4.2.1, served from this site (was 2.5.1 from a public CDN) | Nothing: page sizes are the same | Update the file in `vendor/` for future jsPDF releases |

**To undo:** revert the merge on GitHub. Browsers that visited keep using HTTPS for up to a year, which has no effect while the site has HTTPS.

**Not changed:** ArcGIS Maps SDK 4.30, the Google Maps key's settings and what the public map services share.
