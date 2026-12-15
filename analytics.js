/* ================= Topic tracker (bottom of News.html and Archive.html) =================
 * Type any topic; the page shows how much of the news in our feeds is about it, day by day.
 *
 * How it works (nothing is sent to a server):
 *  1. vectors/ holds, for every finished day, each story's 384 "meaning numbers" (made by embed_stories.py).
 *  2. A small copy of the SAME model (MiniLM, ~23 MB, downloaded once on first use) turns the typed
 *     phrase into 384 numbers in the same space.
 *  3. Every story gets a smooth weight from 0 to 1 by how close it sits to the phrase, measured against
 *     the phrase's own best matches. There is no yes/no cutoff, so a narrow topic fades faster than a broad one.
 *  4. Each day's share = weighted matches / stories that day, smoothed over nearby days. The smoothing
 *     widens by itself where a topic is rare, and the shaded band comes from the effective sample size.
 *
 * The trending cluster counts phrases in the stories' titles and summaries for the chosen time range.
 * A phrase's size comes from how many stories mention it. Both pages run this same file, so they always match.
 * trending_blocklist.txt hides or renames phrases.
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
  var TAU = 0.15;                                  // how quickly a story's weight fades as it sits farther from the query's best matches
  var BANDWIDTHS = [0.7, 1.5, 2.5, 4, 6, 9, 14, 21]; // smoothing widths tried, in days, narrowest first
  var TARGET_MATCHES = 6;                          // evidence wanted under each point of the curve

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
  function pct(v) { return v < 0.1 ? (v * 100).toFixed(1) + "%" : Math.round(v * 100) + "%"; }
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
    ".tt-cap{margin:0 0 12px;font-size:.9rem;color:#4a5b5e}.tt-status{scroll-margin-top:80px}" +
    ".tt-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}.tt-chips .tt-btn{padding:4px 12px;font-size:.9rem}" +
    ".tt-ctl{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin:0 0 10px;font-size:.9rem;color:#4a5b5e}" +
    ".tt-ctl input[type=range]{vertical-align:middle;width:140px}" +
    ".tt-status{min-height:1.4em;margin:0 0 8px;font-size:.95rem}.tt-status.warn{color:#8a4b00}" +
    ".tt-box{position:relative}.tt-box svg{display:block;width:100%;height:auto;touch-action:pan-y}" +
    ".tt-tip{position:absolute;pointer-events:none;background:#fff;border:1px solid #bcd9dd;border-radius:8px;padding:6px 10px;font-size:.85rem;line-height:1.4;box-shadow:0 2px 8px rgba(0,0,0,.12);white-space:nowrap;z-index:5}" +
    ".tt-tip[hidden]{display:none}" +
    ".tt-read{display:flex;flex-wrap:wrap;gap:10px;margin:10px 0 0}" +
    ".tt-stat{background:#eef6f7;border-radius:10px;padding:8px 14px;font-size:.9rem;color:#33474a}.tt-stat b{display:block;font-size:1.15rem;color:#176b76}" +
    ".tt-note{font-size:.85rem;color:#5b6b6e;margin:10px 0 0}";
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
  var range = el("select", { id: "tt-range", "aria-label": "Time range" }, [
    el("option", { value: "30", text: "Last 30 days" }), el("option", { value: "90", text: "Last 90 days", selected: "selected" }),
    el("option", { value: "365", text: "Last year" })]);
  // News and Archive share the chosen range while the browser tab is open
  try { var kept = sessionStorage.getItem("bb_tt_range"); if (/^(30|90|365)$/.test(kept || "")) range.value = kept; } catch (e) {}
  var strict = el("input", { type: "range", id: "tt-strict", min: "-2", max: "2", step: "0.1", value: "0", "aria-label": "How closely a story must match" });
  var ctl = el("div", { class: "tt-ctl" }, [
    el("label", {}, ["Range ", range]),
    el("label", {}, ["Broader ", strict, " Stricter"])]);
  var status = el("p", { class: "tt-status", role: "status", "aria-live": "polite" });
  var box = el("div", { class: "tt-box" });
  var tip = el("div", { class: "tt-tip", hidden: "hidden" }); box.append(tip);
  var read = el("div", { class: "tt-read" });
  var note = el("p", { class: "tt-note" });
  var listHead = el("h3", { text: "", style: "margin:18px 0 0;font-size:1.05rem" });
  var list = el("ul", { class: "news-list" });
  host.className = "tt";
  host.append(el("h2", { id: "analytics-h", text: "Track a topic" }),
    el("p", { class: "tt-intro", text: "Type any topic and see how much of the news in our feeds is about it, day by day. It matches on meaning, not exact words." }),
    form, ctl, cloudCap, cloud, chips, status, box, read, note, listHead, list);

  /* ---------- data ---------- */
  var meta = null, dayCache = {}, store = null, storeKey = "";
  function loadStore(rangeDays) {
    var p = meta ? Promise.resolve(meta) : getJSON(VEC + "index.json", true).then(function (m) { meta = m; return m; });
    return p.then(function (m) {
      var keys = Object.keys(m.days).filter(function (k) { return m.days[k].n > 0; }).sort();
      if (!keys.length) throw new Error("no days");
      var lastDay = dayNum(keys[keys.length - 1]), first = lastDay - rangeDays + 1;
      keys = keys.filter(function (k) { return dayNum(k) >= first; });
      return mapLimit(keys, 8, function (k) {
        if (dayCache[k]) return Promise.resolve(dayCache[k]);
        return Promise.all([getJSON(VEC + k + ".json"), getBuf(VEC + k + ".bin")]).then(function (r) {
          var u = new Uint16Array(r[1]);
          if (u.length !== r[0].length * DIM) { console.warn("vectors for", k, "do not line up; skipped"); return (dayCache[k] = { key: k, rows: [], u: new Uint16Array(0) }); }
          return (dayCache[k] = { key: k, rows: r[0], u: u });
        });
      }).then(function (parts) {
        var N = parts.reduce(function (a, d) { return a + d.rows.length; }, 0);
        var V = new Float32Array(N * DIM), rows = new Array(N), dn = new Int32Array(N), at = 0;
        parts.forEach(function (d) {
          var n = dayNum(d.key);
          for (var i = 0; i < d.rows.length; i++, at++) {
            rows[at] = d.rows[i]; dn[at] = n;
            for (var j = 0, o = at * DIM, q = i * DIM; j < DIM; j++) V[o + j] = HALF[d.u[q + j]];
          }
        });
        return { N: N, V: V, rows: rows, day: dn, d0: dn[0], d1: dn[N - 1] };
      });
    });
  }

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

  /* ---------- the maths ---------- */
  function unit(v) { var n = 0; for (var i = 0; i < v.length; i++) n += v[i] * v[i]; n = Math.sqrt(n) || 1; var o = new Float32Array(v.length); for (i = 0; i < v.length; i++) o[i] = v[i] / n; return o; }
  function scores(S, q) {
    var out = new Float32Array(S.N), V = S.V;
    for (var i = 0; i < S.N; i++) { var d = 0, o = i * DIM; for (var j = 0; j < DIM; j++) d += V[o + j] * q[j]; out[i] = d; }
    return out;
  }
  // A phrase alone is vague, so blend it with the 10 stories closest to it: the query then points at
  // what these feeds actually mean by the phrase.
  function sharpen(S, q) {
    var s = scores(S, q), idx = Array.prototype.slice.call(new Int32Array(S.N).map(function (_, i) { return i; }));
    idx.sort(function (a, b) { return s[b] - s[a]; });
    var k = Math.min(10, S.N), m = new Float32Array(DIM);
    for (var t = 0; t < k; t++) for (var j = 0; j < DIM; j++) m[j] += S.V[idx[t] * DIM + j] / k;
    var mix = new Float32Array(DIM); for (j = 0; j < DIM; j++) mix[j] = q[j] + m[j];
    return unit(mix);
  }
  // Scale comes from the query itself: "typical" is the score of an average story, "best" is the
  // score of its closest few stories. A narrow topic has few close stories, so it fades faster.
  function spreadStats(s) {
    var n = s.length, idx = new Array(n), i;
    for (i = 0; i < n; i++) idx[i] = i;
    idx.sort(function (a, b) { return s[b] - s[a]; });
    var med = s[idx[n >> 1]], k = Math.min(5, n), top = 0;
    for (i = 0; i < k; i++) top += s[idx[i]] / k;
    return { med: med, top: top, span: Math.max(top - med, 1e-4), best: idx.slice(0, Math.min(25, n)) };
  }
  // Smooth weight: 1 for a story as close as the best matches, fading continuously to 0 for an
  // average story. No yes/no line anywhere; `strictness` only changes how fast the fade is.
  function weights(s, st, strictness) {
    var tau = TAU * Math.pow(2, -strictness / 2), w = new Float32Array(s.length), floor = Math.exp(-1 / tau), i;
    for (i = 0; i < s.length; i++) {
      var d = (st.top - s[i]) / st.span, v = (Math.exp(-Math.max(d, 0) / tau) - floor) / (1 - floor);
      w[i] = v > 0 ? v : 0;
    }
    // typical close story counts as 1 (so "share" means share of stories like the best matches)
    var ref = Array.prototype.map.call(st.best, function (j) { return w[j]; }).sort(function (a, b) { return a - b; })[st.best.length >> 1] || 1;
    for (i = 0; i < s.length; i++) w[i] = Math.min(1, w[i] / ref);
    return w;
  }
  function perDay(S, w) {
    var L = S.d1 - S.d0 + 1, num = new Float64Array(L), den = new Float64Array(L);
    for (var i = 0; i < S.N; i++) { var d = S.day[i] - S.d0; num[d] += w[i]; den[d] += 1; }
    return { L: L, num: num, den: den };
  }
  function smooth(D, bws) {                       // gaussian smoothing; bws[t] = width for day t (chosen from the data if null)
    var L = D.L, p = new Float64Array(L), neff = new Float64Array(L), meff = new Float64Array(L), used = new Float64Array(L);
    for (var t = 0; t < L; t++) {
      var list = bws ? [bws[t]] : BANDWIDTHS, best = null;
      for (var bi = 0; bi < list.length; bi++) {
        var b = list[bi], R = Math.ceil(3 * b), sn = 0, sd = 0, sk2d = 0;
        for (var k = Math.max(0, t - R); k <= Math.min(L - 1, t + R); k++) {
          var K = Math.exp(-0.5 * Math.pow((k - t) / b, 2));
          sn += K * D.num[k]; sd += K * D.den[k]; sk2d += K * K * D.den[k];
        }
        var pp = sd > 0 ? sn / sd : 0, ne = sk2d > 0 ? sd * sd / sk2d : 0;
        best = { b: b, p: pp, ne: ne, me: pp * ne };
        if (best.me >= TARGET_MATCHES) break;
      }
      p[t] = best.p; neff[t] = best.ne; meff[t] = best.me; used[t] = best.b;
    }
    return { p: p, neff: neff, meff: meff, bw: used };
  }
  function wilson(p, n) {
    if (n <= 0) return [0, 1];
    var z = 1.96, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, c - h), Math.min(1, c + h)];
  }
  function analyse(S, qv, strictness) {
    var s = scores(S, qv), st = spreadStats(s);
    var w = weights(s, st, strictness), D = perDay(S, w), main = smooth(D, null);
    var lo = new Float64Array(D.L), hi = new Float64Array(D.L), thin = new Array(D.L);
    for (var t = 0; t < D.L; t++) { var ci = wilson(main.p[t], main.neff[t]); lo[t] = ci[0]; hi[t] = ci[1]; thin[t] = main.meff[t] < 3; }
    // how much the line depends on how strict "match" is: same smoothing, softer and harder weights
    var alt = [-0.75, 0.75].map(function (dz) { return smooth(perDay(S, weights(s, st, strictness + dz)), main.bw).p; });
    var sLo = new Float64Array(D.L), sHi = new Float64Array(D.L);
    for (t = 0; t < D.L; t++) { sLo[t] = Math.min(main.p[t], alt[0][t], alt[1][t]); sHi[t] = Math.max(main.p[t], alt[0][t], alt[1][t]); }
    return { S: S, s: s, w: w, D: D, main: main, lo: lo, hi: hi, thin: thin, sLo: sLo, sHi: sHi };
  }

  /* ---------- drawing ---------- */
  var W = 760, H = 320, M = { l: 52, r: 14, t: 14, b: 34 };
  var selectedDay = null, last = null;
  function draw(R, name) {
    var S = R.S, L = R.D.L, svg = sv("svg", { viewBox: "0 0 " + W + " " + H, role: "img" });
    var ymax = 0; for (var t = 0; t < L; t++) ymax = Math.max(ymax, R.hi[t], R.sHi[t]);
    var steps = [0.005, 0.01, 0.02, 0.03, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 1], top = 1;
    for (var i = 0; i < steps.length; i++) if (steps[i] >= ymax * 1.05) { top = steps[i]; break; }
    function X(k) { return M.l + (L > 1 ? k / (L - 1) : 0.5) * (W - M.l - M.r); }
    function Y(v) { return H - M.b - (v / top) * (H - M.t - M.b); }
    for (i = 0; i <= 4; i++) {
      var yv = top * i / 4;
      svg.append(sv("line", { x1: M.l, x2: W - M.r, y1: Y(yv), y2: Y(yv), stroke: "#dbe5e6", "stroke-width": 1 }));
      var tx = sv("text", { x: M.l - 8, y: Y(yv) + 4, "text-anchor": "end", "font-size": 12, fill: "#5b6b6e" }); tx.textContent = pct(yv); svg.append(tx);
    }
    var nt = Math.min(6, L);
    for (i = 0; i < nt; i++) {
      var k = nt > 1 ? Math.round(i * (L - 1) / (nt - 1)) : 0, lab = sv("text", { x: X(k), y: H - 10, "text-anchor": i === 0 ? "start" : i === nt - 1 ? "end" : "middle", "font-size": 12, fill: "#5b6b6e" });
      lab.textContent = dayLabel(S.d0 + k); svg.append(lab);
    }
    function band(a, b, fill, op) {
      var d = "M" + X(0) + " " + Y(b[0]);
      for (var q = 1; q < L; q++) d += "L" + X(q) + " " + Y(b[q]);
      for (q = L - 1; q >= 0; q--) d += "L" + X(q) + " " + Y(a[q]);
      svg.append(sv("path", { d: d + "Z", fill: fill, "fill-opacity": op }));
    }
    band(R.sLo, R.sHi, "#1f6f7a", 0.10);          // sensitivity to strictness (lighter)
    band(R.lo, R.hi, "#2DABBA", 0.22);            // sampling uncertainty
    for (t = 0; t < L; t++) if (R.D.den[t] > 0) svg.append(sv("circle", { cx: X(t), cy: Math.max(M.t, Y(R.D.num[t] / R.D.den[t])), r: 2.4, fill: "#1f6f7a", "fill-opacity": 0.28 }));
    var runs = [], cur = null;                    // the line, faded where there is too little evidence
    for (t = 0; t < L; t++) {
      var th = R.thin[t];
      if (!cur || cur.thin !== th) { cur = { thin: th, pts: cur && cur.pts.length ? [cur.pts[cur.pts.length - 1]] : [] }; runs.push(cur); }
      cur.pts.push(t);
    }
    runs.forEach(function (r) {
      if (r.pts.length < 2) return;
      var d = r.pts.map(function (q, j) { return (j ? "L" : "M") + X(q) + " " + Y(R.main.p[q]); }).join("");
      svg.append(sv("path", { d: d, fill: "none", stroke: "#176b76", "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-opacity": r.thin ? 0.35 : 1, "stroke-dasharray": r.thin ? "2 5" : "none" }));
    });
    var guide = sv("line", { y1: M.t, y2: H - M.b, stroke: "#176b76", "stroke-width": 1, "stroke-dasharray": "3 3", visibility: "hidden" }); svg.append(guide);
    if (selectedDay !== null) svg.append(sv("line", { x1: X(selectedDay - S.d0), x2: X(selectedDay - S.d0), y1: M.t, y2: H - M.b, stroke: "#176b76", "stroke-width": 2, "stroke-opacity": 0.5 }));
    var over = sv("rect", { x: M.l, y: M.t, width: W - M.l - M.r, height: H - M.t - M.b, fill: "transparent", style: "cursor:pointer" }); svg.append(over);
    function near(ev) {
      var r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * W;
      return Math.max(0, Math.min(L - 1, Math.round((x - M.l) / (W - M.l - M.r) * (L - 1))));
    }
    over.addEventListener("pointermove", function (ev) {
      var q = near(ev), r = svg.getBoundingClientRect();
      guide.setAttribute("x1", X(q)); guide.setAttribute("x2", X(q)); guide.setAttribute("visibility", "visible");
      var n = R.D.den[q];
      tip.textContent = "";
      tip.append(el("b", { text: dayLabel(S.d0 + q, true) }), el("br"),
        document.createTextNode("Share: " + pct(R.main.p[q]) + " (range " + pct(R.lo[q]) + " to " + pct(R.hi[q]) + ")"), el("br"),
        document.createTextNode(n + (n === 1 ? " story" : " stories") + " that day · smoothed over about " + Math.max(1, Math.round(R.main.bw[q] * 2)) + (Math.round(R.main.bw[q] * 2) <= 1 ? " day" : " days") + (R.thin[q] ? " · little evidence" : "")));
      tip.hidden = false;
      var left = X(q) / W * r.width + 12; if (left > r.width - 250) left = X(q) / W * r.width - 250;
      tip.style.left = Math.max(4, left) + "px"; tip.style.top = "8px";
    });
    over.addEventListener("pointerleave", function () { guide.setAttribute("visibility", "hidden"); tip.hidden = true; });
    over.addEventListener("click", function (ev) { selectedDay = S.d0 + near(ev); draw(R, name); matches(R, name); remember(); });
    var old = box.querySelector("svg"); if (old) old.remove();
    svg.setAttribute("aria-label", "Line chart of the share of stories about " + name + " from " + dayLabel(S.d0, true) + " to " + dayLabel(S.d1, true));
    box.insertBefore(svg, tip);
  }

  function readout(R, name) {
    var D = R.D, L = D.L, tot = 0, thinN = 0, peak = 0, pk = 0, t;
    for (t = 0; t < L; t++) { if (R.main.p[t] > peak) { peak = R.main.p[t]; pk = t; } if (R.thin[t]) thinN++; }
    function share(a, b) { var n = 0, d = 0; for (var q = Math.max(0, a); q < b && q < L; q++) { n += D.num[q]; d += D.den[q]; } return d ? n / d : 0; }
    var cur = share(L - 7, L), prev = share(L - 14, L - 7), delta = prev > 0 ? (cur - prev) / prev : null;
    for (t = 0; t < R.S.N; t++) tot += R.w[t];
    read.textContent = "";
    function stat(label, value) { read.append(el("div", { class: "tt-stat" }, [el("b", { text: value }), document.createTextNode(label)])); }
    stat("Peak (smoothed), " + dayLabel(R.S.d0 + pk, true), pct(peak));
    stat("Last 7 days" + (delta === null ? "" : " (" + (delta >= 0 ? "+" : "") + Math.round(delta * 100) + "% vs the 7 before)"), pct(cur));
    stat("Stories counted, weighted", String(Math.round(tot)));
    var msg = "Share of the stories in our feeds, not of all science news. Pale band: sampling uncertainty. Lighter band: how much the line moves if matching is a bit looser or stricter.";
    if (thinN > L * 0.5) msg += " Most days have little evidence for this topic, so the line is faded and wide: treat it as a rough guide.";
    else if (thinN) msg += " Faded stretches have little evidence.";
    note.textContent = msg;
  }

  // The full story records (summary, image, DOI...) live in news.json and archive.json. They are loaded the
  // first time stories are listed, then each story is drawn by the News page's own code, so it looks the same.
  var full = null, fullP = null, shownNow = null;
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
  function drawList() {
    list.textContent = "";
    if (!shownNow || !full) return;
    var n = 0, i;
    for (var k = 0; k < shownNow.idx.length && n < 8; k++) {
      i = full[shownNow.R.S.rows[shownNow.idx[k]].l];
      if (!i) continue;                           // no longer in the news files (for example screened out later)
      if (window.BBNews) list.append(window.BBNews.render(i, "tracker"));
      else list.append(el("li", {}, [el("a", { href: i.link, text: i.title })]));
      n++;
    }
    if (!n) list.append(el("li", { text: selectedDay === null ? "No stories to show." : "No stories that day." }));
  }
  if (window.BBNews) window.BBNews.hooks.push(drawList);   // redraw when the News page redraws (comments, view counts)
  function matches(R, name) {
    var S = R.S, idx = [], i;
    for (i = 0; i < S.N; i++) if (selectedDay === null || S.day[i] === selectedDay) idx.push(i);
    idx.sort(function (a, b) { return R.s[b] - R.s[a]; });
    listHead.textContent = "";
    listHead.append(document.createTextNode(selectedDay === null ? "Closest stories" : "Closest stories on " + dayLabel(selectedDay, true) + " "));
    if (selectedDay !== null) { var b = el("button", { type: "button", class: "tt-btn", text: "Show all days", style: "padding:2px 10px;font-size:.85rem" }); b.addEventListener("click", function () { selectedDay = null; draw(R, name); matches(R, name); remember(); }); listHead.append(b); }
    shownNow = { R: R, idx: idx.slice(0, 60) };       // a few extra, in case some are no longer in the news files
    if (full) drawList(); else loadFull().then(drawList);
  }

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
  ("base center change condition control cell climate data device effect energy health human image light living loss material matter model nature power pressure public risk room star surface system technology trial life disease food water medicine medical treatment drug clinical mental solar earth space chemical animal body social therapy care age mission machine learning school behavior response industry environment policy international state night member phase function activity growth population structure artificial intelligence genetic molecular ancient astronomer species planet telescope galaxy cellular tissue gene infection surgery station computing native electric electrical disorder blood universe benefit giant camera insight reaction hospital sea war electronic").split(" ").forEach(function (w) { ONLY_INSIDE[stem(w)] = true; });
  // Word pairs whose parts are fine but which say nothing about a topic
  var SKIP_PHRASES = {};
  ["research team", "research institute", "public health", "higher risk", "human body", "case study", "health risk", "health care", "health condition", "clinical trial", "space agency", "living thing", "technology company", "food and drug", "nancy grace", "grace roman", "james webb space", "webb space", "disease progression", "ai system", "human brain", "giant planet"].forEach(function (p) { SKIP_PHRASES[p.split(" ").map(stem).join(" ")] = true; });
  var SAME = { "artificial intelligence": "ai", "roman telescope": "roman space telescope", "ultra-processed food": "ultraprocessed food" };  // counted together, shown as the more common spelling

  function stem(w) {                               // "black holes" and "black hole" count as one phrase
    w = w.toLowerCase().replace(/'s?$/, "");
    if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + "y";
    return w.length > 3 && /s$/.test(w) && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;
  }
  // Every usable phrase (1 to 3 words) in one story: { key: [as written, number of words] }
  function phrasesIn(story) {
    var out = {};
    [story.summary || "", story.title || ""].forEach(function (text, inTitle) {
      text.replace(/[‘’]/g, "'").replace(/ /g, " ").split(/[^A-Za-z0-9À-ɏͰ-Ͽ'\- ]+/).forEach(function (seg) {
        var words = seg.split(/\s+/).map(function (w) { return w.replace(/^['\-]+|['\-]+$/g, ""); }).filter(Boolean), st = words.map(stem);
        for (var a = 0; a < words.length; a++) {
          for (var n = 1; n <= 3 && a + n <= words.length; n++) {
            var k = st[a + n - 1];
            if (k.length < 2 || /^[\d\-.]+$/.test(k) || (SKIP[k] && !ONLY_INSIDE[k])) break; // nothing longer works either
            if (n === 1 && ONLY_INSIDE[k]) continue;
            var key = st.slice(a, a + n).join(" ");
            if (SKIP_PHRASES[key]) continue;
            key = SAME[key] || key;
            // Titles often Capitalize Every Word, so the summary's spelling wins
            if (!out[key]) out[key] = { text: words.slice(a, a + n).join(" ").replace(/'s$/, ""), n: n, title: !!inTitle };
          }
        }
      });
    });
    return out;
  }
  function addTo(o, k, v) { o[k] = (o[k] || 0) + (v || 1); }

  var corpus = null, rules = { hide: [], rename: {} };
  function buildCorpus() {                         // read every story once; each range then only re-counts
    var fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit" });
    var today = dayNum(fmt.format(new Date())), fields = {}, byWord = {}, total = 0;
    var stories = Object.keys(full).map(function (l) {
      var i = full[l], s = { day: dayNum(fmt.format(new Date(i.time * 1000))), source: i.source, p: phrasesIn(i) };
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
      if (k === "ai") return true;
      if (!f) return false;
      Object.keys(f).forEach(function (x) { n += f[x]; });
      Object.keys(f).forEach(function (x) { lean += f[x] / n * Math.log((f[x] / n) / (fields[x] / total)); });
      return n >= 5 && lean > 0.45;
    }
    return { stories: stories, topical: topical, last: stories.reduce(function (m, s) { return Math.max(m, s.day); }, 0) };
  }

  function trending(days) {
    var first = corpus.last - days + 1, seen = {}, used = 0;
    corpus.stories.forEach(function (s, id) {
      if (s.day < first) return;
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
    return { list: kept, stories: used, first: first, last: corpus.last };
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
      var label = p.e.text + ", " + p.e.count + " stories", share = p.e.count / most;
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
    cloudNow = trending(parseInt(range.value, 10) || 90);
    var ok = cloudNow.list.length >= 5;
    cloud.hidden = !ok; cloud.style.display = ok ? "" : "none";
    if (!ok) { cloudNow = null; cloudCap.textContent = "Not enough stories for trending phrases yet. Some topics to try:"; setChips(EXAMPLES); return; }
    chips.textContent = "";
    cloudCap.textContent = "Trending in " + cloudNow.stories.toLocaleString("en-US") + " stories, " + dayLabel(cloudNow.first, true) + " to " + dayLabel(cloudNow.last, true) + ". Bigger phrases appear in more stories. Pick one to track it.";
    drawCloud();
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
  function startCloud() {
    function begin() {
      restore();
      Promise.all([loadFull(), loadRules()]).then(function () {
        corpus = buildCorpus(); updateCloud();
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
      timer = setTimeout(function () { if (Math.floor(cloud.clientWidth) !== cloudWidth) drawCloud(); }, 150);
    });
  }

  /* ---------- running a query ---------- */
  var qv = null, qName = "", busy = false;
  // News and Archive share one workspace: the tracked topic, strictness and chosen day are kept for this
  // browser tab. The topic's numbers are kept too, so the other page can redraw without loading the model.
  var restoring = false;
  function remember() {
    if (!qv || restoring) return;
    try { sessionStorage.setItem("bb_tt_topic", JSON.stringify({ name: qName, v: Array.from(qv), range: storeKey, strict: strict.value, day: selectedDay })); } catch (e) {}
  }
  function restore() {
    var k = null;
    try { k = JSON.parse(sessionStorage.getItem("bb_tt_topic")); } catch (e) {}
    if (!k || !k.name || !k.v || k.v.length !== DIM || busy || qv) return;
    if (!input.value) input.value = k.name;
    strict.value = k.strict;
    if (k.range !== range.value) { run(); return; }  // the range changed before the last search finished
    busy = true; go.disabled = true; status.textContent = "Bringing back your topic…";
    loadStore(parseInt(k.range, 10)).then(function (s) {
      store = s; storeKey = k.range; qv = Float32Array.from(k.v); qName = k.name; selectedDay = k.day;
      restoring = true; try { show(); } finally { restoring = false; }
      markWord(qName);
      status.textContent = store.N.toLocaleString("en-US") + " stories searched, " + dayLabel(store.d0, true) + " to " + dayLabel(store.d1, true) + ".";
    }).catch(function (e) { console.error(e); status.textContent = "Couldn't bring back your last topic. Press Track topic to run it again."; })
      .then(function () { busy = false; go.disabled = false; });
  }
  function show() {
    if (!store || !qv) return;
    selectedDay = selectedDay !== null && selectedDay >= store.d0 && selectedDay <= store.d1 ? selectedDay : null;
    last = analyse(store, qv, parseFloat(strict.value) || 0);
    draw(last, qName); readout(last, qName); matches(last, qName); remember();
  }
  function run() {
    var text = input.value.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!text) { status.className = "tt-status warn"; status.textContent = "Type a topic first, like CRISPR."; return; }
    if (busy) return; markWord(text); busy = true; go.disabled = true; status.className = "tt-status"; status.textContent = "Loading story data…";
    var rd = parseInt(range.value, 10) || 90, key = String(rd);
    (store && storeKey === key ? Promise.resolve(store) : loadStore(rd).then(function (s) { store = s; storeKey = key; return s; }))
      .then(function () { return getEmbedder(); })
      .then(function (embed) {
        status.textContent = "Searching…";
        return embed(text).then(function (v) {
          qv = sharpen(store, unit(v)); qName = text; selectedDay = null; show();
          status.className = "tt-status" + (embed.mismatch ? " warn" : "");
          status.textContent = embed.mismatch ? "Warning: the browser model doesn't match the one that processed the stories, so these results may be unreliable." :
            store.N.toLocaleString("en-US") + " stories searched, " + dayLabel(store.d0, true) + " to " + dayLabel(store.d1, true) + ".";
        });
      })
      .catch(function (e) {
        console.error(e); status.className = "tt-status warn";
        status.textContent = /index\.json|no days/.test(String(e && e.message)) ?
          "The topic tracker isn't ready yet: story data is still being prepared. Check back soon." :
          "Couldn't run the search. Check your connection and try again.";
      })
      .then(function () { busy = false; go.disabled = false; });
  }
  form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
  range.addEventListener("change", function () {
    try { sessionStorage.setItem("bb_tt_range", range.value); } catch (e) {}
    updateCloud();
  });
  range.addEventListener("change", function () { if (qName) { input.value = qName; run(); } });
  strict.addEventListener("input", function () { show(); });
  status.textContent = "Type a topic or pick a phrase. The search model downloads when you first search.";
  startCloud();
  window.BBAnalytics = { last: function () { return last; }, analyse: analyse, loadStore: loadStore, weights: weights, scores: scores, unit: unit, sharpen: sharpen };
})();
