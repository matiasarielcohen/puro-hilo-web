/* Puro Hilo: makes the catalog blocks pasted in GHL see EVERY product, with no re-paste when products are added.
   Loaded first (GHL header), it wraps fetch(): the public product feed is read in full (100 per page), and a product that GHL has not
   given a slug yet gets its code (last word of the name) as slug, which https://puro-hilo.flujo.com.ar/api/sync-products writes back to GHL. */
(function () {
  if (window.__phFeed || !window.fetch) return; window.__phFeed = 1;
  var orig = window.fetch.bind(window), RE = /backend\.leadconnectorhq\.com\/products\/public\//;
  function page(url, off) { return orig(url.replace(/([?&])(limit|offset)=\d+/g, '$1_$2=').replace(/\?/, '?limit=100&offset=' + off + '&')).then(function (r) { return r.json(); }); }
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!RE.test(url)) return orig(input, init);
    var all = [];
    function next(off) {
      return page(url, off).then(function (d) {
        var ps = d.products || []; all = all.concat(ps);
        return ps.length >= 100 && off < 3000 ? next(off + ps.length) : all;
      });
    }
    return next(0).then(function (ps) {
      var seen = {};
      ps = ps.filter(function (p) { return !seen[p._id] && (seen[p._id] = 1); }).map(function (p) {
        if (!p.slug && p.name) p.slug = String(p.name).split(' ').pop().toLowerCase();
        return p;
      });
      return new Response(JSON.stringify({ products: ps, total: ps.length }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }).catch(function () { return orig(input, init); });
  };

  // newer categories (polleras, remeras, kids...) need extra filter chips the inline catalog script does not know
  function chips() { try { var s = document.createElement('script'); s.src = 'https://puro-hilo.flujo.com.ar/assets/filters-extra.js'; s.async = true; document.head.appendChild(s); } catch (e) {} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', chips); else chips();
})();
