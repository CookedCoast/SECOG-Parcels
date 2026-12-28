// Checks that outside data is escaped before it reaches the page, that CSV cells can't run as formulas,
// and that the Ask bar refuses other sites, large requests and too many requests.
//   node tools/test-hardening.mjs
import assert from "node:assert";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";

// index.html is one page with no modules, so lift the functions under test out of its source
const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const grab = (start, end) => { const i = page.indexOf(start); assert(i >= 0, start); return page.slice(i, page.indexOf(end, i) + end.length); };
const fns = new Function(
  'const CAMA_SITE_LINK = "cama_site_link", CAMA_SKETCH = "sketch", CAMA_BUILDING_PHOTO = "building_photo", CAMA_ZONE = "zone", FIELD_TOWN = "Town_Name";' +
  'const DETAILS_GROUPS = { links: [{ label: "Owner", source: "cama", field: "owner" }, { label: "Zone", source: "cama", field: "zone" }] };' +
  'const zoneXwText = () => "Residential"; const money = String;' +
  grab("function textOrDash(", "\n  }") + grab("const txt = function", "}[c]; }); };") +
  grab("function renderDetailsGroup(", "\n  }") + grab("function renderPropertyCardLinks(", "\n  }") + grab("function csvEscape(", "\n  }") +
  "return { txt, renderDetailsGroup, renderPropertyCardLinks, csvEscape };")();

const bad = `<b a="1" b='2'>&`;
assert.equal(fns.txt(bad), "&lt;b a=&quot;1&quot; b=&#39;2&#39;&gt;&amp;");
const owner = fns.renderDetailsGroup("links", {}, { owner: bad, zone: bad });
assert(!owner.includes("<b "), "owner and zone are escaped");
assert(fns.renderDetailsGroup("links", {}, { owner: "SMITH A & B" }).includes("SMITH A &amp; B"), "escaped once, so & shows as &");
const links = fns.renderPropertyCardLinks({ cama_site_link: "https://example.org/a?b=1&c=2", sketch: "other:thing", building_photo: 'https://x/"y' });
assert(links.includes('href="https://example.org/a?b=1&amp;c=2"') && !links.includes("other:") && links.includes("x/&quot;y"));
assert.equal(fns.csvEscape("=1+1"), "'=1+1");
assert.equal(fns.csvEscape(-72.05), "-72.05");
assert.equal(fns.csvEscape("-"), "-"); // assessors use a lone dash for "none"
assert.equal(fns.csvEscape('A, "B"'), '"A, ""B"""');

const env = (success = true) => ({ ASK_LIMIT: { limit: async () => ({ success }) }, AI: { run: async () => ({ response: { intent: "zoom", town: "Norwich" } }) },
  ASSETS: { fetch: async () => new Response(readFileSync(new URL("../region.json", import.meta.url))) } });
const post = async (body, { origin = "https://site.test", ok = true, size = String(body.length) } = {}) => {
  const headers = { "content-length": size }; if (origin) headers.origin = origin;
  const r = await worker.fetch(new Request("https://site.test/api/ask", { method: "POST", body, headers }), env(ok));
  return [r.status, await r.json()];
};
const q = JSON.stringify({ q: "zoom to Norwich" });
assert.deepEqual(await post(q), [200, { fields: { intent: "zoom", town: "Norwich" } }]);
assert.equal((await post(q, { origin: "https://other.test" }))[0], 403);
assert.equal((await post(q, { origin: null }))[0], 403);
assert.equal((await post(q, { size: "40000" }))[0], 413);
assert.equal((await post(q, { ok: false }))[0], 429);
console.log("all checks passed");
