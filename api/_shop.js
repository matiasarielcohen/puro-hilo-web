// Puro Hilo: what an order costs, computed on the server so the page's number is never trusted (shared by /api/mp-checkout and
// /api/mp-webhook; the leading underscore keeps Vercel from exposing it as an endpoint).
// Prices come from precios.json (website/make_precios.py, live GHL), shipping from the 3 delivery zones set in GHL on 2026-10-29,
// coupons are read live from GHL (GET /payments/coupon, checked read-only on 2026-10-30).

const PRECIOS = require("./precios.json"); // CODE -> { id, name, prices: { talle: amount }, priceIds: { ghlPriceId: talle } }

const GHL = "https://services.leadconnectorhq.com";
const LOCATION = "MvmUL33EtUoUyH184hmv";
const MAX_LINES = 40, MAX_QTY = 50;

// MG's province names (see mg-guia.js). Zones set by Mati on 2026-11-02: CABA 7.000, Buenos Aires province 10.000, the five provinces that
// border it 15.000, the rest of the country 20.000. The server charges these (mp-checkout); GHL's own shipping rates cannot tell CABA from
// the province (both are "Buenos Aires" there), which is why the checkout button shows the server's number.
const ZONES = [
  { name: "Capital Federal", fee: 7000, states: ["CIUDAD AUTONOMA DE BUENOS AIRES"] },
  { name: "Buenos Aires", fee: 10000, states: ["BUENOS AIRES"] },
  { name: "Limitrofes de Buenos Aires", fee: 15000, states: ["CORDOBA", "ENTRE RIOS", "LA PAMPA", "RIO NEGRO", "SANTA FE"] },
];
const REST_FEE = 20000; // the other 17 states
const strip = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const up = (s) => strip(s).toUpperCase().replace(/\s+/g, " ").trim();

function shippingFor(provincia) {
  const p = up(provincia);
  const zone = ZONES.find((z) => z.states.includes(p));
  return zone ? { zone: zone.name, fee: zone.fee } : { zone: "Resto del pais", fee: REST_FEE };
}

// Live prices: a price changed in the GHL admin reaches payments within PRICE_TTL_MS. Only the products in the cart are fetched
// (one GET /products/{id}/price each, cached per product per server instance); if GHL is unreachable, or answers without any price,
// that product keeps the price from precios.json, so the checkout never goes down because of GHL.
const PRICE_TTL_MS = Number(process.env.PRICE_TTL_MS) || 60000;
const priceCache = new Map(); // product id -> { at, prices, priceIds }

async function fetchPrices(id, pit) {
  const hit = priceCache.get(id);
  if (hit && Date.now() - hit.at < PRICE_TTL_MS) return hit;
  const res = await fetch(`${GHL}/products/${id}/price?${new URLSearchParams({ locationId: LOCATION, limit: "100" })}`, {
    headers: { Authorization: `Bearer ${pit}`, Version: "2021-07-28", Accept: "application/json" }, signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`GHL prices HTTP ${res.status}`);
  const rows = ((await res.json()).prices || []).filter((p) => !p.deleted && p.amount && p.name);
  if (!rows.length) throw new Error("GHL returned no prices");
  const fresh = { at: Date.now(), prices: {}, priceIds: {} };
  rows.forEach((p) => { fresh.prices[p.name] = p.amount; fresh.priceIds[p._id] = p.name; });
  priceCache.set(id, fresh);
  return fresh;
}

// Products created in GHL after precios.json was generated: slug -> { id, name } from the live product list (cached 5 min per instance).
const CATALOG_TTL_MS = 5 * 60000;
let catalog = { at: 0, bySlug: null };
async function liveCatalog(pit) {
  if (catalog.bySlug && Date.now() - catalog.at < CATALOG_TTL_MS) return catalog.bySlug;
  const bySlug = {};
  for (let offset = 0; offset < 2000; offset += 100) {
    const res = await fetch(`${GHL}/products/?${new URLSearchParams({ locationId: LOCATION, limit: "100", offset: String(offset) })}`, {
      headers: { Authorization: `Bearer ${pit}`, Version: "2021-07-28", Accept: "application/json" }, signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`GHL products HTTP ${res.status}`);
    const page = (await res.json()).products || [];
    page.forEach((p) => { if (p.slug) bySlug[String(p.slug).toUpperCase()] = { id: p._id, name: p.name }; });
    if (page.length < 100) break;
  }
  catalog = { at: Date.now(), bySlug };
  return bySlug;
}

// -> a table shaped like precios.json for the codes in `lines`, with live prices where GHL answered. Never throws.
// A code missing from precios.json is looked up live in GHL (same entry shape); if GHL does not know it either it stays unknown.
async function livePrices(lines, { pit, table = PRECIOS } = {}) {
  const out = { ...table };
  const lpit = process.env.GHL_PURO_HILO_PIT || pit; // the shop's own token first for live lookups: GHL_PIT may be another account
  if (!Array.isArray(lines)) return out;
  const wanted = [...new Set(lines.slice(0, MAX_LINES).map((l) => String((l && l.code) || "").trim().toUpperCase()))].filter((c) => /^[A-Z0-9_-]{1,60}$/.test(c));
  const unknown = wanted.filter((c) => !table[c]);
  if (unknown.length && lpit) {
    try {
      const cat = await liveCatalog(lpit);
      await Promise.all(unknown.filter((c) => cat[c]).map(async (c) => {
        try { const f = await fetchPrices(cat[c].id, lpit); out[c] = { id: cat[c].id, name: cat[c].name, prices: f.prices, priceIds: f.priceIds }; }
        catch (e) { console.log(`prices: ${c} not resolved live (${e.message})`); }
      }));
    } catch (e) { console.log(`prices: live catalog unavailable (${e.message})`); }
  }
  if (!pit) return out;
  const codes = wanted.filter((c) => table[c]);
  await Promise.all(codes.map(async (c) => {
    try { const f = await fetchPrices(table[c].id, pit); out[c] = { ...table[c], prices: f.prices, priceIds: f.priceIds }; }
    catch (e) { const stale = priceCache.get(table[c].id); console.log(`prices: ${c} from precios.json (${e.message})`); if (stale) out[c] = { ...table[c], prices: stale.prices, priceIds: stale.priceIds }; }
  }));
  return out;
}

// lines: [{ code, size, qty }] (size = the Talle; a GHL price id in `priceId` also works). Throws Error with a customer-safe message.
function priceLines(lines, table = PRECIOS) {
  if (!Array.isArray(lines) || !lines.length) throw new Error("El carrito est\u00e1 vac\u00edo");
  if (lines.length > MAX_LINES) throw new Error("Demasiados productos en el carrito");
  const items = lines.map((l) => {
    const code = String((l && l.code) || "").trim().toUpperCase();
    const product = table[code];
    if (!product) throw new Error(`Producto desconocido: ${code || "(sin codigo)"}`);
    const qty = Number(l.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new Error(`Cantidad inv\u00e1lida para ${code}`);
    let size = String(l.size || "").trim();
    if (!size && l.priceId) size = product.priceIds[l.priceId] || "";
    if (!size) { // no size sent: only fine when the product has one price
      const sizes = Object.keys(product.prices);
      if (new Set(sizes.map((s) => product.prices[s])).size === 1) size = sizes[0];
    }
    const unit = product.prices[size];
    if (!unit) throw new Error(`Talle inv\u00e1lido para ${code}: "${size}"`);
    return { code, size, qty, unit, name: product.name };
  });
  return { items, subtotal: items.reduce((a, i) => a + i.unit * i.qty, 0) };
}

// A GHL coupon, valid now? -> { code, discount } or throws. Percentage coupons apply to the subtotal (shipping is not discounted);
// GHL's own rule for this is not documented, so a mismatch with the page's total comes back as a 409 with both numbers.
async function couponDiscount(code, subtotal, { pit, now = new Date() } = {}) {
  const res = await fetch(`${GHL}/payments/coupon?${new URLSearchParams({ altId: LOCATION, altType: "location", code })}`, {
    headers: { Authorization: `Bearer ${pit}`, Version: "2021-07-28", Accept: "application/json" }, signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404 || res.status === 400) throw new Error("El cup\u00f3n no es v\u00e1lido");
  if (!res.ok) throw new Error("No pudimos validar el cup\u00f3n, intent\u00e1 de nuevo");
  const c = await res.json();
  if (!c || String(c.code || "").toUpperCase() !== code.toUpperCase()) throw new Error("El cup\u00f3n no es v\u00e1lido");
  const used = Number(c.usageCount) || 0, limit = Number(c.usageLimit) || 0;
  if (c.status !== "active" || (c.startDate && new Date(c.startDate) > now) || (c.endDate && new Date(c.endDate) < now) || (limit && used >= limit)) throw new Error("El cup\u00f3n no es v\u00e1lido");
  const v = Number(c.discountValue) || 0;
  const raw = c.discountType === "percentage" ? Math.round((subtotal * v) / 100) : v;
  return { code: c.code, discount: Math.min(subtotal, Math.max(0, raw)) };
}

const newRef = () => `PH${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`; // last 10 chars are the MG remito, so they must differ per order

module.exports = { shippingFor, priceLines, livePrices, priceCache, couponDiscount, newRef, up, LOCATION, GHL, ZONES };
