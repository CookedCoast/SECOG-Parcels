// Ask bar backend: turns a plain-English question into the app's filter fields with Workers AI.
// The model only fills fields; the page validates them again and builds every query itself.
// Everything that isn't /api/ask is served from the static assets as before.

const MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const TOWNS = ["Bozrah", "Colchester", "East Lyme", "Franklin", "Griswold", "Groton", "Lebanon", "Ledyard", "Lisbon", "Montville",
  "New London", "North Stonington", "Norwich", "Preston", "Salem", "Sprague", "Stonington", "Waterford", "Windham"];
const TYPES = ["Vacant", "Resid", "Single", "Two Fam", "Three Fam", "Apart", "Condo", "Comm", "Indust", "Farm", "Exempt"];
const TEXT = ["street", "owner", "zone", "neighborhood"];
const NUMS = ["assessedMin", "assessedMax", "acresMin", "acresMax", "saleMin", "saleMax"];

const SCHEMA = {
  type: "object",
  properties: Object.assign(
    { town: { type: "string" }, type: { type: "string" }, notApplied: { type: "string" } },
    Object.fromEntries(TEXT.map((k) => [k, { type: "string" }])),
    Object.fromEntries(NUMS.map((k) => [k, { type: "number" }]))
  )
};

const SYSTEM = `You turn a question about land parcels in southeastern Connecticut into search filters. Reply with JSON only.
Use only these fields, and leave out any field the question does not ask for:
- town: one of ${TOWNS.join(", ")}. Villages map to their town: Mystic, Noank, Old Mystic -> Groton (Mystic east of the river is Stonington); Pawcatuck -> Stonington; Niantic, Flanders -> East Lyme; Gales Ferry -> Ledyard; Uncasville, Oakdale -> Montville; Quaker Hill -> Waterford; Jewett City -> Griswold; Taftville, Yantic -> Norwich; Willimantic -> Windham; Baltic, Versailles -> Sprague; Fitchville -> Bozrah.
- street: a street name, e.g. "Main St".
- owner: an owner name or part of one, e.g. "City of Norwich", "Smith".
- zone: a zoning district code only if one is named, e.g. "R-40", "GC".
- neighborhood: only if the question names an assessor neighborhood.
- type: the property use, exactly one of ${TYPES.join(", ")}. "land"/"empty lot"/"undeveloped" -> Vacant; "house"/"home"/"single family" -> Single; "duplex" -> Two Fam; "apartment building" -> Apart; "business"/"retail"/"office" -> Comm; "warehouse"/"factory" -> Indust; "town-owned"/"tax exempt"/"church" -> Exempt.
- assessedMin, assessedMax: assessed value in dollars (plain number: 1.2 million -> 1200000, 300k -> 300000).
- acresMin, acresMax: lot size in acres. "big"/"large" without a number: leave out.
- saleMin, saleMax: last sale price in dollars. Use these instead of assessed when the question is about what something sold for.
- notApplied: a few words naming any part of the question these fields cannot express (for example sale dates, year built, distance to a road, flood zones). Empty if everything fits.
Example: "vacant lots over 2 acres in Gales Ferry under 150k" -> {"town":"Ledyard","type":"Vacant","acresMin":2,"assessedMax":150000}
Example: "homes in Niantic that sold for more than $500,000 since 2020" -> {"town":"East Lyme","type":"Single","saleMin":500000,"notApplied":"sale date since 2020"}`;

// best-effort per-visitor limit (per Worker instance): enough to stop one page from draining the daily free AI allowance
const hits = new Map();
function limited(ip) {
  const now = Date.now(), h = hits.get(ip) || { n: 0, t: now };
  if (now - h.t > 60000) { h.n = 0; h.t = now; }
  h.n++; hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  return h.n > 15;
}

// keep only fields we understand, with sane types and values
export function clean(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const town = TOWNS.find((t) => t.toLowerCase() === String(raw.town || "").trim().toLowerCase());
  if (town) out.town = town;
  const type = TYPES.find((t) => t.toLowerCase() === String(raw.type || "").trim().toLowerCase());
  if (type) out.type = type;
  for (const k of TEXT) { const v = String(raw[k] == null ? "" : raw[k]).replace(/[^\w\s.,&'\/-]/g, "").trim().slice(0, 60); if (v) out[k] = v; }
  for (const k of NUMS) { const v = Number(raw[k]); if (Number.isFinite(v) && v > 0 && v < 1e10) out[k] = v; }
  for (const p of ["assessed", "acres", "sale"]) if (out[p + "Min"] != null && out[p + "Max"] != null && out[p + "Min"] > out[p + "Max"]) delete out[p + "Max"];
  const na = String(raw.notApplied || "").trim().slice(0, 120);
  if (na && !/^(none|n\/a|nothing|-)$/i.test(na)) out.notApplied = na;
  return out;
}

async function ask(request, env) {
  if (request.method !== "POST") return Response.json({ error: "POST only" }, { status: 405 });
  if (limited(request.headers.get("cf-connecting-ip") || "?")) return Response.json({ error: "busy" }, { status: 429 });
  let q = "";
  try { q = String((await request.json()).q || "").trim(); } catch (e) { /* bad body */ }
  if (!q || q.length > 300) return Response.json({ error: "question must be 1-300 characters" }, { status: 400 });
  try {
    const r = await env.AI.run(MODEL, {
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: q }],
      response_format: { type: "json_schema", json_schema: SCHEMA },
      max_tokens: 250, temperature: 0
    });
    let out = r && r.response;
    if (typeof out === "string") { const m = out.match(/\{[\s\S]*\}/); out = m ? JSON.parse(m[0]) : {}; }
    return Response.json({ fields: clean(out) });
  } catch (e) {
    return Response.json({ error: "ai unavailable" }, { status: 503 });
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/api/ask") return ask(request, env);
    return env.ASSETS.fetch(request);
  }
};
