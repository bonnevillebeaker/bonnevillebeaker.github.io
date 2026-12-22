/* ================= Topic tracker (bottom of News.html and Archive.html) =================
 * Type any topic, or pick one from the trending cluster, and see how much of our coverage is ABOUT it.
 *
 * How it works (nothing is sent to a server):
 *  1. A small AI model (MiniLM, ~23 MB, downloaded once and kept by the browser) turns the topic into
 *     384 numbers that capture its meaning. Every story was turned into numbers the same way (embed_stories.py).
 *  2. The chart: each story has a 48-byte "signature" (vectors/m/), so years of stories load quickly.
 *     A story counts when its signature says it is close enough in meaning (COUNT_MIN). Each point is one day's
 *     share of stories; the line pools each day with the day before and after.
 *  3. The list: the closest stories in the dates shown are checked against their full numbers (vectors/*.bin),
 *     so the list itself is exact. Stories just under the cut are shown as related, not counted.
 *  4. The trending cluster counts phrases for the dates shown; it only suggests topics.
 *     trending_blocklist.txt hides or renames phrases.
 * Add ?tt-debug to the page address to see each listed story's closeness score.
 * Both pages run this same file, so they always match.
 */
(function () {
  "use strict";
  var host = document.getElementById("analytics");
  if (!host) return;

  var HOOK = window.BB_ANALYTICS || {};           // tests can supply their own embed()
  var TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js";
  var MODEL = "Xenova/all-MiniLM-L6-v2";
  var VEC = "vectors/", DIM = 384;
  var EXAMPLES = ["CRISPR", "CRISPR mice research", "dark matter", "GLP-1 weight loss drugs", "El Niño", "quantum error correction"];
  // How close in meaning (0 to 1) a story must be. Raise COUNT_MIN if unrelated stories get counted,
  // lower it if clearly related ones are missed. ?tt-debug shows each story's score to help choose.
  var COUNT_MIN = 0.45, RELATED_MIN = 0.38;
  var DEBUG = /[?&]tt-debug\b/.test(location.search);

  /* ---------- small helpers ---------- */
  function el(tag, props, kids) {
    var e = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === "text") e.textContent = props[k]; else if (k === "class") e.className = props[k]; else e.setAttribute(k, props[k]);
    });
    (kids || []).forEach(function (c) { e.append(c); });
    return e;
  }
  var SVGNS = "http://www.w3.org/2000/svg";
  function sv(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function dayNum(s) { return Math.round(Date.parse(s + "T00:00:00Z") / 86400000); }
  function dayLabel(n, long) {
    return new Date(n * 86400000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: long ? "numeric" : undefined });
  }
  function getJSON(u, fresh) {
    return fetch(u, fresh ? { cache: "no-cache" } : undefined).then(function (r) { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); });
  }
  function getBuf(u) {
    return fetch(u).then(function (r) { if (!r.ok) throw new Error(u + " " + r.status); return r.arrayBuffer(); });
  }
  function mapLimit(list, n, fn) {
    var out = new Array(list.length), i = 0;
    function worker() {
      if (i >= list.length) return Promise.resolve();
      var k = i++;
      return fn(list[k]).then(function (v) { out[k] = v; }).then(worker);
    }
    var ws = []; for (var j = 0; j < Math.min(n, list.length); j++) ws.push(worker());
    return Promise.all(ws).then(function () { return out; });
  }
  var HALF = (function () {                        // half-precision number -> ordinary number, via lookup table
    var t = new Float32Array(65536);
    for (var u = 0; u < 65536; u++) {
      var s = (u & 0x8000) ? -1 : 1, e = (u >> 10) & 31, f = u & 1023;
      t[u] = e === 0 ? s * Math.pow(2, -14) * (f / 1024) : e === 31 ? (f ? NaN : s * Infinity) : s * Math.pow(2, e - 15) * (1 + f / 1024);
    }
    return t;
  })();

  /* ---------- page ---------- */
  var css = ".tt{margin-top:48px;padding-top:24px;border-top:1px solid #dbe5e6}" +
    ".tt h2{margin:0 0 6px}.tt-intro{margin:0 0 14px;color:#4a5b5e}" +
    ".tt-form{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px}" +
    ".tt-form input[type=search]{flex:1 1 260px;max-width:460px;box-sizing:border-box;padding:10px 14px;border:1px solid #bcd9dd;border-radius:999px;font:inherit}" +
    ".tt-form input[type=search]:focus{outline:2px solid #1f6f7a;outline-offset:2px}" +
    ".tt-btn,.tt select{font:inherit;padding:8px 16px;border:1px solid #bcd9dd;border-radius:999px;background:#fff;color:#176b76;cursor:pointer}" +
    ".tt-btn.tt-go{background:#176b76;border-color:#176b76;color:#fff}" +
    ".tt-btn:hover{border-color:#176b76}.tt-btn:focus-visible,.tt select:focus-visible{outline:2px solid #1f6f7a;outline-offset:2px}" +
    ".tt-cloud{min-height:240px;margin:0 0 4px}.tt-cloud svg{display:block;margin:0 auto;max-width:100%}" +
    ".tt-word{cursor:pointer;outline:none}.tt-word text{font-weight:700}.tt-word rect{fill:transparent}" +
    ".tt-word:hover rect,.tt-word[aria-pressed=true] rect{fill:#dff0f2}.tt-word:focus-visible rect{stroke:#1f6f7a;stroke-width:2}" +
    ".tt-cap:empty{display:none}.tt-cap{margin:12px 0;font-size:.9rem;color:#4a5b5e}.tt-status{scroll-margin-top:80px}" +
    ".tt-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}.tt-chips .tt-btn{padding:4px 12px;font-size:.9rem}" +
    ".tt-status{min-height:1.4em;margin:0 0 8px;font-size:.95rem}.tt-status.warn{color:#8a4b00}" +
    ".tt-box{position:relative}.tt-box svg{display:block;width:100%;height:auto;touch-action:pan-y}" +
    ".tt-tip{position:absolute;pointer-events:none;background:#fff;border:1px solid #bcd9dd;border-radius:8px;padding:6px 10px;font-size:.85rem;line-height:1.4;box-shadow:0 2px 8px rgba(0,0,0,.12);white-space:nowrap;z-index:5}" +
    ".tt-tip[hidden]{display:none}" +
    ".tt-read{margin:6px 0 14px;font-size:1.1rem;line-height:1.5;color:#2b2b2b}.tt-read b{color:#176b76}" +
    ".tt-plot,.tt-axis{position:absolute;left:0;right:0;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;outline:none}" +
    ".tt-plot{top:0;cursor:grab}.tt-axis{bottom:0;cursor:ew-resize}.tt-dragging .tt-plot{cursor:grabbing}" +
    ".tt-plot:focus-visible,.tt-axis:focus-visible{outline:2px solid #1f6f7a;outline-offset:1px;border-radius:8px}" +
    ".tt-about{margin:8px 0 0;font-size:.9rem;color:#4a5b5e}.tt-about summary{cursor:pointer;color:#176b76}.tt-about ol{margin:8px 0 0;padding-left:20px}.tt-about li{margin:4px 0}.tt h3{margin:22px 0 0;font-size:1.05rem}" +
    "";
  var style = el("style", { text: css }); document.head.append(style);

  var input = el("input", { type: "search", id: "tt-q", placeholder: "Try: CRISPR mice research", autocomplete: "off", "aria-label": "Topic to track" });
  var go = el("button", { type: "submit", class: "tt-btn tt-go", text: "Track topic" });
  var form = el("form", { class: "tt-form", role: "search" }, [input, go]);
  var chips = el("div", { class: "tt-chips", "aria-label": "Example topics" });
  function setChips(list) {                        // only used if the trending cluster can't be drawn
    chips.textContent = "";
    list.forEach(function (t) { var b = el("button", { type: "button", class: "tt-btn", text: t }); b.addEventListener("click", function () { input.value = t; run(); }); chips.append(b); });
  }
  var cloud = el("div", { class: "tt-cloud", role: "group", "aria-label": "Trending phrases" });
  var cloudCap = el("p", { class: "tt-cap", text: "Finding trending phrases…" });
  var status = el("p", { class: "tt-status", role: "status", "aria-live": "polite" });
  var box = el("div", { class: "tt-box", hidden: "hidden" });
  var tip = el("div", { class: "tt-tip", hidden: "hidden" }); 
  var plot = el("div", { class: "tt-plot", tabindex: "0", role: "slider" });
  var axis = el("div", { class: "tt-axis", tabindex: "0", role: "slider", "aria-label": "Days shown. Arrow keys show more or fewer days." });
  box.append(plot, axis, tip);
  var read = el("p", { class: "tt-read" });
  var about = el("details", { class: "tt-about", hidden: "hidden" }, [el("summary", { text: "How this data is collected" }),
    el("ol", {}, ["A small AI reads each title and summary, removes what isn\u2019t science, and sorts the rest by field.",
      "A second AI turns each story into 384 numbers that capture its meaning. Close numbers mean similar stories.",
      "Your topic is turned into numbers the same way. A story counts when its meaning is close enough, even if it uses different words.",
      "Each point is one day\u2019s share of stories. The line blends 3 days. Wider shading means less certain. Long ranges use a compact copy of each story\u2019s numbers, so they are estimates."].map(function (t) { return el("li", { text: t }); }))]);
  var listHead = el("h3", { style: "scroll-margin-top:80px" });
  var jump = el("button", { type: "button", class: "tt-btn", hidden: "hidden", style: "margin:8px 0 2px" });
  var list = el("ul", { class: "news-list" });
  var more = el("button", { type: "button", class: "tt-btn", hidden: "hidden" });
  var simHead = el("h3", { text: "Related stories (not counted)", hidden: "hidden" });
  var simList = el("ul", { class: "news-list" });
  host.className = "tt";
  host.append(el("h2", { id: "analytics-h", text: "Track a topic" }),
    el("p", { class: "tt-intro", text: "Type a topic or tap one below." }),
    form, status, read, box, jump, about, cloudCap, cloud, chips, listHead, list, more, simHead, simList);

  /* ---------- data ---------- */
  var meta = null, dayCache = {};
  /* ---------- the model in the browser ---------- */
  var embedP = null;
  function progress(p) {
    if (p && p.status === "progress" && /\.onnx$/.test(p.file || "")) status.textContent = "Loading the search model (first visit only, about 23 MB): " + Math.round(p.progress || 0) + "%";
  }
  function cosine(a, b) {
    var d = 0, x = 0, y = 0;
    for (var i = 0; i < a.length && i < b.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
    return d / Math.sqrt(x * y);
  }
  function getEmbedder() {
    if (HOOK.embed) return Promise.resolve(HOOK.embed);
    if (!embedP) {
      status.textContent = "Loading the search model (first visit only, about 23 MB)…";
      embedP = import(TRANSFORMERS).then(function (T) {
        T.env.allowLocalModels = false;
        return T.pipeline("feature-extraction", MODEL, { progress_callback: progress });
      }).then(function (pipe) {
        var fn = function (text) {
          return pipe(text, { pooling: "mean", normalize: true }).then(function (o) { return Float32Array.from(o.data); });
        };
        // Compare with the numbers the Python script made for the same sentences
        var chk = (meta && meta.check) || [];
        return Promise.all(chk.map(function (c) { return fn(c.text).then(function (v) { return cosine(v, c.v); }); })).then(function (cs) {
          console.log("Browser vs script agreement:", cs);
          fn.mismatch = cs.length > 0 && Math.min.apply(null, cs) < 0.97;
          return fn;
        });
      }).catch(function (e) { embedP = null; throw e; });
    }
    return embedP;
  }

  /* ---------- closeness in meaning ---------- */
  function unit(v) { var n = 0; for (var i = 0; i < v.length; i++) n += v[i] * v[i]; n = Math.sqrt(n) || 1; var o = new Float32Array(v.length); for (i = 0; i < v.length; i++) o[i] = v[i] / n; return o; }

  /* ---------- counting stories by meaning (the numbers in the chart) ----------
   * Signatures: one bit per number, set where the number is above zero. The more bits a story's signature
   * shares with the topic's, the closer they are; vectors/m/index.json ("cos") turns the count of differing
   * bits into an estimated closeness. */
  var POP = new Uint8Array(256);
  for (var p8 = 1; p8 < 256; p8++) POP[p8] = (p8 & 1) + POP[p8 >> 1];
  var SIGB = DIM / 8, sigs = null, sigsP = null;
  function loadSigs() {                            // every month's signatures, oldest first
    if (!sigsP) sigsP = getJSON(VEC + "index.json", true).then(function (m) {
      meta = meta || m;
      return getJSON(VEC + "m/index.json", true).then(fromMonths, function () {
        console.warn("vectors/m/ is missing; building signatures from the day files");
        return fromDays(m);
      });
    }).then(function (S) { sigs = S; return S; }).catch(function (e) { sigsP = null; throw e; });
    return sigsP;
  }
  function fromMonths(idx) {
    var months = Object.keys(idx.months).sort();
    return mapLimit(months, 6, function (m) { return getBuf(VEC + "m/" + m + ".sig?n=" + idx.months[m].n); }).then(function (bufs) {
      var N = 0; months.forEach(function (m) { N += idx.months[m].n; });
      var bytes = new Uint8Array(N * SIGB), day = new Int32Array(N), key = new Array(N), pos = new Int32Array(N), at = 0;
      months.forEach(function (m, k) {
        var b = new Uint8Array(bufs[k]), info = idx.months[m];
        Object.keys(info.prints || {}).forEach(function (d) { PRINT[d] = info.prints[d]; });
        if (b.length !== info.n * SIGB) { console.warn("signatures for", m, "do not line up; skipped"); return; }
        bytes.set(b, at * SIGB);
        Object.keys(info.days).sort().forEach(function (d) {
          for (var i = 0; i < info.days[d]; i++, at++) { day[at] = dayNum(d); key[at] = d; pos[at] = i; }
        });
      });
      return { N: at, bytes: bytes, day: day, key: key, pos: pos, cos: Float32Array.from(idx.cos) };
    });
  }
  function fromDays(m) {                           // backup: the same signatures, made from the full day files
    var keys = Object.keys(m.days).filter(function (k) { return m.days[k].n > 0; }).sort();
    return mapLimit(keys, 8, loadDay).then(function (days) {
      var N = 0; days.forEach(function (d) { N += d.rows.length; });
      var bytes = new Uint8Array(N * SIGB), day = new Int32Array(N), key = new Array(N), pos = new Int32Array(N), at = 0;
      days.forEach(function (d) {
        for (var i = 0; i < d.rows.length; i++, at++) {
          for (var j = 0, o = i * DIM; j < DIM; j++) { var u = d.u[o + j]; if (u && !(u & 0x8000)) bytes[at * SIGB + (j >> 3)] |= 1 << (j & 7); }
          day[at] = dayNum(d.key); key[at] = d.key; pos[at] = i;
        }
      });
      var cos = new Float32Array(DIM + 1);
      for (var h = 0; h <= DIM; h++) cos[h] = Math.cos(Math.PI * h / DIM) - 0.035; // roughly what the measured table gives
      return { N: at, bytes: bytes, day: day, key: key, pos: pos, cos: cos };
    });
  }
  function signature(v) {
    var out = new Uint8Array(SIGB);
    for (var j = 0; j < DIM; j++) if (v[j] > 0) out[j >> 3] |= 1 << (j & 7);
    return out;
  }
  function closeness(S, q) {                       // estimated closeness of every story to the topic
    var sig = signature(q), out = new Float32Array(S.N), B = S.bytes, C = S.cos;
    for (var i = 0; i < S.N; i++) {
      var h = 0, o = i * SIGB;
      for (var j = 0; j < SIGB; j++) h += POP[B[o + j] ^ sig[j]];
      out[i] = C[h];
    }
    return out;
  }
  var WEEK = 7, WEEK_MIN = 50;                     // "up" or "down" compares the last 7 days shown with the days before, if both have 50 stories
  var BLEND_MIN = 15;                              // the line needs this many stories across its 3 days
  function tally(text, q) {                        // score every story once; dragging then only re-adds daily totals
    var S = sigs, est = closeness(S, q), from = domain.a - WEEK, L = corpus.last - from + 1;
    var R = { name: text, q: q, est: est, from: from, num: new Float64Array(L), den: new Float64Array(L), cut: COUNT_MIN };
    recount(R, COUNT_MIN);
    return R;
  }
  // The signatures only estimate closeness. Once the list has checked the stories in the dates shown exactly,
  // the cutoff is moved so the chart counts as many stories there as the list does, for every date.
  function recount(R, cut) {
    var S = sigs, L = R.num.length;
    R.cut = cut; R.num.fill(0); R.den.fill(0);
    for (var i = 0; i < S.N; i++) {
      var d = S.day[i] - R.from;
      if (d < 0 || d >= L) continue;
      R.den[d]++;
      if (R.est[i] >= cut) R.num[d]++;
    }
  }
  function applyExact(R) {                         // exact counts replace the estimate for the days scored exactly
    var x = R.exactDays;
    if (!x) return;
    for (var day = x.a; day <= x.b; day++) { var d = day - R.from; if (d >= 0 && d < R.num.length) R.num[d] = x.n[day] || 0; }
  }
  function tune(R, a, b, hits) {
    var e = [], S = sigs;
    for (var i = 0; i < S.N; i++) if (S.day[i] >= a && S.day[i] <= b) e.push(R.est[i]);
    if (!e.length) return;
    e.sort(function (x, y) { return y - x; });
    var cut = hits > 0 ? e[Math.min(hits, e.length) - 1] : e[0] + 1e-6;
    recount(R, Math.max(COUNT_MIN - 0.15, Math.min(COUNT_MIN + 0.15, cut)));
    applyExact(R);
  }
  function between(R, a, b) {                      // plain sums from day a to day b
    var o = { a: a, b: b, hits: 0, total: 0 };
    for (var d = Math.max(a, R.from), z = Math.min(b, corpus.last); d <= z; d++) { o.hits += R.num[d - R.from]; o.total += R.den[d - R.from]; }
    return o;
  }
  function wilson(k, n) {                          // 95% range for a share, given k of n stories
    var p = k / n, z = 1.96, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, c - h), Math.min(1, c + h)];
  }
  // Is the last week shown really different from the days before it, or could it be chance?
  function trend(R) {
    if (bounds.b - bounds.a < WEEK) return "";
    var now = between(R, bounds.b - WEEK + 1, bounds.b), old = between(R, bounds.a, bounds.b - WEEK);
    if (now.total < WEEK_MIN || old.total < WEEK_MIN) return "";
    if (now.hits + old.hits < 10) return "";
    var x = now.hits / now.total, y = old.hits / old.total, all = (now.hits + old.hits) / (now.total + old.total), z = (x - y) / Math.sqrt(all * (1 - all) * (1 / now.total + 1 / old.total));
    if (Math.abs(z) < 2.58) return ""; // 99% level, because people try many topics
    return (z > 0 ? "Up" : "Down") + " from " + pct(y) + " to " + pct(x) + " in the last 7 days" +
      (now.total / WEEK > 2 * old.total / (bounds.b - WEEK - bounds.a + 1) ? ", possibly because we added outlets." : ".");
  }
  function pct(v) { return v === 0 ? "0%" : v < 0.001 ? "<0.1%" : v < 0.1 ? (v * 100).toFixed(1).replace(/\.0$/, "") + "%" : Math.round(v * 100) + "%"; }
  function num(n) { return n.toLocaleString("en-US"); }
  function spanLabel(a, b) { return a === b ? dayLabel(a) : dayLabel(a) + " to " + dayLabel(b); }

  /* ---------- the trend line ----------
   * Drag the date axis to stretch or squeeze time: its left half moves the start date, its right half the end date. Drag the chart to move through time.
   * Two fingers do both. The dates shown also set the dates for the trending cluster and the story list. */
  var selected = null, last = null, boxWidth = 0, hover = null; // selected = the day that was tapped
  var domain = { a: 0, b: 0 }, bounds = { a: 0, b: 0 };         // all days we can show / whole days shown now
  var view = { a: 0, b: 0 }, MIN_SPAN = 5, START_SPAN = 30;     // the same as bounds but with fractions, so dragging is smooth
  var M = { l: 44, r: 46, t: 14, b: 40 }, AXIS = 34, cur = null;
  function setDomain() {
    var days = corpus.stories.map(function (s) { return s.day; }).sort(function (x, y) { return x - y; });
    domain.b = corpus.last;                        // starts where our coverage starts: the oldest 5% of stories are scattered over many years
    domain.a = Math.min(days[Math.floor(days.length * 0.05)], domain.b - START_SPAN);
    var a = domain.b - START_SPAN + 1, b = domain.b;
    try {
      var k = JSON.parse(sessionStorage.getItem("bb_tt_dates"));
      if (k && k.a >= domain.a && k.b <= domain.b && k.b - k.a >= MIN_SPAN - 1) { a = k.a; b = k.b; }
    } catch (e) {}
    bounds = { a: a, b: b }; view = { a: a, b: b };
  }
  function plotWidth() { return Math.max(1, boxWidth - M.l - M.r); }
  function X(day) { return M.l + (day - view.a) / (view.b - view.a) * plotWidth(); }
  function dayAt(x) { return view.a + (x - M.l) / plotWidth() * (view.b - view.a); }
  function setView(a, b) {                         // kept inside the days we have; span kept between 5 days and everything
    var span = Math.max(MIN_SPAN - 1, Math.min(domain.b - domain.a, b - a));
    b = Math.min(domain.b, b); a = b - span;
    if (a < domain.a) { a = domain.a; b = a + span; }
    view = { a: a, b: b };
    bounds = { a: Math.ceil(a - 0.01), b: Math.floor(b + 0.01) };
    if (selected !== null && (selected < bounds.a || selected > bounds.b)) selected = null;
    if (last) { draw(last); readout(last); }
  }
  var settleTimer;
  function settle() {                              // dragging finished: line up with whole days, then redo the slower parts
    clearTimeout(settleTimer);
    var days = Math.round(view.b - view.a), b = Math.round(view.b);
    setView(b - days, b);
    try { sessionStorage.setItem("bb_tt_dates", JSON.stringify(bounds)); } catch (e) {}
    updateCloud();
    if (last) { stories(last); remember(); }
  }

  function draw(R) {
    box.hidden = false;                            // first, because a hidden box has no width to measure
    var width = Math.floor(box.clientWidth); if (!width) return;
    boxWidth = width;
    var H = width < 560 ? 240 : 290, base = H - M.b, pts = [], peak = 0, right = width - M.r, i;
    for (var d = Math.floor(view.a) - 1; d <= Math.min(domain.b, Math.ceil(view.b) + 1); d++) { // one day past each edge, clipped, so the line runs off smoothly
      var p = between(R, d, d); p.day = d; p.v = p.total ? p.hits / p.total : 0;
      var m3 = between(R, d - 1, d + 1);           // the line: the day with its neighbours, all stories pooled (the newest day has only one neighbour)
      p.ok = m3.total >= BLEND_MIN; p.line = m3.total ? m3.hits / m3.total : 0;
      if (p.ok) { p.range = wilson(m3.hits, m3.total); peak = Math.max(peak, p.line, p.total >= BLEND_MIN ? p.v : 0); }
      pts.push(p);
    }
    // Starts at zero, and never zooms in past 1%, so a rare topic looks rare
    var top = [0.01, 0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3, 0.4, 0.6, 0.8, 1].filter(function (s) { return s >= Math.min(1, peak * 1.1); })[0];
    function Y(v) { return base - Math.min(1, v / top) * (base - M.t); }
    function text(x, y, s, anchor, fill, weight, size) { var t = sv("text", { x: x, y: y, "text-anchor": anchor, "font-size": size || 12, fill: fill || "#5b6b6e", "font-weight": weight || 400, "font-family": "Arial, sans-serif" }); t.textContent = s; return t; }
    var svg = sv("svg", { width: width, height: H, viewBox: "0 0 " + width + " " + H, "aria-hidden": "true" });
    var clip = sv("clipPath", { id: "tt-clip" }); clip.append(sv("rect", { x: M.l - 5, y: 0, width: plotWidth() + 10, height: H }));
    var g = sv("g", { "clip-path": "url(#tt-clip)" });
    var exact = sv("clipPath", { id: "tt-clip-line" }); exact.append(sv("rect", { x: M.l, y: 0, width: plotWidth(), height: H }));
    var gl = sv("g", { "clip-path": "url(#tt-clip-line)" }); // line and shading stop exactly at the edges; points may overhang a little
    svg.append(clip, exact);
    [0, 0.5, 1].forEach(function (f) {
      svg.append(sv("line", { x1: M.l, x2: right, y1: Y(top * f), y2: Y(top * f), stroke: f ? "#e3ebec" : "#a9b9bb" }), text(M.l - 7, Y(top * f) + 4, pct(top * f), "end"));
    });
    // The axis you drag: ticks sit on fixed dates and spread out or close up as you stretch or squeeze
    svg.append(sv("rect", { x: M.l, y: H - AXIS, width: plotWidth(), height: AXIS - 2, rx: 8, fill: "#e3f1f3" }));
    var perDay = plotWidth() / (view.b - view.a), step = [1, 2, 4, 7, 14, 28, 56, 112, 224, 448].filter(function (s) { return s * perDay >= 62; })[0] || 896;
    for (d = Math.ceil(view.a / step) * step; d <= view.b; d += step) {
      var x = X(d);
      svg.append(sv("line", { x1: x, x2: x, y1: base, y2: H - AXIS + 5, stroke: "#7fa9ae" }));
      if (x > M.l + 20 && x < right - 20) svg.append(text(x, H - 13, dayLabel(d), "middle", "#28484d", 700));
    }
    svg.append(gl, g);
    // Line and shading: the 3-day blend
    var solid = pts.filter(function (p) { return p.ok; }), runs = [];
    solid.forEach(function (p) { var r = runs[runs.length - 1], q = r && r[r.length - 1]; if (!r || p.day - q.day > 1) runs.push(r = []); r.push(p); });
    runs.forEach(function (r) {
      if (r.length < 2) return;
      gl.append(sv("path", { d: "M" + r.map(function (p) { return X(p.day) + " " + Y(p.range[1]); }).join("L") + "L" + r.slice().reverse().map(function (p) { return X(p.day) + " " + Y(p.range[0]); }).join("L") + "Z", fill: "#2DABBA", "fill-opacity": 0.18 }));
    });
    var size = Math.max(1.8, Math.min(4, perDay * 0.25));
    pts.forEach(function (p) {                     // every day that has stories gets its own point
      if (!p.total) return;
      var x = X(p.day), look = { fill: "#86b9bf" };
      if (p.v > top) look.d = "M" + (x - size - 1) + " " + (M.t + 2 * size) + "h" + (2 * size + 2) + "l" + (-size - 1) + " " + (-2 * size) + "Z"; // off the top: an arrow, not a point
      else { look.cx = x; look.cy = Y(p.v); look.r = size; }
      g.append(sv(look.d ? "path" : "circle", look));
    });
    runs.forEach(function (r) {
      if (r.length > 1) gl.append(sv("path", { d: "M" + r.map(function (p) { return X(p.day) + " " + Y(p.line); }).join("L"), fill: "none", stroke: "#176b76", "stroke-width": 4, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    });
    var end = pts.filter(function (p) { return p.day === bounds.b; })[0];
    if (end && end.ok) svg.append(sv("circle", { cx: X(end.day), cy: Y(end.line), r: 5, fill: "#176b76" }), text(right + 9, Y(end.line) + 5, pct(end.line), "start", "#2b2b2b", 700, 13));
    if (selected !== null) g.append(sv("rect", { x: X(selected - 0.5), y: M.t, width: X(selected + 0.5) - X(selected - 0.5), height: base - M.t, fill: "#FFD700", "fill-opacity": 0.35 }));
    var guide = sv("line", { y1: M.t, y2: base, stroke: "#176b76", "stroke-dasharray": "3 3", visibility: "hidden" }), dot = sv("circle", { r: 5, fill: "#fff", stroke: "#176b76", "stroke-width": 2.5, visibility: "hidden" });
    svg.append(guide, dot);
    var was = box.querySelector("svg"); if (was) was.remove();
    box.insertBefore(svg, box.firstChild);
    cur = { pts: pts, Y: Y, guide: guide, dot: dot };
    plot.style.height = base + "px"; axis.style.height = AXIS + 6 + "px";
    tip.hidden = true;
    plot.setAttribute("aria-label", "Trend line for " + R.name + ". Arrow keys move along the line, Enter lists the stories.");
    plot.setAttribute("aria-valuemin", bounds.a); plot.setAttribute("aria-valuemax", bounds.b); plot.setAttribute("aria-valuenow", bounds.b);
    if (end) plot.setAttribute("aria-valuetext", say(end));
    axis.setAttribute("aria-valuemin", MIN_SPAN); axis.setAttribute("aria-valuemax", domain.b - domain.a + 1);
    axis.setAttribute("aria-valuenow", bounds.b - bounds.a + 1);
    axis.setAttribute("aria-valuetext", (bounds.b - bounds.a + 1) + " days, " + spanLabel(bounds.a, bounds.b));
  }
  function say(p) { return dayLabel(p.day) + ": " + num(p.hits) + " of " + num(p.total) + (p.total === 1 ? " story" : " stories") + (p.total ? " (" + pct(p.v) + ")" : ""); }
  function tell(day) {
    var p = cur && cur.pts.filter(function (q) { return q.day === day; })[0]; if (!p) return;
    hover = day;
    cur.guide.setAttribute("x1", X(day)); cur.guide.setAttribute("x2", X(day)); cur.guide.setAttribute("visibility", "visible");
    cur.dot.setAttribute("cx", X(day)); cur.dot.setAttribute("cy", cur.Y(p.v)); cur.dot.setAttribute("visibility", p.total && cur.Y(p.v) > M.t ? "visible" : "hidden");
    plot.setAttribute("aria-valuenow", day); plot.setAttribute("aria-valuetext", say(p));
    tip.textContent = "";
    tip.append(el("b", { text: dayLabel(day) }), document.createTextNode(p.total ? " \u00b7 " + pct(p.v) + " \u00b7 " + num(p.hits) + " of " + num(p.total) : " \u00b7 no stories"));
    tip.hidden = false; tip.style.top = "0";
    tip.style.left = Math.max(0, Math.min(boxWidth - tip.offsetWidth, X(day) > boxWidth / 2 ? X(day) - tip.offsetWidth - 12 : X(day) + 12)) + "px";
  }
  function untell() { tip.hidden = true; if (cur) { cur.guide.setAttribute("visibility", "hidden"); cur.dot.setAttribute("visibility", "hidden"); } }
  function pick(day) { selected = day; draw(last); stories(last); remember(); }

  /* Dragging. The two layers sit over the drawing and are never redrawn, so a finger never loses its grip. */
  var touches = {}, grip = null;
  function localX(ev) { return ev.clientX - box.getBoundingClientRect().left; }
  function hold(onAxis) {                          // (re)start from the fingers that are down now
    var xs = Object.keys(touches).map(function (id) { return touches[id]; }).sort(function (a, b) { return a - b; });
    grip = !xs.length ? null : { axis: onAxis, moved: grip ? grip.moved : false, x: xs[0], x2: xs.length > 1 ? xs[xs.length - 1] : null, a: view.a, b: view.b, day: dayAt(xs[0]), day2: xs.length > 1 ? dayAt(xs[xs.length - 1]) : null };
  }
  function follow() {
    var xs = Object.keys(touches).map(function (id) { return touches[id]; }).sort(function (a, b) { return a - b; }), w = plotWidth();
    if (grip.x2 !== null && xs.length > 1) {       // two fingers: each keeps hold of its own date
      var perPx = (grip.day2 - grip.day) / Math.max(20, xs[xs.length - 1] - xs[0]);
      if (perPx <= 0) return;
      var a = grip.day - (xs[0] - M.l) * perPx;
      setView(a, a + w * perPx);
    } else if (grip.axis) {                        // the date under the finger follows it; the far end stays put
      var rightHalf = grip.x > M.l + w / 2, from = Math.max(50, rightHalf ? grip.x - M.l : M.l + w - grip.x);
      var now = Math.max(20, from + (xs[0] - grip.x) * (rightHalf ? 1 : -1));
      var days = Math.max(MIN_SPAN - 1, Math.min(domain.b - domain.a, (grip.b - grip.a) * from / now));
      if (rightHalf) setView(grip.a, grip.a + days); else setView(grip.b - days, grip.b); // past the newest day, setView extends the start instead
    } else {                                       // slide through time
      var by = (grip.x - xs[0]) / w * (grip.b - grip.a), span = grip.b - grip.a, b = Math.max(domain.a + span, Math.min(domain.b, grip.b + by));
      setView(b - span, b);
    }
  }
  [plot, axis].forEach(function (layer) {
    layer.addEventListener("pointerdown", function (ev) {
      if (ev.button > 0 || !last) return;
      try { layer.setPointerCapture(ev.pointerId); } catch (e) {}
      touches[ev.pointerId] = localX(ev); hold(layer === axis);
      if (grip.x2 !== null) grip.moved = true;
    });
    layer.addEventListener("pointermove", function (ev) {
      if (!(ev.pointerId in touches)) { if (layer === plot && !grip && last) tell(Math.max(bounds.a, Math.min(bounds.b, Math.round(dayAt(localX(ev)))))); return; }
      touches[ev.pointerId] = localX(ev);
      if (!grip.moved && Math.abs(localX(ev) - grip.x) < 5) return;
      if (!grip.moved) { grip.moved = true; untell(); box.classList.add("tt-dragging"); }
      follow();
    });
    ["pointerup", "pointercancel"].forEach(function (t) {
      layer.addEventListener(t, function (ev) {
        if (!(ev.pointerId in touches)) return;
        delete touches[ev.pointerId];
        var was = grip;
        hold(was.axis);
        if (grip) return;                          // another finger is still down
        box.classList.remove("tt-dragging");
        if (was.moved) settle();
        else if (t === "pointerup" && layer === plot) { var day = Math.max(bounds.a, Math.min(bounds.b, Math.round(dayAt(localX(ev))))); pick(day); tell(day); }
      });
    });
    layer.addEventListener("wheel", function (ev) { // pinching on a trackpad arrives as ctrl + wheel; plain scrolling is left alone
      if (!ev.ctrlKey || !last) return;
      ev.preventDefault();
      var at = dayAt(localX(ev)), k = Math.exp(ev.deltaY * 0.01);
      setView(at - (at - view.a) * k, at + (view.b - at) * k);
      clearTimeout(settleTimer); settleTimer = setTimeout(settle, 250);
    }, { passive: false });
  });
  plot.addEventListener("pointerleave", untell); plot.addEventListener("blur", untell);
  plot.addEventListener("keydown", function (ev) {
    if (!last) return;
    var at = hover === null ? bounds.b : Math.max(bounds.a, Math.min(bounds.b, hover)), step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[ev.key];
    if (step) { ev.preventDefault(); tell(Math.max(bounds.a, Math.min(bounds.b, at + step))); }
    else if (ev.key === "Enter") pick(at);
  });
  axis.addEventListener("keydown", function (ev) {  // arrows: more or fewer days
    var step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -7, PageUp: 7 }[ev.key];
    if (!step || !last) return;
    ev.preventDefault(); setView(view.a - step, view.b); clearTimeout(settleTimer); settleTimer = setTimeout(settle, 250);
  });

  function readout(R) {
    var n = between(R, bounds.a, bounds.b);
    read.textContent = "";
    read.append(el("b", { text: "About " + num(n.hits) + " of " + num(n.total) + " stories" }), document.createTextNode((n.total ? " (" + pct(n.hits / n.total) + ") " : " ") + "are about \u201c" + R.name + "\u201d. " + (n.hits ? trend(R) : "")));
    about.hidden = false;
  }

  // The full story records (summary, image, DOI...) live in news.json and archive.json. Each story is drawn
  // by the News page's own code, so it looks the same. A story missing from those files is drawn from its row
  // in the day file (title, outlet, field, date).
  var full = null, fullP = null, shown = [], similar = [], SHOW = 8, showMore = SHOW;
  var CHECK = 400;                                 // the closest stories checked exactly for the list
  function loadFull() {
    if (!fullP) fullP = Promise.all(["news.json", "archive.json"].map(function (f) {
      return fetch(f, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : { items: [] }; }).catch(function () { return { items: [] }; });
    })).then(function (files) {
      full = {};
      files.forEach(function (f) { (f.items || []).forEach(function (i) { if (i.link && !full[i.link]) full[i.link] = i; }); });
      return full;
    });
    return fullP;
  }
  // Each day's "print" changes whenever that day's stories change, so it is added to the file address:
  // a browser that kept an older copy of the day then fetches the new one instead of reusing it.
  var PRINT = {};
  function loadDay(k) {                            // one day's rows and full numbers
    if (dayCache[k]) return Promise.resolve(dayCache[k]);
    var tag = PRINT[k] ? "?p=" + PRINT[k] : "";
    return Promise.all([getJSON(VEC + k + ".json" + tag), getBuf(VEC + k + ".bin" + tag)]).then(function (r) {
      var u = new Uint16Array(r[1]);
      if (u.length !== r[0].length * DIM) { console.warn("vectors for", k, "do not line up; skipped"); r[0] = []; u = new Uint16Array(0); }
      return (dayCache[k] = { key: k, rows: r[0], u: u });
    }).catch(function () { return { key: k, rows: [], u: new Uint16Array(0) }; });
  }
  function exact(d, p, q) {                        // the story's true closeness to the topic
    var s = 0, o = p * DIM;
    for (var j = 0; j < DIM; j++) s += HALF[d.u[o + j]] * q[j];
    return s;
  }
  function storyOf(e) {
    return (full && full[e.row.l]) || { link: e.row.l, title: e.row.t, source: e.row.s, field: e.row.f, time: e.row.d };
  }
  function fill(ul, entries) {
    ul.textContent = "";
    entries.forEach(function (e) {
      var i = storyOf(e), li = window.BBNews ? window.BBNews.render(i, "tracker") : el("li", {}, [el("a", { href: i.link, text: i.title })]);
      if (DEBUG) li.append(el("small", { text: " closeness " + e.score.toFixed(3) }));
      ul.append(li);
    });
  }
  function drawList() {
    fill(list, shown.slice(0, showMore));
    more.hidden = shown.length <= showMore;
    more.textContent = "Show more (" + Math.max(0, shown.length - showMore) + " left)";
    fill(simList, similar); simHead.hidden = !similar.length;
  }
  more.addEventListener("click", function () { showMore += 20; drawList(); });
  if (window.BBNews) window.BBNews.hooks.push(drawList);   // redraw when the News page redraws (comments, view counts)
  var listToken = 0;
  function stories(R) {                            // the counted stories in the dates shown, newest first
    var a = selected === null ? bounds.a : selected, b = selected === null ? bounds.b : selected, S = sigs, cand = [];
    // Up to EXACT_DAYS, every story in the dates shown is scored exactly, the same way the phrase cloud
    // counts, so the two always agree. Longer spans fall back to the quick estimate to pick candidates.
    var every = b - a + 1 <= EXACT_DAYS;
    for (var i = 0; i < S.N; i++) if (S.day[i] >= a && S.day[i] <= b && (every || R.est[i] >= RELATED_MIN - 0.1)) cand.push(i);
    if (!every) cand.sort(function (x, y) { return R.est[y] - R.est[x]; });
    var capped = !every && cand.length > CHECK; cand = cand.slice(0, every ? cand.length : CHECK);
    var token = ++listToken, keys = {};
    cand.forEach(function (i) { keys[S.key[i]] = true; });
    listHead.textContent = "Finding the closest stories\u2026";
    return Promise.all([mapLimit(Object.keys(keys), 8, loadDay), loadFull()]).then(function () {
      if (token !== listToken) return;              // other dates or another topic were picked meanwhile
      var hits = [], near = [], perDay = {};
      cand.forEach(function (i) {
        var d = dayCache[S.key[i]], p = S.pos[i];
        if (!d || p >= d.rows.length) return;
        var e = { row: d.rows[p], score: exact(d, p, R.q) };
        if (e.score >= COUNT_MIN) { hits.push(e); perDay[S.day[i]] = (perDay[S.day[i]] || 0) + 1; }
        else if (e.score >= RELATED_MIN) near.push(e);
      });
      hits.sort(function (x, y) { return y.row.d - x.row.d; });
      near.sort(function (x, y) { return y.score - x.score; });
      shown = hits; similar = near.slice(0, 5); showMore = SHOW;
      if (!R.tuned && !capped && selected === null) {
        R.tuned = true; tune(R, a, b, hits.length);
        if (every) { R.exactDays = { a: a, b: b, n: perDay }; applyExact(R); }
        draw(R); readout(R);
      }
      var label = num(hits.length) + (capped ? "+" : "") + (hits.length === 1 ? " story" : " stories") + " \u00b7 " + spanLabel(a, b);
      listHead.textContent = label + " ";
      jump.hidden = selected === null || !hits.length;
      jump.textContent = label + " \u2193";
      if (selected !== null) { var c = el("button", { type: "button", class: "tt-btn", text: "Show all", style: "padding:2px 10px;font-size:.85rem" }); c.addEventListener("click", function () { selected = null; draw(R); stories(R); remember(); }); listHead.append(c); }
      drawList();
    });
  }
  jump.addEventListener("click", function () { listHead.scrollIntoView({ block: "start" }); });

  /* ---------- trending cluster ---------- */
  var CLOUD_MAX = 70;                              // phrases shown at most (fewer on a narrow screen)
  var CLOUD_SINGLES = 12;                          // at most this many are single words; the rest are longer phrases
  var CLOUD_MIN_STORIES = 3, CLOUD_MIN_OUTLETS = 3; // a phrase needs this many stories, from this many outlets
  // Words that never belong in a trending phrase. Add to either list to hide more.
  var SKIP = {};
  ("a about above according across after again against ago all almost along already also although always am among an and another any are around as at away back be became because become been before behind being below best better between beyond big both but by came can cannot come could day days did do does doing done down during each early easy either else enough even ever every everything explain far few find first five for four from full get gets getting give given go goes going good got great had half hard has have having he help her here hers high higher him his how however i if in including inside instead into is it its itself just keep kind know known large largest last late later latest least less let like likely little live long look lot low lower made make makes making many may me might million billion thousand more most move much must my near nearly need needs never new next no nor not nothing now of off often old older on once one only onto open or other others our out outside over own part per perhaps put quite rather real really right said same say says see seen set several she should show since six small smaller so some something soon still such sure take takes taking ten than that the their them then there these they thing things this those though three through time times to today together too toward towards turn turns two under until up upon us use used using u very via want was way ways we week weeks well went were what when where whether which while who whole whose why will with within without won't would year years yet you young your s t don't doesn't can't isn't it's that's here's what's there's let's we're they're you're " +
   "january february march april june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday " +
   "ability able academic access achieve accurate activity adult advance advanced affect aim allow american amount analysis announce annual answer appear application approach area article associate associated assistant attention author available average award base based basic begin behavior bring broad build building call called capture captured case cause center central century challenge chance change check city clear close clue code combine common community company complex concern condition connect contain continue contribute control correction cost count country create critical current cut daily data date deal death decade deep degree design detail detect develop developed developing development device different difficult direct director discover discovered discovery doctor double drive due easily effect effective effort eight emerge enable end engineer entire environment event everyday evidence evolve exact example expect experience experiment expert explore extreme eye face fact factor fall family famous fast faster feature feel field fight final finally finding follow form former found free frequent function fund future gain general generate global goal group grow growing growth guide happen head here hidden hidden history hit hold home hour hope huge human identify identified image impact important improve include increase increasing individual industry influence information institute institution international involve issue journal keep key lab laboratory launch launches lead leader leading learn led left level life light limit line link linked list living load local location look lose loss main major manage mark market massive material matter mean measure mechanism meet member method mile minute model modern moment month mystery name nation national natural nature news night novel number object observe offer official online opportunity option order organization original overall page paper participant particular pass past patient pattern people percent perform period person phase physical picture place plan play point policy popular population position positive possible post potential potentially power powerful practice predict present press pressure previous previously problem process produce product professor program progress project promise promising protect prove provide public publish published purpose push question quick quickly range rare rate reach read ready reason receive recent recently record reduce region related relationship release released rely remain remains remarkable remove replace report reported require research researcher resource response rest result return reveal revealed review rise risk role room round run safe safety scale school science scientific scientist search second section seek seem send sense separate serious serve service seven severe shape share shift short side sign significant similar simple simply single site situation size skill slow society solution solve source special specific speed spot spread stage standard star start state stay step stop story strategy strong structure student study subject success successful sudden suggest support surface surprise surprising survey survive system target task team tech technique technology tell term test tested text theory think thought threat tiny tool top total track traditional train transform treat trial trigger true try type uncover uncovered understand understanding unexpected unique unit united university unknown unusual unveil update user usually value various version video view visit warn watch wide widely word work worker world worldwide worse worth write wrong yes yield zero " +
   "email newsletter subscribe podcast episode edition interview credit photo doi et al appeared caption nasa").split(" ").forEach(function (w) { SKIP[stem(w)] = SKIP[w] = true; });
  // Fine inside a longer phrase ("dark matter", "clinical trial", "data center"), never alone.
  var ONLY_INSIDE = {};
  ("base center change condition control cell climate data device effect energy health human image light living loss material matter model nature power pressure public risk room star surface system technology trial life disease food water medicine medical treatment drug clinical mental solar earth space chemical animal body social therapy care age mission machine learning school behavior response industry environment policy international state night member phase function activity growth population structure artificial intelligence genetic molecular ancient astronomer species planet telescope galaxy cellular tissue gene infection surgery station computing native electric electrical disorder blood universe benefit giant camera heat property children damage distinct dependent formation education observation molecule physics spacecraft weight wave hole insight reaction hospital sea war electronic").split(" ").forEach(function (w) { ONLY_INSIDE[stem(w)] = true; });
  // Always topics, whatever the automatic check below says. Add single words here to keep them in.
  var ALWAYS = {};
  "ai brain cancer heart protein quantum robot moon dna battery vaccine bacteria virus ocean fuel memory neuron asteroid satellite mars fossil dinosaur crispr".split(" ").forEach(function (w) { ALWAYS[stem(w)] = true; });
  // Word pairs whose parts are fine but which say nothing about a topic
  var SKIP_PHRASES = {};
  ["research team", "research institute", "public health", "higher risk", "human body", "case study", "health risk", "health care", "health condition", "clinical trial", "space agency", "living thing", "technology company", "food and drug", "nancy grace", "grace roman", "james webb space", "webb space", "disease progression", "ai system", "human brain", "giant planet"].forEach(function (p) { SKIP_PHRASES[p.split(" ").map(stem).join(" ")] = true; });
  var SAME = { "artificial intelligence": "ai", "roman telescope": "roman space telescope", "ultra-processed food": "ultraprocessed food" };  // counted together, shown as the more common spelling

  function stem(w) {                               // "black holes" and "black hole" count as one phrase
    w = w.toLowerCase().replace(/'s?$/, "");
    if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + "y";
    return w.length > 3 && /s$/.test(w) && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;
  }
  // A text's words, cut at punctuation. "AI-powered" also gives "AI" and "powered" on their own.
  function wordsOf(story) {
    var segs = [];
    [story.summary || "", story.title || ""].forEach(function (text, inTitle) {
      text.replace(/[\u2018\u2019]/g, "'").replace(/\u00a0/g, " ").split(/[^A-Za-z0-9\u00c0-\u024f\u0370-\u03ff'\- ]+/).forEach(function (seg) {
        var words = seg.split(/\s+/).map(function (w) { return w.replace(/^['\-]+|['\-]+$/g, ""); }).filter(Boolean);
        if (!words.length) return;
        words.title = !!inTitle; segs.push(words);
        words.forEach(function (w) { if (w.indexOf("-") > 0) w.split("-").forEach(function (x) { if (x) { var one = [x]; one.title = !!inTitle; segs.push(one); } }); });
      });
    });
    return segs;
  }
  // Every usable phrase (1 to 3 words) in one story: { key: [as written, number of words] }
  function phrasesIn(segs) {
    var out = {};
    segs.forEach(function (words) {
        var st = words.map(stem);
        for (var a = 0; a < words.length; a++) {
          for (var n = 1; n <= 3 && a + n <= words.length; n++) {
            var k = st[a + n - 1];
            if (k.length < 2 || /^[\d\-.]+$/.test(k) || (SKIP[k] && !ONLY_INSIDE[k])) break; // nothing longer works either
            if (n === 1 && ONLY_INSIDE[k]) continue;
            var key = st.slice(a, a + n).join(" ");
            if (SKIP_PHRASES[key]) continue;
            key = SAME[key] || key;
            // Titles often Capitalize Every Word, so the summary's spelling wins
            if (!out[key]) out[key] = { text: words.slice(a, a + n).join(" ").replace(/'s$/, ""), n: n, title: words.title };
          }
        }
    });
    return out;
  }
  function addTo(o, k, v) { o[k] = (o[k] || 0) + (v || 1); }

  var corpus = null, rules = { hide: [], rename: {} };
  function buildCorpus() {                         // read every story once; each range then only re-counts
    var fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit" });
    var today = dayNum(fmt.format(new Date())), fields = {}, byWord = {}, total = 0;
    var stories = Object.keys(full).map(function (l) {
      var i = full[l], segs = wordsOf(i), s = { day: dayNum(fmt.format(new Date(i.time * 1000))), source: i.source, time: i.time, link: l, p: phrasesIn(segs), hay: " " + segs.map(function (w) { return w.map(stem).join(" "); }).join(" | ") + " " };
      if (i.field && i.field !== "Other") {
        total++; addTo(fields, i.field);
        Object.keys(s.p).forEach(function (k) { if (s.p[k].n === 1) addTo(byWord[k] = byWord[k] || {}, i.field); });
      }
      return s;
    }).filter(function (s) { return s.day < today; }); // finished days only, like the chart
    // A single word counts as a topic only if it leans clearly toward one field of science.
    // "Quantum" does; "surprising" turns up evenly everywhere.
    function topical(k) {
      var f = byWord[k], n = 0, lean = 0;
      if (ALWAYS[k]) return true;
      if (!f) return false;
      Object.keys(f).forEach(function (x) { n += f[x]; });
      Object.keys(f).forEach(function (x) { lean += f[x] / n * Math.log((f[x] / n) / (fields[x] / total)); });
      return n >= 5 && lean > 0.45;
    }
    return { stories: stories, topical: topical, last: stories.reduce(function (m, s) { return Math.max(m, s.day); }, 0) };
  }

  function trending(first, until) {
    var seen = {}, used = 0;
    corpus.stories.forEach(function (s, id) {
      if (s.day < first || s.day > until) return;
      used++;
      Object.keys(s.p).forEach(function (k) {
        var e = seen[k] || (seen[k] = { key: k, n: s.p[k].n, ids: {}, count: 0, outlets: {}, texts: {} });
        e.ids[id] = true; e.count++; e.outlets[s.source] = true;
        addTo(e.texts, s.p[k].text, s.p[k].title ? 0.1 : 1);
      });
    });
    var list = Object.keys(seen).map(function (k) { return seen[k]; }).filter(function (e) {
      return e.count >= CLOUD_MIN_STORIES && Object.keys(e.outlets).length >= CLOUD_MIN_OUTLETS && (e.key.indexOf(" ") > 0 || corpus.topical(e.key));
    });
    list.forEach(function (e) {
      e.text = Object.keys(e.texts).sort(function (a, b) { return e.texts[b] - e.texts[a] || (a < b ? -1 : 1); })[0];
      e.text = rules.rename[e.text.toLowerCase()] || e.text;
      // Longer phrases say more, so they get a head start in being chosen. Size still comes from the plain count.
      e.rank = e.count * (e.key.indexOf(" ") > 0 ? 3 : 1);
    });
    list = list.filter(function (e) { var t = e.text.toLowerCase(); return !rules.hide.some(function (h) { return t.indexOf(h) !== -1; }); });
    list.sort(function (a, b) { return b.rank - a.rank || b.count - a.count || (a.key < b.key ? -1 : 1); });
    // Near-duplicates ("Nancy Grace Roman", "Roman Space Telescope", "telescope") keep one entry
    function clash(a, b) {
      var wa = a.key.split(" "), wb = b.key.split(" ");
      if (a.text.toLowerCase() === b.text.toLowerCase()) return true;
      if (!wa.some(function (w) { return wb.indexOf(w) !== -1; })) return false;
      var both = 0, small = a.count < b.count ? a : b, big = small === a ? b : a;
      Object.keys(small.ids).forEach(function (i) { if (big.ids[i]) both++; });
      var nested = (" " + a.key + " ").indexOf(" " + b.key + " ") !== -1 || (" " + b.key + " ").indexOf(" " + a.key + " ") !== -1;
      return nested ? small.count >= 0.35 * big.count : both >= 0.5 * small.count;
    }
    var kept = [], singles = 0;
    list.forEach(function (e) {
      if (kept.length >= CLOUD_MAX) return;
      for (var i = 0; i < kept.length; i++) if (clash(e, kept[i])) {
        // "Roman Space Telescope" says more than "Space Telescope", so the longer one takes the place
        if (e.n > kept[i].n && (" " + e.key + " ").indexOf(" " + kept[i].key + " ") !== -1 &&
            !kept.some(function (k, j) { return j !== i && clash(e, k); })) kept[i] = e;
        return;
      }
      if (e.n === 1 && e.key !== "ai" && ++singles > CLOUD_SINGLES) return;
      kept.push(e);
    });
    kept.sort(function (a, b) { return b.count - a.count || (a.key < b.key ? -1 : 1); });
    return { list: kept, stories: used, first: first, last: until };
  }

  var cloudNow = null, cloudWidth = 0, measure = document.createElement("canvas").getContext("2d");
  function markWord(text) {
    Array.prototype.forEach.call(cloud.querySelectorAll(".tt-word"), function (g) {
      g.setAttribute("aria-pressed", String(g.getAttribute("data-phrase").toLowerCase() === text.toLowerCase()));
    });
  }
  function drawCloud() {
    if (!cloudNow) return;
    var width = Math.floor(cloud.clientWidth), family = getComputedStyle(cloud).fontFamily;
    if (!width) return;
    cloudWidth = width;
    var narrow = width < 560, big = narrow ? 36 : 52, least = 11, squash = narrow ? 1.15 : 0.45;
    var words = cloudNow.list.slice(0, narrow ? 45 : CLOUD_MAX), most = words[0].count, placed = [];
    words.forEach(function (e, rank) {
      var size = Math.max(least, big * Math.sqrt(e.count / most)); // area follows the count
      measure.font = "700 " + size + "px " + family;
      var w = measure.measureText(e.text).width;
      if (w > width - 16) { size *= (width - 16) / w; w = width - 16; }
      var bw = w + 12, bh = Math.max(size * 1.18, narrow ? 22 : 0) + 3;
      // Walk outward on a spiral from the middle until the phrase fits
      for (var t = 0; t < 6000; t++) {
        var angle = t * 0.21 + rank * 2.4, rad = t * 0.16, x = rad * Math.cos(angle), y = rad * Math.sin(angle) * squash;
        if (Math.abs(x) + bw / 2 > width / 2) continue;
        var free = placed.every(function (p) { return Math.abs(p.x - x) >= (p.w + bw) / 2 || Math.abs(p.y - y) >= (p.h + bh) / 2; });
        if (free) { placed.push({ x: x, y: y, w: bw, h: bh, size: size, e: e }); break; }
      }
    });
    var top = Math.min.apply(null, placed.map(function (p) { return p.y - p.h / 2; })) - 4;
    var bottom = Math.max.apply(null, placed.map(function (p) { return p.y + p.h / 2; })) + 4, H = Math.ceil(bottom - top);
    var svg = sv("svg", { width: width, height: H, viewBox: -width / 2 + " " + top + " " + width + " " + H });
    placed.forEach(function (p) {
      var label = p.e.text + ", " + (cloudNow.meaning ? "about " : "") + p.e.count + " stories", share = p.e.count / most;
      var g = sv("g", { class: "tt-word", role: "button", tabindex: "0", "aria-label": label, "aria-pressed": "false", "data-phrase": p.e.text });
      var title = sv("title"); title.textContent = label;
      var text = sv("text", { x: p.x, y: p.y, "text-anchor": "middle", "dominant-baseline": "central", "font-size": p.size, "font-family": family, fill: share > 0.5 ? "#0f4f58" : share > 0.2 ? "#176b76" : "#2a7f8b" });
      text.textContent = p.e.text;
      g.append(title, sv("rect", { x: p.x - p.w / 2 + 1, y: p.y - p.h / 2 + 1, width: p.w - 2, height: p.h - 2, rx: 6 }), text);
      function pick() {
        if (busy) return;
        input.value = p.e.text; run();
        status.scrollIntoView({ block: "nearest" });
      }
      g.addEventListener("click", pick);
      g.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); pick(); } });
      svg.append(g);
    });
    cloud.textContent = ""; cloud.append(svg);
    if (qName) markWord(qName);
  }
  function updateCloud() {
    if (!corpus) return;
    cloudNow = trending(bounds.a, bounds.b);
    var ok = cloudNow.list.length >= 5;
    cloud.hidden = !ok; cloud.style.display = ok ? "" : "none";
    if (!ok) { cloudNow = null; cloudCap.textContent = "Some topics to try:"; setChips(EXAMPLES); return; }
    chips.textContent = "";
    cloudCap.textContent = "";
    drawCloud();
    resizeCloud();
  }
  /* The phrases are found by counting words, but each is then sized by how many stories are ABOUT it,
   * the same count the tracker gives when the phrase is tapped. Phrases no story is about are dropped. */
  var phraseVec = {}, cloudToken = 0, EXACT_DAYS = 62;
  function resizeCloud() {
    var now = cloudNow, a = bounds.a, b = bounds.b, token = ++cloudToken, embedFn;
    if (!now) return;
    loadSigs().then(getEmbedder).then(function (embed) {
      if (embed.mismatch) throw new Error("model mismatch");
      embedFn = embed;
      return now.list.reduce(function (p, e) {
        return p.then(function () { if (!phraseVec[e.text] && token === cloudToken) return embedFn(e.text).then(function (v) { phraseVec[e.text] = unit(v); }); });
      }, Promise.resolve());
    }).then(function () {
      if (token !== cloudToken) return;
      var S = sigs, keys = {}, idx = [];
      for (var i = 0; i < S.N; i++) if (S.day[i] >= a && S.day[i] <= b) { idx.push(i); keys[S.key[i]] = true; }
      if (b - a + 1 > EXACT_DAYS) {                  // long spans: the signature estimate
        return now.list.map(function (e) {
          var c = closeness(S, phraseVec[e.text]), n = 0;
          idx.forEach(function (i) { if (c[i] >= COUNT_MIN) n++; });
          return n;
        });
      }
      return mapLimit(Object.keys(keys), 8, loadDay).then(function () {   // short spans: exact
        var rows = [];
        idx.forEach(function (i) { var d = dayCache[S.key[i]]; if (d && S.pos[i] < d.rows.length) rows.push([d, S.pos[i]]); });
        return now.list.map(function (e) {
          var q = phraseVec[e.text], n = 0;
          rows.forEach(function (x) { if (exact(x[0], x[1], q) >= COUNT_MIN) n++; });
          return n;
        });
      });
    }).then(function (counts) {
      if (!counts || token !== cloudToken || cloudNow !== now) return;
      now.list.forEach(function (e, k) { e.count = counts[k]; });
      now.list = now.list.filter(function (e) { return e.count > 0; })
        .sort(function (x, y) { return y.count - x.count || (x.key < y.key ? -1 : 1); });
      now.meaning = true;
      if (now.list.length < 5) return;
      cloudCap.textContent = "Size shows how many stories are about each phrase.";
      drawCloud();
    }).catch(function (e) { console.warn("cloud sizes by meaning unavailable:", e); });
  }
  function loadRules() {                           // trending_blocklist.txt: "phrase" hides, "old => new" renames
    return fetch("trending_blocklist.txt", { cache: "no-cache" }).then(function (r) { return r.ok ? r.text() : ""; }).then(function (t) {
      t.split(/\r?\n/).forEach(function (line) {
        line = line.trim();
        if (!line || line[0] === "#") return;
        var cut = line.indexOf("=>");
        if (cut === -1) rules.hide.push(line.toLowerCase());
        else rules.rename[line.slice(0, cut).trim().toLowerCase()] = line.slice(cut + 2).trim();
      });
    }).catch(function () {});
  }
  var corpusP = null;
  function loadCorpus() {
    if (!corpusP) corpusP = Promise.all([loadFull(), loadRules()]).then(function () { corpus = buildCorpus(); });
    return corpusP;
  }
  function startCloud() {
    function begin() {
      loadCorpus().then(function () {
        setDomain(); updateCloud(); restore();
        if (!qName && !busy && cloudNow) { input.value = cloudNow.list[0].text; run(); } // start with the biggest phrase, so the chart is there to drag
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawCloud);
      }).catch(function (e) { console.error(e); cloud.style.display = "none"; cloudCap.textContent = "Some topics to try:"; setChips(EXAMPLES); });
    }
    // The story archive is large, so wait until the reader is getting near this section
    if (window.IntersectionObserver) {
      var io = new IntersectionObserver(function (es) { if (es.some(function (x) { return x.isIntersecting; })) { io.disconnect(); begin(); } }, { rootMargin: "800px" });
      io.observe(host);
    } else begin();
    var timer;
    window.addEventListener("resize", function () {
      clearTimeout(timer);
      timer = setTimeout(function () { if (Math.floor(cloud.clientWidth) !== cloudWidth) drawCloud(); if (last && Math.floor(box.clientWidth) !== boxWidth) draw(last); }, 150);
    });
  }

  /* ---------- running a query ---------- */
  var qv = null, qName = "", busy = false;
  // News and Archive share one workspace: the topic and chosen dates are kept for this browser tab.
  function remember() {
    if (!qName) return;
    try { sessionStorage.setItem("bb_tt_topic", JSON.stringify({ name: qName, v: qv && Array.from(qv), at: selected })); } catch (e) {}
  }
  function restore() {
    var k = null;
    try { k = JSON.parse(sessionStorage.getItem("bb_tt_topic")); } catch (e) {}
    if (!k || !k.name || qName) return;
    input.value = k.name;
    run(k);
  }
  function run(kept) {
    var text = input.value.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!text) { status.className = "tt-status warn"; status.textContent = "Type a topic first, like CRISPR."; return; }
    if (busy) return; markWord(text); busy = true; status.className = "tt-status"; status.textContent = "Loading stories\u2026";
    var fail = "Couldn't load the stories. Check your connection and try again.";
    Promise.all([loadCorpus(), loadSigs()]).then(function () {
      if (!sigs.N || !corpus.stories.length) throw new Error("no stories");
      if (!domain.b) setDomain();
      if (kept && kept.v && kept.v.length === DIM && kept.name === text) return Float32Array.from(kept.v);
      fail = "The search model couldn't load. Check your connection and try again.";
      return getEmbedder().then(function (embed) {
        if (embed.mismatch) { fail = "The search model doesn't match our stories right now. Please try again later."; throw new Error("model mismatch"); }
        status.textContent = "Counting stories\u2026";
        return embed(text);
      });
    }).then(function (v) {
      qv = unit(v); qName = text;
      var R = last = tally(text, qv);
      selected = kept && kept.at >= bounds.a && kept.at <= bounds.b && kept.at !== null ? kept.at : null; hover = null;
      draw(R); readout(R); remember();
      status.textContent = "";
      return stories(R);
    }).catch(function (e) {
      console.error(e); status.className = "tt-status warn"; status.textContent = fail;
    }).then(function () { busy = false; });
  }
  form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
  startCloud();
  window.BBAnalytics = { last: function () { return last; }, tally: tally, between: between, bounds: function () { return { a: bounds.a, b: bounds.b }; }, loadSigs: loadSigs, closeness: closeness, unit: unit };
})();
