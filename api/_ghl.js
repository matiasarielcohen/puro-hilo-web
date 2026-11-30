// Puro Hilo admin: thin GHL Products/Media client shared by /api/admin-chat and /api/admin-upload (leading underscore = not an endpoint).
// Token: env GHL_PURO_HILO_PIT only (never GHL_PIT: that is Flujo's own account).
// Needs PIT scopes: products.readonly, products.write, products/prices.readonly, products/prices.write, medias.write.

const GHL = "https://services.leadconnectorhq.com";
const LOCATION = "MvmUL33EtUoUyH184hmv";

const pit = () => process.env.GHL_PURO_HILO_PIT || process.env.GHL_PIT || ""; // on Vercel the Puro Hilo token is stored as GHL_PIT (checkout uses it)

async function call(method, path, { query, body, form } = {}) {
  const token = pit();
  if (!token) throw new Error("Falta el token de GHL en el servidor");
  const qs = query ? "?" + new URLSearchParams(query) : "";
  const headers = { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" };
  let payload;
  if (form) payload = form;
  else if (body) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  // Flaky connections ("fetch failed") get up to 3 tries; POST is never retried (it could create twice).
  let res;
  for (let t = 1; ; t++) {
    try { res = await fetch(GHL + path + qs, { method, headers, body: payload, signal: AbortSignal.timeout(25000) }); break; }
    catch (e) {
      const why = (e.cause && (e.cause.code || e.cause.message)) || e.message;
      console.error(`[ghl] ${method} ${path} try ${t}: ${why}`);
      if (method === "POST" || t >= 3) throw new Error(`No pude conectar con GHL (${why})`);
      await new Promise((r) => setTimeout(r, 600 * t));
    }
  }
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text.slice(0, 300) }; }
  if (!res.ok) throw new Error(`GHL ${method} ${path} -> ${res.status} ${(json.message || json.raw || text).toString().slice(0, 200)}`);
  return json;
}

// ---- products ----
let cache = { at: 0, list: null };
async function listProducts(force = false) {
  if (!force && cache.list && Date.now() - cache.at < 60000) return cache.list;
  const all = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const j = await call("GET", "/products/", { query: { locationId: LOCATION, limit: "100", offset: String(offset) } });
    const page = j.products || [];
    all.push(...page);
    if (page.length < 100) break;
  }
  cache = { at: Date.now(), list: all };
  return all;
}
const bust = () => { cache = { at: 0, list: null }; };

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

async function searchProducts(q, limit = 15) {
  const list = await listProducts();
  const terms = norm(q).split(/\s+/).filter(Boolean);
  const hits = list.filter((p) => { const h = norm(p.name + " " + p.slug); return terms.every((t) => h.includes(t)); });
  return { total_matches: hits.length, products: hits.slice(0, limit).map(brief) };
}
const brief = (p) => ({ id: p._id, name: p.name, status: p.status, in_store: p.availableInStore, image: p.image || "", sizes: ((p.variants || [])[0] || { options: [] }).options.map((o) => o.name) });

async function getPrices(productId) {
  const j = await call("GET", `/products/${productId}/price`, { query: { locationId: LOCATION, limit: "100" } });
  return (j.prices || []).filter((x) => !x.deleted);
}

async function getProduct(productId) {
  const j = await call("GET", `/products/${productId}`, { query: { locationId: LOCATION } });
  return j.product || j;
}

async function describe(productId) {
  const [p, prices] = await Promise.all([getProduct(productId), getPrices(productId)]);
  return { ...brief(p), description: String(p.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500),
    prices: prices.map((x) => ({ price_id: x._id, size: x.name, amount: x.amount, currency: x.currency })) };
}

// amount for every size, or one size. Returns what changed.
async function setPrice(productId, amount, size) {
  amount = Number(amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) throw new Error("Precio inválido");
  const prices = await getPrices(productId);
  if (!prices.length) throw new Error("El producto no tiene precios");
  const target = size ? prices.filter((x) => String(x.name).toLowerCase() === String(size).toLowerCase()) : prices;
  if (!target.length) throw new Error(`No hay talle "${size}". Talles: ${prices.map((x) => x.name).join(", ")}`);
  const changed = [];
  for (const pr of target) {
    const body = { name: pr.name, type: pr.type || "one_time", currency: pr.currency || "ARS", amount, locationId: LOCATION, variantOptionIds: pr.variantOptionIds || [], trackInventory: !!pr.trackInventory };
    await call("PUT", `/products/${productId}/price/${pr._id}`, { body });
    changed.push({ size: pr.name, from: pr.amount, to: amount });
  }
  bust();
  return { product_id: productId, changed };
}

async function checkImageUrl(url) {
  if (!/^https:\/\/(files\.leadconnectorhq\.com|assets\.cdn\.filesafe\.space|storage\.googleapis\.com)\/[^\s]+$/.test(url || "")) throw new Error("URL de imagen invalida (solo fotos subidas desde el chat)");
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok || !/^image\//.test(r.headers.get("content-type") || "")) throw new Error(`La URL de la imagen no existe o no es una imagen (${r.status}). Copia la URL exacta de "[Imagen subida: ...]", sin cambiar ninguna letra.`);
}

async function setImage(productId, url) {
  await checkImageUrl(url);
  const p = await getProduct(productId);
  const body = productBody(p);
  body.image = url;
  const medias = Array.isArray(p.medias) ? p.medias : [];
  const hasFeatured = medias.some((m) => m.isFeatured);
  body.medias = medias.length
    ? medias.map((m, i) => (hasFeatured ? m.isFeatured : i === 0) ? { ...m, url } : m)
    : [{ id: rid(), title: String(p.name || "foto").slice(0, 80), url, type: "image", isFeatured: true, priceIds: [] }];
  await call("PUT", `/products/${productId}`, { body });
  bust();
  return { product_id: productId, image: url };
}

// GHL's update wants the whole product, so we resend what we read.
function productBody(p) {
  const b = { name: p.name, locationId: LOCATION, productType: p.productType || "PHYSICAL", description: p.description || "", image: p.image || "",
    availableInStore: p.availableInStore !== false, variants: p.variants || [] };
  if (p.slug) b.slug = p.slug;
  if (p.statementDescriptor) b.statementDescriptor = p.statementDescriptor;
  return b;
}

const rid = () => Math.random().toString(36).slice(2, 13);

async function createProduct({ name, description, price, sizes, colors, image_url, in_store = true }) {
  name = String(name || "").trim();
  if (name.length < 3 || name.length > 200) throw new Error("Nombre inválido");
  price = Number(price);
  if (!Number.isFinite(price) || price <= 0) throw new Error("Precio inválido");
  const sizeList = [...new Set((sizes || []).map((s) => String(s).trim()).filter(Boolean))].slice(0, 30);
  const options = sizeList.map((n) => ({ id: rid(), name: n }));
  // the slug (= product code, last word of the name) is what makes the product page and the catalog card exist on both sites
  const slug = name.split(/\s+/).pop().toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (slug.length < 3) throw new Error("El nombre debe terminar con el codigo del producto (ej. ... SOK-261M)");
  const body = { name, slug, locationId: LOCATION, productType: "PHYSICAL", description: description ? String(description).replace(/[<>]/g, "").split("\n").filter(Boolean).map((l) => `<p>${l}</p>`).join("") : "",
    image: image_url || "", availableInStore: !!in_store, variants: options.length ? [{ id: rid(), name: "Talle", options }] : [] };
  // 2+ colours (and at least one size) -> second variant "Color"; one price per Talle x Color named "Talle / Color" (same as existing products)
  const colorList = [...new Set((Array.isArray(colors) ? colors : []).map((s) => String(s).trim()).filter(Boolean))].slice(0, 30);
  const colorOptions = colorList.length >= 2 && options.length ? colorList.map((n) => ({ id: rid(), name: n })) : [];
  if (colorOptions.length) body.variants.push({ id: rid(), name: "Color", options: colorOptions });
  // the product detail page renders the photo from `medias` (not `image`): without a featured entry it shows GHL's placeholder
  if (image_url) body.medias = [{ id: rid(), title: name.slice(0, 80), url: image_url, type: "image", isFeatured: true, priceIds: [] }];
  const created = await call("POST", "/products/", { body });
  const id = created._id || (created.product && created.product._id);
  if (!id) throw new Error("GHL no devolvió el id del producto");
  try {
    const mk = (n, optionIds) => call("POST", `/products/${id}/price`, { body: { name: n, type: "one_time", currency: "ARS", amount: price, locationId: LOCATION, variantOptionIds: optionIds, product: id } });
    if (colorOptions.length) { for (const o of options) for (const c of colorOptions) await mk(`${o.name} / ${c.name}`, [o.id, c.id]); }
    else if (options.length) for (const o of options) await mk(o.name, [o.id]);
    else await mk("Precio", []);
  } catch (e) {
    await call("DELETE", `/products/${id}`, { query: { locationId: LOCATION } }).catch(() => {}); // no half-made products
    throw e;
  }
  bust();
  return { product_id: id, name, price, sizes: sizeList };
}

async function deleteProduct(productId) {
  const p = await getProduct(productId);
  const urls = new Set([p.image, ...(Array.isArray(p.medias) ? p.medias.map((m) => m.url) : [])].filter(Boolean));
  await call("DELETE", `/products/${productId}`, { query: { locationId: LOCATION } });
  bust();
  const photos = await deleteOwnPhotos(urls, productId); // the product's own photo file must not stay in the media library
  return { deleted: true, product_id: productId, name: p.name, photos_deleted: photos };
}

// Deletes the media-library files behind a deleted product's photo URLs, unless another product still uses the same file.
async function deleteOwnPhotos(urls, deletedId) {
  let n = 0;
  try {
    const wanted = new Map(); // media path -> url, only files in this location's media library
    for (const u of urls) { const m = String(u).match(/assets\.cdn\.filesafe\.space\/(.+)$/); if (m && m[1].startsWith(LOCATION + "/media/")) wanted.set(m[1], u); }
    if (!wanted.size) return 0;
    const others = (await listProducts(true)).filter((x) => x._id !== deletedId);
    const inUse = (u) => others.some((x) => x.image === u);
    for (let off = 0; off < 2000 && wanted.size; off += 100) {
      const j = await call("GET", "/medias/files", { query: { altType: "location", altId: LOCATION, type: "file", limit: "100", offset: String(off), sortBy: "createdAt", sortOrder: "desc" } });
      const files = j.files || [];
      for (const f of files) {
        if (f.path && wanted.has(f.path)) {
          if (!inUse(wanted.get(f.path))) { await call("DELETE", `/medias/${f._id}`, { query: { altType: "location", altId: LOCATION } }); n++; }
          wanted.delete(f.path);
        }
      }
      if (files.length < 100) break;
    }
  } catch (e) { console.error("[ghl] deleteOwnPhotos:", e.message); }
  return n;
}

// ---- media ----
async function uploadImage({ filename, mime, buffer }) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mime }), filename);
  form.append("hosted", "false");
  form.append("name", filename);
  const j = await call("POST", "/medias/upload-file", { form });
  if (!j.url) throw new Error("GHL no devolvio la URL de la imagen");
  // The product detail page only renders assets.cdn.filesafe.space/<media path>; files.leadconnectorhq.com URLs show the placeholder.
  return { url: (await filesafeUrl(j.fileId, filename)) || j.url, fileId: j.fileId };
}

async function filesafeUrl(fileId, filename) {
  if (!fileId) return "";
  try {
    const j = await call("GET", "/medias/files", { query: { altType: "location", altId: LOCATION, type: "file", query: filename, limit: "20", sortBy: "createdAt", sortOrder: "desc" } });
    const f = (j.files || []).find((x) => x._id === fileId);
    return f && f.path ? `https://assets.cdn.filesafe.space/${f.path}` : "";
  } catch (e) { console.error("[ghl] filesafeUrl:", e.message); return ""; }
}

module.exports = { LOCATION, listProducts, searchProducts, describe, setPrice, setImage, createProduct, deleteProduct, uploadImage, filesafeUrl, getProduct, getPrices, bust, call };
