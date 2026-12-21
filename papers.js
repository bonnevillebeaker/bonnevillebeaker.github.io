/* Papers and Dissertations in the News page's Intermountain West tab. script.js loads this file when needed.
 * The lists are built once a day by local_papers.py. Short keys: t title, u DOI link, d date, f field,
 * j journal, p places, a local authors, n how many local authors, l led locally, pre preprint. */
(function () {
  // The paper list comes in two files, shown together as one list
  var PAGE = 25, FILES = { papers: ["papers_utah.json", "papers_region.json"], dissertations: ["papers_dissertations.json"] };
  var root = el("div"), intro = el("p"), box = el("div"), status = el("p"), list = el("ul", { className: "news-list" });
  var more = el("button", { type: "button", className: "news-tab", textContent: "Show more", hidden: true });
  var credit = el("p"), small = el("small"), link = el("a", { href: "https://openalex.org", target: "_blank", rel: "noopener", textContent: "OpenAlex" });
  status.setAttribute("role", "status");
  small.append("Data from ", link, ", updated daily. New papers can take days or weeks to appear, and affiliations are sometimes wrong.");
  credit.append(small); root.append(intro, box, status, list, more, credit);
  var cache = {}, papers = [], limit = PAGE, area = "papers", timer;

  var style = document.createElement("style");
  style.textContent =
    ".papers-row{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px;align-items:center}" +
    ".papers-row select,.papers-row input[type=search]{font:inherit;font-size:1rem;padding:9px 12px;border:1px solid #bcd9dd;border-radius:7px;background:#fff;color:inherit;max-width:100%;box-sizing:border-box}" +
    ".papers-row input[type=search]{flex:1 1 220px}" +
    ".papers-tag{display:inline-block;margin:4px 6px 0 0;padding:3px 10px;border:1px solid #1f6f7a;border-radius:999px;background:#1f6f7a;color:#fff;font:700 .8rem/1.4 Arial,sans-serif}";
  document.head.append(style);

  function el(tag, props) { return Object.assign(document.createElement(tag), props || {}); }
  function row() { var r = el("div", { className: "papers-row" }); box.append(r); return r; }

  var r2 = row();
  var search = el("input", { type: "search", placeholder: "Search titles, authors, journals", autocomplete: "off" });
  search.setAttribute("aria-label", "Search papers"); r2.append(search);
  var place = el("select"), field = el("select");
  place.setAttribute("aria-label", "Institution"); field.setAttribute("aria-label", "Field");
  var r3 = row(); r3.append(place, field);
  var leadLabel = el("label"), lead = el("input", { type: "checkbox" });
  leadLabel.append(lead, " Led from the region only");
  leadLabel.title = "A regional author is first, last or corresponding author";
  r3.append(leadLabel);

  function count(key) {
    var c = {};
    papers.forEach(function (p) { [].concat(p[key]).forEach(function (v) { c[v] = (c[v] || 0) + 1; }); });
    return c;
  }
  function fill(select, label, counts) {
    select.textContent = "";
    select.append(new Option(label, ""));
    Object.keys(counts).sort().forEach(function (v) { select.append(new Option(v + " (" + counts[v] + ")", v)); });
  }
  function safe(u) { return /^https?:\/\//.test(u) ? u : ""; }

  function draw(p) {
    var li = el("li"), d = el("div"), meta = el("small");
    var a = el("a", { textContent: p.t, target: "_blank", rel: "noopener" });
    if (safe(p.u)) a.href = p.u;
    d.append(a);
    var tags = el("div");
    p.p.forEach(function (x) { tags.append(el("span", { className: "papers-tag", textContent: x })); });
    d.append(tags);
    var extra = p.n - p.a.length;
    d.append(el("p", { textContent: (p.n === 1 ? "Author" : "Authors") + (area === "dissertations" ? ": " : " from the region: ") + p.a.join(", ") + (extra > 0 ? " and " + extra + " more" : "") }));
    var date = new Date(p.d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    meta.append(p.j || "", window.BBNews.fieldTag(p.f), [p.pre ? "Preprint, not yet peer reviewed" : "", date].filter(Boolean).join(" \u00B7 "));
    d.append(meta); li.append(d);
    return li;
  }

  function show() {
    var words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    var hits = papers.filter(function (p) {
      if (place.value && p.p.indexOf(place.value) === -1) return false;
      if (field.value && p.f !== field.value) return false;
      if (lead.checked && !p.l) return false;
      var text = (p.t + " " + p.a.join(" ") + " " + p.j).toLowerCase();
      return words.every(function (w) { return text.indexOf(w) !== -1; });
    });
    list.textContent = "";
    hits.slice(0, limit).forEach(function (p) { list.append(draw(p)); });
    more.hidden = hits.length <= limit;
    status.textContent = hits.length ? hits.length.toLocaleString("en-US") + (hits.length === 1 ? (area === "dissertations" ? " dissertation or thesis" : " paper") : (area === "dissertations" ? " dissertations and theses" : " papers")) : "No papers match.";
  }
  function reset() { limit = PAGE; show(); }

  function load() {
    var want = area;
    intro.textContent = want === "dissertations" ? "Dissertations and theses from the region's universities, past year."
      : "Every recent paper we can find with an author in the Intermountain West, past month.";
    status.textContent = "Loading\u2026"; list.textContent = ""; more.hidden = true;
    if (!cache[want]) cache[want] = Promise.all(FILES[want].map(function (file) {
      return fetch(file, { cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      });
    })).then(function (files) {
      var all = [].concat.apply([], files.map(function (f) { return f.papers; }));
      return all.sort(function (a, b) { return a.d < b.d ? 1 : a.d > b.d ? -1 : 0; }); // newest first
    });
    cache[want].then(function (all) {
      if (want !== area) return; // another button was pressed meanwhile
      papers = all;
      leadLabel.hidden = want === "dissertations"; // one author each, so the filter means nothing
      if (leadLabel.hidden) lead.checked = false;
      fill(place, "All institutions", count("p")); fill(field, "All fields", count("f"));
      reset();
    }).catch(function () {
      delete cache[want];
      if (want === area) { papers = []; list.textContent = ""; more.hidden = true; status.textContent = "This list isn't ready yet. Check back soon."; }
    });
  }
  more.addEventListener("click", function () { limit += PAGE; show(); });
  [place, field, lead].forEach(function (x) { x.addEventListener("change", reset); });
  search.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(reset, 150); });
  window.BBPapers = {
    show: function (parent, which) {
      if (root.parentNode !== parent) { parent.textContent = ""; parent.append(root); }
      if (which === area && papers.length) return;
      area = which; load();
    }
  };
})();
