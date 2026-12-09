// app.js — Token Radar dashboard (radar-3 rebuild, 9 Dec 2026).
// SPDX-License-Identifier: MIT
// Renders window.TOKEN_RADAR (written by main.ts). No network, no trackers.
// The page recomputes every implied value from the model inputs and reports
// whether the board matches — a reader can check the maths, not trust it.

(function () {
  'use strict';
  var D = window.TOKEN_RADAR;
  if (!D || !Array.isArray(D.rows)) {
    document.body.innerHTML = '<p class="error">Token Radar data failed to load.</p>';
    return;
  }

  function $(id) { return document.getElementById(id); }
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function recompute(r) {
    return Math.round(r.tvl_usd * r.multiple * r.growth * r.maturity * r.chain_factor);
  }
  function catInfo(name) {
    for (var i = 0; i < D.categories.length; i++) {
      if (D.categories[i].category === name) return D.categories[i];
    }
    return null;
  }

  // ---- Header -------------------------------------------------------------
  $('asOf').textContent = D.as_of;
  var top = D.rows[0];
  $('lede').textContent =
    'Every pre-token DeFi protocol in the snapshot, priced the way a live token would be: ' +
    'its TVL times the mcap/TVL multiple its category actually trades at. ' +
    top.name + ' leads at ' + money(top.implied_value_usd) + ' implied — ' +
    money(top.tvl_usd) + ' of TVL in ' + top.category + '.';
  $('coverage').textContent =
    D.rows.length + ' protocols ranked · ' + D.live.length + ' already live, set aside · ' +
    D.categories.length + ' categories priced · overall median mcap/TVL ' + D.overall_median.toFixed(3) +
    ' (n=' + D.overall_comparable_count + ')';

  // ---- Verification: recompute every row from its model inputs ------------
  var mismatches = 0;
  for (var i = 0; i < D.rows.length; i++) {
    if (recompute(D.rows[i]) !== D.rows[i].implied_value_usd) mismatches++;
  }
  $('verify').textContent =
    mismatches === 0
      ? 'Verified: all ' + D.rows.length + ' implied values on this page recompute exactly from the snapshot figures (TVL x multiple x growth x maturity x chain factor).'
      : 'Warning: ' + mismatches + ' of ' + D.rows.length + ' rows do not recompute from the model inputs.';

  // ---- Spotlight: top 10 ---------------------------------------------------
  var spot = D.rows.slice(0, 10).map(function (r) {
    var thin = r.comparable_count < 3
      ? '<span class="tag thin">thin comparables (n=' + r.comparable_count + ')</span>'
      : '';
    return '<article class="card" data-slug="' + esc(r.slug) + '" tabindex="0">' +
      '<div class="card-rank">#' + r.rank + '</div>' +
      '<h3>' + esc(r.name) + '</h3>' +
      '<p class="card-value">' + money(r.implied_value_usd) + ' <span>implied</span></p>' +
      '<p class="card-sub">' + esc(r.category) + ' &middot; TVL ' + money(r.tvl_usd) + '</p>' +
      '<p class="card-sub">multiple &times;' + r.multiple.toFixed(3) + ' &middot; ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + '</p>' +
      thin + '</article>';
  }).join('');
  $('spotlight').innerHTML = spot;

  // ---- Board: filter / sort / search ---------------------------------------
  var catSel = $('cat');
  var cats = [];
  D.rows.forEach(function (r) { if (cats.indexOf(r.category) === -1) cats.push(r.category); });
  cats.sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });

  var params = new URLSearchParams(location.search);
  if (params.get('category')) catSel.value = params.get('category');
  if (params.get('q')) $('q').value = params.get('q');

  function visibleRows() {
    var q = $('q').value.trim().toLowerCase();
    var cat = catSel.value;
    var rows = D.rows.filter(function (r) {
      if (cat && r.category !== cat) return false;
      if (q && (r.name + ' ' + r.category + ' ' + r.slug).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var sort = $('sort').value;
    rows = rows.slice();
    if (sort === 'implied-desc') rows.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    if (sort === 'implied-asc') rows.sort(function (a, b) { return a.implied_value_usd - b.implied_value_usd; });
    if (sort === 'tvl-desc') rows.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    if (sort === 'name') rows.sort(function (a, b) { return a.name.localeCompare(b.name); });
    return rows;
  }

  function renderBoard() {
    var rows = visibleRows();
    $('count').textContent = rows.length + ' of ' + D.rows.length + ' shown';
    $('board').querySelector('tbody').innerHTML = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '" tabindex="0">' +
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td>' + money(r.tvl_usd) + '</td>' +
        '<td><strong>' + money(r.implied_value_usd) + '</strong></td>' +
        '<td>&times;' + r.multiple.toFixed(3) + (r.fallback ? ' *' : '') + '</td>' +
        '<td>' + esc(r.chains.join(', ')) + '</td></tr>';
    }).join('');
  }
  $('q').addEventListener('input', renderBoard);
  catSel.addEventListener('change', renderBoard);
  $('sort').addEventListener('change', renderBoard);
  renderBoard();

  // ---- Detail --------------------------------------------------------------
  function showDetail(slug) {
    var r = null;
    for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) { r = D.rows[i]; break; }
    if (!r) return;
    var info = catInfo(r.category);
    var catMedian = info && info.categoryMedian !== null ? '&times;' + info.categoryMedian.toFixed(3) : 'none';
    var steps = r.farm_steps.map(function (s) {
      return '<li>' + esc(s) + '</li>';
    }).join('');
    $('detail-body').innerHTML =
      '<h3>#' + r.rank + ' &middot; ' + esc(r.name) + ' <span class="detail-cat">' + esc(r.category) + '</span></h3>' +
      '<p class="detail-value">' + money(r.implied_value_usd) + ' implied value</p>' +
      '<table class="breakdown"><tbody>' +
      '<tr><td>TVL</td><td>' + money(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Category multiple</td><td>&times;' + r.multiple.toFixed(4) +
        ' (category median ' + catMedian + ', n=' + r.comparable_count +
        (r.fallback ? ', fallback to overall median' : '') + ')</td></tr>' +
      '<tr><td>Growth</td><td>&times;' + r.growth.toFixed(4) +
        ' (7d TVL change ' + (r.change_7d === null ? 'n/a' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + ')</td></tr>' +
      '<tr><td>Maturity</td><td>&times;' + r.maturity.toFixed(4) + ' (' + r.age_days + ' days old)</td></tr>' +
      '<tr><td>Chain diversity</td><td>&times;' + r.chain_factor.toFixed(4) + ' (' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ': ' + esc(r.chains.join(', ')) + ')</td></tr>' +
      '<tr class="total"><td>Implied value</td><td>' + money(r.implied_value_usd) + ' (recomputed: ' + money(recompute(r)) + ')</td></tr>' +
      '</tbody></table>' +
      (r.comparable_count < 3
        ? '<p class="note">Thin comparable set: only ' + r.comparable_count + ' token' + (r.comparable_count === 1 ? '' : 's') +
          ' trade in ' + esc(r.category) + ', so the multiple leans heavily on the overall median. Treat the implied value as a range, not a point estimate.</p>'
        : '') +
      '<h4>Farm plan</h4><ol class="steps">' + steps + '</ol>';
    $('detail').hidden = false;
    if (!params.get('view')) $('detail').scrollIntoView();
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-slug]');
    if (el) showDetail(el.getAttribute('data-slug'));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var el = e.target.closest && e.target.closest('[data-slug]');
    if (el) showDetail(el.getAttribute('data-slug'));
  });

  // ---- Live view ------------------------------------------------------------
  $('live-intro').textContent =
    'These ' + D.live.length + ' protocols already have a live token, so they are not ranked — ' +
    'but their real mcap/TVL ratios are the comparables the board is priced from. ' +
    'The highest is ' + D.live[0].name + ' at ' + D.live[0].mcap_tvl.toFixed(2) + 'x.';
  $('live').querySelector('tbody').innerHTML = D.live.map(function (p) {
    return '<tr><td><strong>' + esc(p.name) + '</strong></td><td>' + esc(p.category) + '</td>' +
      '<td>' + money(p.tvl_usd) + '</td><td>' + money(p.mcap_usd) + '</td>' +
      '<td>&times;' + p.mcap_tvl.toFixed(3) + '</td></tr>';
  }).join('');

  // ---- Screenshot views: ?view=board|filtered|detail puts the target -----
  // ---- section at the top of the page (headless screenshots capture the ----
  // ---- un-scrolled viewport, so scrolling to a section yields a blank -----
  // ---- image; hiding the sections above it is the reliable route). -------
  var view = params.get('view');
  if (view) document.body.classList.add('shot-' + view);

  // ---- Deep link: ?slug= opens the detail on load ---------------------------
  if (params.get('slug')) showDetail(params.get('slug'));
})();
