/* ================= Topic tracker (bottom of News.html) =================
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
  function setChips(list, label) {
    chips.textContent = "";
    if (label) chips.append(el("span", { text: label, style: "font-size:.85rem;color:#5b6b6e;align-self:center" }));
    list.forEach(function (t) { var b = el("button", { type: "button", class: "tt-btn", text: t }); b.addEventListener("click", function () { input.value = t; run(); }); chips.append(b); });
  }
  setChips(EXAMPLES);                              // shown until (or unless) today's trending topics load
  getJSON(VEC + "trending.json", true).then(function (t) {
    var names = ((t && t.topics) || []).map(function (x) { return String(x && x.name || "").trim(); })
      .filter(function (n) { return n.length >= 3 && n.length <= 40; }).slice(0, 8);
    if (names.length) setChips(names, "Trending:");
  }).catch(function () {});
  var range = el("select", { id: "tt-range", "aria-label": "Time range" }, [
    el("option", { value: "30", text: "Last 30 days" }), el("option", { value: "90", text: "Last 90 days", selected: "selected" }),
    el("option", { value: "365", text: "Last year" })]);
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
    form, chips, ctl, status, box, read, note, listHead, list);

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
    over.addEventListener("click", function (ev) { selectedDay = S.d0 + near(ev); draw(R, name); matches(R, name); });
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
    if (selectedDay !== null) { var b = el("button", { type: "button", class: "tt-btn", text: "Show all days", style: "padding:2px 10px;font-size:.85rem" }); b.addEventListener("click", function () { selectedDay = null; draw(R, name); matches(R, name); }); listHead.append(b); }
    shownNow = { R: R, idx: idx.slice(0, 60) };       // a few extra, in case some are no longer in the news files
    if (full) drawList(); else loadFull().then(drawList);
  }

  /* ---------- running a query ---------- */
  var qv = null, qName = "", busy = false;
  function show() {
    if (!store || !qv) return;
    selectedDay = selectedDay !== null && selectedDay >= store.d0 && selectedDay <= store.d1 ? selectedDay : null;
    last = analyse(store, qv, parseFloat(strict.value) || 0);
    draw(last, qName); readout(last, qName); matches(last, qName);
  }
  function run() {
    var text = input.value.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!text) { status.className = "tt-status warn"; status.textContent = "Type a topic first, like CRISPR."; return; }
    if (busy) return; busy = true; go.disabled = true; status.className = "tt-status"; status.textContent = "Loading story data…";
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
  range.addEventListener("change", function () { if (qName) { input.value = qName; run(); } });
  strict.addEventListener("input", function () { show(); });
  status.textContent = "Type a topic or pick an example. The search model downloads when you first search.";
  window.BBAnalytics = { last: function () { return last; }, analyse: analyse, loadStore: loadStore, weights: weights, scores: scores, unit: unit, sharpen: sharpen };
})();
