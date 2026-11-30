// Puro Hilo wholesale: GET /api/curvas -> the CURVAS map built LIVE from GHL (same shape as the baked one in wholesale/sitio-mayorista.js):
//   slug(lowercase) -> { i: productId, n: name, m: image path after IMG, c: { colour: [[priceId, size, amount, [variantOptionIds], weightKg], ...] } }
// (colour "" = no colour). Products without prices are skipped. Cached 5 min per instance + Cache-Control s-maxage=300.
// Token: GHL_PURO_HILO_PIT via _ghl.js; GHL_PIT only if that one is absent.

const ghl = require("./_ghl.js");

const IMG = "https://assets.cdn.filesafe.space/" + ghl.LOCATION + "/media/";
const TTL_MS = 5 * 60000;
const ORIGINS = ["https://mayorista.purohilo.shop", "https://purohilo.shop"];
let cache = { at: 0, map: null };

async function get(path, query) {
  const tries = async () => {
    if (process.env.GHL_PURO_HILO_PIT) return ghl.call("GET", path, { query });
    const r = await fetch("https://services.leadconnectorhq.com" + path + "?" + new URLSearchParams(query), {
      headers: { Authorization: `Bearer ${process.env.GHL_PIT}`, Version: "2021-07-28", Accept: "application/json" }, signal: AbortSignal.timeout(25000),
    });
    if (!r.ok) throw new Error(`GHL GET ${path} -> ${r.status}`);
    return r.json();
  };
  for (let t = 0; ; t++) {
    try { return await tries(); } catch (e) { if (t >= 4 || !/429/.test(e.message)) throw e; await new Promise((z) => setTimeout(z, 1200 * (t + 1))); }
  }
}

async function build() {
  if (!process.env.GHL_PURO_HILO_PIT && !process.env.GHL_PIT) throw new Error("no GHL token");
  const products = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const page = (await get("/products/", { locationId: ghl.LOCATION, limit: "100", offset: String(offset) })).products || [];
    products.push(...page);
    if (page.length < 100) break;
  }
  const out = {};
  const list = products.filter((p) => p.slug), BATCH = 5;
  for (let k = 0; k < list.length; k += BATCH) {
    await Promise.all(list.slice(k, k + BATCH).map(async (p) => {
      const rows = ((await get(`/products/${p._id}/price`, { locationId: ghl.LOCATION, limit: "100" })).prices || []).filter((x) => !x.deleted && x.amount && x.name);
      if (!rows.length) return;
      const e = { i: p._id, n: p.name, m: String(p.image || "").replace(IMG, ""), c: {} };
      rows.forEach((x) => {
        const s = String(x.name), j = s.indexOf(" / "), col = j < 0 ? "" : s.slice(j + 3).trim(), sz = j < 0 ? s : s.slice(0, j).trim();
        (e.c[col] ||= []).push([x._id, sz, x.amount, x.variantOptionIds || [], (((x.shippingOptions || {}).weight || {}).value) || 0]);
      });
      out[String(p.slug).toLowerCase()] = e;
    }));
  }
  return out;
}

async function live() {
  if (cache.map && Date.now() - cache.at < TTL_MS) return cache.map;
  try { cache = { at: Date.now(), map: await build() }; }
  catch (e) { if (!cache.map) throw e; console.log(`curvas: serving stale (${e.message})`); cache.at = Date.now() - TTL_MS + 30000; }
  return cache.map;
}

async function handler(req, res) {
  const origin = req.headers && (req.headers.origin || req.headers.Origin);
  if (origin && ORIGINS.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ ok: false, error: "GET only" });
  try {
    const map = await live();
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json(map);
  } catch (e) {
    console.log(`curvas: ${e.message}`);
    return res.status(502).json({ ok: false, error: "no disponible" });
  }
}

module.exports = handler;
module.exports.build = build;
