// Checks region.json against the live services it names, before you deploy.
//   node tools/check-region.mjs            (reads ./region.json)
//   node tools/check-region.mjs other.json
// Prints one line per check: ok, WARN (a feature will be missing or degraded) or FAIL (the map will break).
import { readFileSync, existsSync } from "node:fs";

const file = process.argv[2] || "region.json";
const R = JSON.parse(readFileSync(file, "utf8"));
let fails = 0, warns = 0;
const ok = (m) => console.log("ok    " + m);
const warn = (m) => { warns++; console.log("WARN  " + m); };
const fail = (m) => { fails++; console.log("FAIL  " + m); };

// Field names the page uses. Required ones break search, tabs or sales if missing; the rest only blank a row.
const PARCEL_FIELDS = ["Link", "Parcel_ID", "Town_Name", "Acres_Gis", "Location"];
const CAMA_REQUIRED = ["parcel_link", "owner", "mailing_address", "mailing_city", "mailing_state", "mailing_zip", "assessed_total",
  "assessed_land", "assessed_building", "appraised_total", "sale_price", "sale_date", "qualified", "validity_code", "zone",
  "zone_description", "living_area", "number_of_bedroom", "number_of_baths", "number_of_half_baths", "ayb", "land_acres",
  "state_use", "state_use_description", "neighborhood", "street_name", "cama_site_link", "property_city"];
const CAMA_OPTIONAL = ["co_owner", "mailing_address_2", "sketch", "building_photo", "eyb", "effective_area", "total_rooms",
  "valuation_year", "pre_yr_assessed_total", "prior_sale_price", "prior_sale_date", "prior_book_page", "sale_grantor_name",
  "sale_grantee_name", "occupancy"];
const ZONING_FIELDS = ["TownName", "ZONECLASS", "Zones_Gen", "AllowedUses"];
const ZONING_OPTIONAL = ["FileLink", "MapLink"];
const TOWNS_LAYER = "https://services1.arcgis.com/FCaUeJ5SOVtImake/ArcGIS/rest/services/CT_Municipalities/FeatureServer/0";

async function getJson(url, params) {
  const u = url + (params ? "?" + new URLSearchParams(Object.assign({ f: "json" }, params)) : "?f=json");
  const r = await fetch(u);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
  return j;
}
const distinct = async (url, field, where) => (await getJson(url + "/query", { where: where || "1=1", outFields: field,
  returnDistinctValues: "true", returnGeometry: "false" })).features.map((f) => f.attributes[field]);
function fieldsCheck(label, layer, required, optional) {
  const have = new Set((layer.fields || []).map((f) => f.name));
  const missR = required.filter((f) => !have.has(f)), missO = (optional || []).filter((f) => !have.has(f));
  if (missR.length) fail(label + " is missing fields: " + missR.join(", ")); else ok(label + " has all " + required.length + " required fields");
  if (missO.length) warn(label + " is missing optional fields (their rows show blank): " + missO.join(", "));
}

// 1. The file itself
const need = ["appTitle", "orgName", "orgShort", "siteAddress", "logo", "mark", "regionLabel", "planningRegion", "mapCenter", "mapZoom",
  "parcelService", "parcelLayer", "camaTable", "camaRelationship", "mailingLayer", "mailingRelationship", "towns", "zoningLayer"];
const missing = need.filter((k) => R[k] == null || R[k] === "");
missing.length ? fail("region.json is missing: " + missing.join(", ")) : ok("region.json has every required setting");
for (const k of ["logo", "mark"]) if (R[k] && !existsSync(R[k])) fail(k + " file not found: " + R[k]);
if (!Array.isArray(R.mapCenter) || R.mapCenter.length !== 2 || Math.abs(R.mapCenter[0]) > 180) fail("mapCenter must be [longitude, latitude]");
const towns = R.towns || [];
for (const [v, t] of Object.entries(R.villages || {})) if (!towns.includes(t)) fail(`village ${v} maps to ${t}, which is not in towns`);
if (!R.googleMapsKey) warn("no googleMapsKey: the Google pane and Nearby open Google Maps in a new tab instead");

// 2. Parcels, CAMA and mailing addresses
try {
  const svc = R.parcelService.replace(/\/$/, "");
  const parcels = await getJson(svc + "/" + R.parcelLayer);
  parcels.geometryType === "esriGeometryPolygon" ? ok(`parcel layer ${R.parcelLayer}: "${parcels.name}"`) : fail(`layer ${R.parcelLayer} is not a polygon layer`);
  fieldsCheck("parcel layer", parcels, PARCEL_FIELDS);
  const rel = (parcels.relationships || []).find((r) => r.id === R.camaRelationship);
  rel && rel.relatedTableId === R.camaTable ? ok(`relationship ${R.camaRelationship} links parcels to CAMA table ${R.camaTable}`)
    : fail(`no relationship ${R.camaRelationship} from parcels to table ${R.camaTable} (found: ${(parcels.relationships || []).map((r) => r.id + "->" + r.relatedTableId).join(", ") || "none"})`);
  const mrel = (parcels.relationships || []).find((r) => r.id === R.mailingRelationship);
  mrel && mrel.relatedTableId === R.mailingLayer ? ok("mailing-address relationship found") : warn("no mailing-address relationship: blank CAMA mailing addresses stay blank");
  fieldsCheck("CAMA table", await getJson(svc + "/" + R.camaTable), CAMA_REQUIRED, CAMA_OPTIONAL);
  const dataTowns = (await distinct(svc + "/" + R.parcelLayer, "Town_Name")).filter(Boolean);
  const notInData = towns.filter((t) => !dataTowns.includes(t)), notListed = dataTowns.filter((t) => !towns.includes(t));
  notInData.length ? fail("towns not found in the parcels' Town_Name values: " + notInData.join(", ")) : ok(`all ${towns.length} towns found in the parcel data`);
  if (notListed.length) warn("parcel towns not in the towns list (not offered in filters or Ask): " + notListed.join(", "));
  const dates = await getJson(svc + "/" + R.camaTable + "/query", { where: "sale_date IS NOT NULL", outFields: "sale_date", resultRecordCount: 5, returnGeometry: "false" });
  const d = (dates.features || []).map((f) => f.attributes.sale_date);
  d.every((v) => typeof v === "string" && /^\d{1,2}\/\d{1,2}\/\d{4}/.test(v)) ? ok("sale_date is text in M/D/YYYY form, as Sales expects")
    : fail("sale_date must be text like 5/5/2024; found " + JSON.stringify(d.slice(0, 2)));
} catch (e) { fail("parcel service: " + e.message); }

// 3. Planning region (town outlines)
try {
  const n = (await getJson(TOWNS_LAYER + "/query", { where: `PlanningRegion = '${String(R.planningRegion).replace(/'/g, "''")}'`, returnCountOnly: "true" })).count;
  n ? ok(`planningRegion "${R.planningRegion}" has ${n} towns on the state boundary layer`) : fail(`planningRegion "${R.planningRegion}" matches no towns (use the state's PlanningRegion name)`);
} catch (e) { warn("couldn't reach the state town boundary layer: " + e.message); }

// 4. Zoning
try {
  const z = await getJson(R.zoningLayer);
  fieldsCheck("zoning layer", z, ZONING_FIELDS, ZONING_OPTIONAL);
  const zt = await distinct(R.zoningLayer, "TownName");
  const alias = R.zoningTownNames || {};
  const absent = towns.filter((t) => !(alias[t] || [t]).some((n) => zt.includes(n)));
  absent.length ? warn("no zoning districts for: " + absent.join(", ") + " (add their zoning-map names to zoningTownNames)") : ok("every town has zoning districts");
} catch (e) { fail("zoning layer: " + e.message); }

// 5. Optional regional layers: missing ones show "(unavailable)" on the Stormwater and Planning tabs
for (const k of ["regulatedWetlands", "sewerAreas", "publicWaterAreas", "housingActivity", "tipProjects"]) {
  if (!R[k]) { warn(k + " not set: shown as unavailable"); continue; }
  try { const l = await getJson(R[k]); ok(`${k}: "${l.name}"`); } catch (e) { fail(`${k}: ${e.message}`); }
}
for (const u of R.tipLists || []) {
  try { const r = await fetch(u); r.ok ? ok("TIP list " + u.split("/").pop()) : fail("TIP list " + u + ": HTTP " + r.status); } catch (e) { fail("TIP list " + u + ": " + e.message); }
}

console.log(`\n${fails} failed, ${warns} warnings`);
process.exit(fails ? 1 : 0);
