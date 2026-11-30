/* Puro Hilo: filter chips for the newer categories (polleras, remeras, musculosas, conjuntos de bebe, ninos) on the catalog blocks pasted in GHL.
   Loaded by feed-patch.js. The inline live.js in GHL only knows the old kinds, so this tags the cards it left blank, adds the missing chips,
   their #f-<key> anchors and :target CSS (same style live.js uses for brands), and keeps every chip count right. Idempotent, never throws. */
(function () {
  try {
    if (window.__phFilters) return; window.__phFilters = 1;
    var KINDS = [['Camisa', 'camisas'], ['Jean', 'jeans'], ['Pantalon', 'pantalones'], ['Jogger', 'joggers'], ['Short', 'shorts'], ['Blusa', 'blusas'], ['Top', 'blusas'],
      ['Pollera', 'polleras'], ['Remera', 'remeras'], ['Musculosa', 'musculosas'], ['Conjunto', 'conjuntos']];
    var GENDER_EXTRA = []; /* trimmed 2026-11-30: only the main chips stay (see trim()) */
    var TYPE_EXTRA = [];
    var DROP = ['joggers', 'ninos', 'polleras', 'remeras', 'musculosas', 'conjuntos'], BRANDS_KEEP = ['redox', 'salvaje', 'silver board', 'flower 21', 'cool baby'];
    function nameOf(c) { var n = c.querySelector('.pc-name'), k = c.querySelector('.pc-code'); return ((n ? n.textContent : '') + ' ' + (k ? k.textContent : '')).trim(); }
    function gOf(n) { return / de Mujer/.test(n) ? 'mujer' : / de Hombre/.test(n) ? 'hombre' : / de (Ni[nñ][oa]|Beb[eé])/.test(n) ? 'ninos' : ''; }
    function tOf(n) { var t = ''; KINDS.some(function (k) { if (new RegExp('\\b' + k[0] + '\\b').test(n)) { t = k[1]; return true; } }); return t; }
    function run() {
      try {
        var cat = document.querySelector('.ph-catalog'), pf = document.querySelector('.ph-catalog .pf, .pf');
        if (!cat || !pf) return;
        var cards = [].slice.call(cat.querySelectorAll('.pc'));
        if (!cards.length) return;
        cards.forEach(function (c) {
          var n = nameOf(c);
          if (!c.getAttribute('data-t')) { var t = tOf(n); if (t) c.setAttribute('data-t', t); }
          if (!c.getAttribute('data-g')) { var g = gOf(n); if (g) c.setAttribute('data-g', g); }
        });
        function count(att, k) { return cards.filter(function (c) { return c.getAttribute('data-' + att) === k; }).length; }
        var rows = pf.querySelectorAll('.pf-row:not(.pf-brands)'), gRow = rows[0], tRow = rows[1] || rows[0], css = '';
        function add(row, att, list) {
          list.forEach(function (e) {
            var key = e[0], n = count(att, key), id = 'f-' + key;
            var a = pf.querySelector('a[href="#' + id + '"]');
            if (!n && !a) return;
            if (!a && row) { a = document.createElement('a'); a.setAttribute('href', '#' + id); a.innerHTML = e[1] + ' <small>' + n + '</small>'; row.appendChild(a); }
            if (a) { var sm = a.querySelector('small'); if (sm && sm.textContent !== String(n)) sm.textContent = n; }
            if (!document.getElementById(id)) { var s = document.createElement('span'); s.className = 'pf-t'; s.id = id; pf.parentNode.insertBefore(s, pf); }
            if (!document.querySelector('style[data-ph-fx="' + key + '"]')) {
              var st = document.createElement('style'); st.setAttribute('data-ph-fx', key);
              st.textContent = 'html:has(#' + id + ':target) .pc:not([data-' + att + '="' + key + '"]){display:none}html:has(#' + id + ':target) .pf a[href="#' + id + '"]{background:var(--ink);color:var(--cream)}';
              document.head.appendChild(st);
            }
          });
        }
        add(gRow, 'g', GENDER_EXTRA);
        add(tRow, 't', TYPE_EXTRA);
        // keep the counts of the existing gender / type chips correct (live.js counted before the cards were tagged)
        [].forEach.call(pf.querySelectorAll('.pf-row:not(.pf-brands) a'), function (a) {
          var k = (a.getAttribute('href') || '').slice(3), n = cards.length;
          if (k !== 'todos') n = count((k === 'mujer' || k === 'hombre' || k === 'ninos') ? 'g' : 't', k);
          var sm = a.querySelector('small'); if (sm && sm.textContent !== String(n)) sm.textContent = n;
        });
        // trim: hide minor category chips and every brand chip past the whitelisted brands (also drops junk chips built from long product names)
        if (!document.querySelector('style[data-ph-trim]')) { var ts = document.createElement('style'); ts.setAttribute('data-ph-trim', '1'); ts.textContent = '.pf a.ph-hide{display:none!important}'; document.head.appendChild(ts); }
        [].forEach.call(pf.querySelectorAll('.pf-row:not(.pf-brands) a'), function (a) { if (DROP.indexOf((a.getAttribute('href') || '').slice(3)) > -1) a.classList.add('ph-hide'); });
        [].forEach.call(pf.querySelectorAll('.pf-brands a'), function (a) {
          var lab = (a.childNodes[0] ? a.childNodes[0].textContent : a.textContent).trim().toLowerCase();
          a.classList.toggle('ph-hide', BRANDS_KEEP.indexOf(lab) < 0);
        });
        if (!run.hashed && location.hash && /^#f-/.test(location.hash) && document.querySelector(location.hash)) { run.hashed = 1; var h = location.hash; location.hash = ''; location.hash = h; }
      } catch (e) {}
    }
    var timer;
    function soon() { clearTimeout(timer); timer = setTimeout(run, 250); }
    function start() {
      run();
      [1000, 2500, 5000, 9000].forEach(function (ms) { setTimeout(run, ms); });
      var cat = document.querySelector('.ph-catalog');
      if (cat && window.MutationObserver) new MutationObserver(soon).observe(cat, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-t', 'data-g'] });
    }
    // the catalog may not exist yet when this loads: wait for it
    var tries = 0, iv = setInterval(function () {
      if (document.querySelector('.ph-catalog .pc') || ++tries > 60) { clearInterval(iv); start(); }
    }, 250);
  } catch (e) {}
})();
