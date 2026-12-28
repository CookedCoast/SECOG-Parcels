// Ask bar backend (Workers AI). Two endpoints:
//   POST /api/ask     {q}                 -> {fields}: what the question wants, from a fixed menu (filters, map commands,
//                                            tabs, parcel question, help). The page validates it again and does the work.
//   POST /api/explain {q, mode, context}  -> {answer}: short plain-English answer from the selected parcel's data the page
//                                            sends (mode "parcel") or from the built-in help guide (mode "help").
// Every other path is served from the static assets as before.
// Towns, villages and names come from region.json (the same file the page reads), fetched from the assets once per instance.

const MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const TYPES = ["Vacant", "Resid", "Single", "Two Fam", "Three Fam", "Apart", "Condo", "Comm", "Indust", "Farm", "Exempt"];
const INTENTS = ["search", "zoom", "layers", "basemap", "tab", "parcel", "help", "other"];
const LAYERS = { parcels: "parcel lines", zoning: "zoning districts", buildings: "building footprints", towns: "town boundaries",
  elevation: "elevation / terrain color ramp", ctWetlands: "wetlands (NWI)", regulatedWetlands: "regulated wetlands",
  farmlandSoils: "farmland soils", naturalDiversity: "natural diversity / endangered species areas", nfhl: "FEMA flood zones" };
const BASEMAPS = { "streets-navigation-vector": "streets", hybrid: "satellite with labels", satellite: "satellite", "topo-vector": "topographic",
  "gray-vector": "light gray", "ct-2023": "CT aerial photos 2023 (default for 'aerials')", "ct-2019": "CT aerials 2019", "ct-2016": "CT aerials 2016",
  "ct-2012": "CT aerials 2012", "ct-1934": "historic 1934 aerials", "ct-relief": "lidar shaded relief", "ct-hillshade": "lidar hillshade" };
const TABS = ["property", "values", "sales", "comps", "stormwater", "planning"];
const TEXT = { street: 60, owner: 60, zone: 20, neighborhood: 40, address: 80 };
const NUMS = { assessedMin: [1, 1e10], assessedMax: [1, 1e10], acresMin: [0.001, 1e5], acresMax: [0.001, 1e5], saleMin: [1, 1e10], saleMax: [1, 1e10],
  saleYearMin: [1700, 2100], saleYearMax: [1700, 2100], builtMin: [1600, 2100], builtMax: [1600, 2100],
  livingMin: [1, 1e6], livingMax: [1, 1e6], bedsMin: [1, 50] };
const S = { type: "string" }, N = { type: "number" }, A = { type: "array", items: S };
const SCHEMA = { type: "object", properties: Object.assign({ intent: S, town: S, type: S, notApplied: S, basemap: S, compare: S, tab: S,
  layersOn: A, layersOff: A, summary: { type: "boolean" } },
  Object.fromEntries(Object.keys(TEXT).map((k) => [k, S])), Object.fromEntries(Object.keys(NUMS).map((k) => [k, N]))) };

// The prompt, built from the region: towns and villages to recognize; examples use the region's own place names.
function systemPrompt(R) {
  const T = R.towns, t = (i) => T[i % T.length];
  const villages = Object.entries(R.villages || {});
  const byTown = {}; for (const [v, town] of villages) (byTown[town] = byTown[town] || []).push(v);
  const vText = villages.length ? " Villages map to towns: " + Object.entries(byTown).map(([town, vs]) => vs.join(", ") + " -> " + town).join("; ") : "";
  const [v0, v0town] = villages[0] || [t(0), t(0)], [v1, v1town] = villages[1] || [t(1), t(1)];
  return `You read requests typed into a parcel map of ${R.regionLabel} and reply with JSON only.
Pick intent:
- "search": find parcels matching conditions. Fill the filter fields below. Set summary true if they ask how many, total, average or median.
- "zoom": go to a street address or a town. Fill address (house number and street) and/or town.
- "layers": show or hide map layers only. Use layersOn / layersOff.
- "basemap": change the background map. basemap = id; compare = a second id when they want to compare or swipe two maps.
- "tab": open a tab for the selected parcel: tab = one of ${TABS.join(", ")} ("assessment"/"value" -> values, "recent sales" -> sales, "comparables" -> comps, "flood"/"wetlands"/"zoning of this" -> planning).
- "parcel": a question about the selected / this property (its value, owner, size, sales, comps, flood zone, wetlands, zoning shown for it).
- "help": how to use the map (print, measure, markup, share, export, filters, layers ...).
- "other": anything else, including zoning law, setbacks, permits, legal or tax advice, or questions unrelated to these parcels.
Layers and basemap may also be set alongside another intent, e.g. "show flood zones and zoom to Preston" -> intent "zoom", town "Preston", layersOn ["nfhl"].
Layer ids: ${Object.entries(LAYERS).map(([k, v]) => k + " (" + v + ")").join(", ")}.
Basemap ids: ${Object.entries(BASEMAPS).map(([k, v]) => k + " (" + v + ")").join(", ")}.
Filter fields (leave out anything not asked for):
- town: one of ${T.join(", ")}.${vText}.
- street, owner (name or part of one), zone (district code only if named, e.g. "R-40"), neighborhood.
- type: exactly one of ${TYPES.join(", ")}. land/empty lot -> Vacant; house/home/single family -> Single; duplex -> Two Fam; apartment building -> Apart; business/retail/office -> Comm; warehouse/factory -> Indust; town-owned/tax exempt/church -> Exempt.
- assessedMin/assessedMax: assessed value, dollars. saleMin/saleMax: last sale price, dollars (when about what it sold for). Plain numbers: 1.2 million -> 1200000, 300k -> 300000.
- acresMin/acresMax: lot size in acres.
- saleYearMin/saleYearMax: year of the last sale ("sold since 2020" -> saleYearMin 2020; "in 2022" -> both 2022).
- builtMin/builtMax: year built. livingMin/livingMax: living area in square feet. bedsMin: at least this many bedrooms.
- notApplied: a few words naming any condition these fields cannot express (e.g. distance to a road, waterfront, school district). Empty if none.
Examples:
"vacant lots over 2 acres in ${v0} under 150k" -> {"intent":"search","town":"${v0town}","type":"Vacant","acresMin":2,"assessedMax":150000}
"how many homes in ${v1} sold over $500k since 2020" -> {"intent":"search","town":"${v1town}","type":"Single","saleMin":500000,"saleYearMin":2020,"summary":true}
"zoom to 12 Main St ${t(2)}" -> {"intent":"zoom","address":"12 Main St","town":"${t(2)}"}
"turn on wetlands and flood zones" -> {"intent":"layers","layersOn":["ctWetlands","nfhl"]}
"compare 2023 aerials with 1934" -> {"intent":"basemap","basemap":"ct-2023","compare":"ct-1934"}
"is this lot in a flood zone?" -> {"intent":"parcel"}
"how do I print with a legend" -> {"intent":"help"}
"what's the setback in R-40?" -> {"intent":"other"}`;
}

const helpText = (R) => `${R.appTitle} help (answer from this only).
Selecting: click a parcel on the map; Ctrl/Shift-click adds more; the Lasso tool draws around several. The parcel panel (sidecar) opens with tabs: Property (owner, address, links to the assessor card), Values (assessment), Sales (qualified sales nearby with radius and months buttons; an "All nearby" view with a same-type option and CSV export, and a "Best comps" view of ranked comparable sales with an indicated value range; the indicated value also shows at the top of the tab), Stormwater (rooftop and impervious estimates), Planning (zoning, flood zone, wetlands and other overlays, town zoning regulation links). On a phone the panel can expand with the up arrow and scrolls.
Search window: find a parcel by parcel ID or address, or an owner by name.
Filters: town, street, owner, zoning (a town's zoning-map districts appear as a list once a town is chosen), neighborhood, property type, assessed value, acres, last sale price, last sale year, year built, living area, bedrooms. Apply filters shows matches on the map and in Results; Reset clears them.
Ask bar: type or speak (microphone button) a request in plain English; it fills the filters, moves the map, turns layers on, changes the basemap, opens tabs or answers questions about the selected parcel.
Results: list and table of matches; sort; export CSV; click a row to zoom.
Layers window: turn overlay layers on/off, set transparency, reorder; Add data takes a map service URL.
Basemap window: streets, satellite, topographic, light gray, CT aerials by year (2023, 2019, 2016, 2012, 1934), lidar shaded relief or hillshade. Compare (swipe): pick a second basemap and press Swipe; drag the divider; Stop swipe ends it.
Measure: distance and area tools, plus COGO bearing-and-distance traverse.
Markup: point, line, polygon, arrow, rectangle, circle, text, Distance (labeled length), Area + size, Leader label, Edit / move label, preset colors or More. While drawing a line or shape, type a length and press Enter to place the next point toward the cursor; hold Shift to square it to the last segment; Enter on an empty length, double-click or the Finish button finishes (after a typed length, double-click ends at that point); Backspace undoes a point. "Type exact distances" builds lines from lengths and bearings. Points snap to parcel lines and corners, to other markups' corners and to the line's own points (Snap checkbox). A leader label uses the label box text, or "Note"; Edit / move label changes its text, moves it or rotates it. A full how-to guide is at help.html (link on the opening screen). Undo, Clear all, Done drawing. Tool windows can be minimized with the – button.
Print / export: the Print window shows a frame on the map; choose page size and orientation, title, legend and scale; export PDF, PNG or JPG, or print. Markups are included.
Share: the Share button copies a link with the current view, basemap, selected parcel and markups.
Table view: opens a full table of results.`;

let regionP = null;
function region(env) { // shortcut: cached for the instance's life; a region.json change takes effect as instances recycle (minutes to hours)
  return regionP || (regionP = env.ASSETS.fetch(new Request("https://assets.local/region.json"))
    .then((r) => { if (!r.ok) throw new Error("region.json " + r.status); return r.json(); })
    .then((R) => ({ R, system: systemPrompt(R), help: helpText(R) }))
    .catch((e) => { regionP = null; throw e; }));
}

// keep only fields we understand, with sane types and values
export function clean(raw, towns) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const pick = (list, v) => list.find((t) => t.toLowerCase() === String(v || "").trim().toLowerCase());
  const intent = pick(INTENTS, raw.intent); if (intent) out.intent = intent;
  const town = pick(towns || [], raw.town); if (town) out.town = town;
  const type = pick(TYPES, raw.type); if (type) out.type = type;
  const tab = pick(TABS, raw.tab); if (tab) out.tab = tab;
  for (const k of ["basemap", "compare"]) { const b = pick(Object.keys(BASEMAPS), raw[k]); if (b) out[k] = b; }
  for (const k of ["layersOn", "layersOff"]) {
    const v = (Array.isArray(raw[k]) ? raw[k] : []).map((x) => pick(Object.keys(LAYERS), x)).filter(Boolean);
    if (v.length) out[k] = [...new Set(v)];
  }
  for (const [k, max] of Object.entries(TEXT)) { const v = String(raw[k] == null ? "" : raw[k]).replace(/[^\w\s.,&'\/#-]/g, "").trim().slice(0, max); if (v) out[k] = v; }
  for (const [k, [lo, hi]] of Object.entries(NUMS)) { const v = Number(raw[k]); if (Number.isFinite(v) && v >= lo && v <= hi) out[k] = v; }
  for (const p of ["assessed", "acres", "sale", "saleYear", "built", "living"]) if (out[p + "Min"] != null && out[p + "Max"] != null && out[p + "Min"] > out[p + "Max"]) delete out[p + "Max"];
  if (raw.summary === true) out.summary = true;
  const na = String(raw.notApplied || "").trim().slice(0, 120);
  if (na && !/^(none|n\/a|nothing|-)$/i.test(na)) out.notApplied = na;
  return out;
}

const MAX_BODY = 32000; // bytes; the page sends at most a 300-character question and 6,000 characters of parcel text
async function readBody(request) { try { return await request.json(); } catch (e) { return {}; } }

async function ask(request, env) {
  const q = String((await readBody(request)).q || "").trim();
  if (!q || q.length > 300) return Response.json({ error: "question must be 1-300 characters" }, { status: 400 });
  const g = await region(env);
  const r = await env.AI.run(MODEL, {
    messages: [{ role: "system", content: g.system }, { role: "user", content: q }],
    response_format: { type: "json_schema", json_schema: SCHEMA }, max_tokens: 300, temperature: 0
  });
  let out = r && r.response;
  if (typeof out === "string") { const m = out.match(/\{[\s\S]*\}/); out = m ? JSON.parse(m[0]) : {}; }
  return Response.json({ fields: clean(out, g.R.towns) });
}

async function explain(request, env) {
  const b = await readBody(request), q = String(b.q || "").trim(), mode = b.mode === "help" ? "help" : "parcel";
  const context = mode === "help" ? (await region(env)).help : String(b.context || "").slice(0, 6000);
  if (!q || q.length > 300 || (mode === "parcel" && !context.trim())) return Response.json({ error: "bad request" }, { status: 400 });
  const rules = mode === "help"
    ? "Answer how to do it in this map, in at most 6 short steps or sentences, using only the help text. If the help text doesn't cover it, say so."
    : "Answer using only the parcel data below, in at most 120 words. Say which tab each fact is from, in brackets, e.g. [Values]. " +
      "If the answer isn't in the data, say it isn't shown here. Do not state zoning rules, setbacks, allowed uses, permits, legal or tax advice " +
      "beyond what the data says; for those, point to the town's zoning regulations link on the Planning tab. Values and comps are screening figures, not appraisals.";
  const r = await env.AI.run(MODEL, {
    messages: [{ role: "system", content: rules + "\n\n" + (mode === "help" ? "HELP TEXT:\n" : "PARCEL DATA:\n") + context }, { role: "user", content: q }],
    max_tokens: 350, temperature: 0.2
  });
  const answer = String((r && r.response) || "").trim().slice(0, 2000);
  return answer ? Response.json({ answer }) : Response.json({ error: "no answer" }, { status: 502 });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== "/api/ask" && path !== "/api/explain") return env.ASSETS.fetch(request);
    if (request.method !== "POST") return Response.json({ error: "POST only" }, { status: 405 });
    if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "this page only" }, { status: 403 });
    const size = Number(request.headers.get("content-length"));
    if (!size || size > MAX_BODY) return Response.json({ error: "too large" }, { status: 413 });
    try {
      const { success } = await env.ASK_LIMIT.limit({ key: request.headers.get("cf-connecting-ip") || "?" });
      if (!success) return Response.json({ error: "busy" }, { status: 429 });
      return await (path === "/api/ask" ? ask(request, env) : explain(request, env));
    } catch (e) { return Response.json({ error: "ai unavailable" }, { status: 503 }); }
  }
};
