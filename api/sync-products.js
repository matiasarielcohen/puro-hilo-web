// Puro Hilo: gives every new GHL product its slug (= the product code, lowercased) so its page exists and both sites (purohilo.shop and
// mayorista.purohilo.shop, same live.js catalog) can link to it. Products imported without a Handle have no slug and 404.
// Runs daily from Vercel cron (vercel.json) and can be called by hand. Idempotent: it only touches products with no slug.
const { LOCATION, listProducts, call, bust } = require("./_ghl");

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}` && req.query.key !== secret) return res.status(401).json({ ok: false });
  try {
    bust();
    const list = await listProducts(true);
    const taken = new Set(list.map((p) => p.slug).filter(Boolean));
    const fixed = [], skipped = [];
    for (const p of list.filter((x) => !x.slug)) {
      const code = String(p.name || "").trim().split(/\s+/).pop().toLowerCase().replace(/[^a-z0-9-]/g, "");
      if (!code) { skipped.push(p.name); continue; }
      let slug = code; for (let n = 2; taken.has(slug); n++) slug = `${code}-${n}`; // same code on two products: second gets -2
      await call("PUT", `/products/${p._id}`, { body: { locationId: LOCATION, name: p.name, productType: p.productType || "PHYSICAL", slug } });
      taken.add(slug); fixed.push(slug);
    }
    res.status(200).json({ ok: true, total: list.length, fixed: fixed.length, slugs: fixed, skipped });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 300) });
  }
};
