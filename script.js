/* script.js — The Bonneville Beaker
 * Loading screen + mobile menu + sticky header.
 */

/* -------- Loading screen behavior --------
 * "session" -> show once per browser session (default)
 * "always"  -> show on every page load
 * "home"    -> show only on the Home page
 */
var SPLASH_MODE = "session";

/* -------- Google Form links --------
 * Paste each form's "Send" link here. Used by the footer on every page
 * and by the Community page. */
var BB_FORMS = {
  verify: "https://docs.google.com/forms/d/e/1FAIpQLSe3sSwx3IO8fWHCDA0mcYkCWAnWWaMQ2v8xUfIUCZXiGigOYA/viewform",
  report: "https://docs.google.com/forms/d/e/1FAIpQLSd3T7zdjrSdkI1v7GFmoBvNmbaKCZbKE64YauZ8ZFAWexUVtg/viewform",
  data: "https://docs.google.com/forms/d/e/1FAIpQLSdhsqvE_KtuCfyd8kQi4jeFjUV6jlr4z0UQ_7R1QJG5OyJzow/viewform"
};
function bbDataLink() {
  return BB_FORMS.data || "mailto:bonnevillebeaker@gmail.com?subject=My%20data";
}

(function () {
  var pre = document.getElementById("preloader");
  if (!pre) return;

  var file = (location.pathname.split("/").pop() || "index.html");
  var isHome = file === "" || file === "index.html" || location.pathname.endsWith("/");
  var seen = false;
  try { seen = sessionStorage.getItem("bb_splash_shown") === "1"; } catch (e) {}

  var shouldShow =
    SPLASH_MODE === "always" ||
    (SPLASH_MODE === "session" && !seen) ||
    (SPLASH_MODE === "home" && isHome);

  if (!shouldShow) {
    pre.classList.add("preloader--hidden");
    return;
  }

  function done() {
    pre.classList.add("preloader--done");
    setTimeout(function () { pre.classList.add("preloader--hidden"); }, 550);
    try { sessionStorage.setItem("bb_splash_shown", "1"); } catch (e) {}
  }

  var MIN_MS = 900;
  var start = Date.now();
  window.addEventListener("load", function () {
    var wait = Math.max(0, MIN_MS - (Date.now() - start));
    setTimeout(done, wait);
  });
  setTimeout(done, 4000); // safety net
})();

document.addEventListener("DOMContentLoaded", function () {
  var header = document.querySelector(".header");
  var toggle = document.querySelector(".nav-toggle");
  var menu = document.getElementById("primary-menu");
  var root = document.documentElement;

  /* ================= "More" menu (desktop) =================
   * Events, Merchandise, About and Support Us sit under "More". On phones they show in the ☰ list instead. */
  var more = document.querySelector(".nav-more"), moreBtn = more && more.querySelector(".nav-more-btn");
  if (more && moreBtn) {
    if (more.querySelector('a[aria-current="page"]')) moreBtn.classList.add("is-current");
    var setMore = function (open) { more.classList.toggle("open", open); moreBtn.setAttribute("aria-expanded", String(open)); };
    moreBtn.addEventListener("click", function (e) { e.stopPropagation(); setMore(!more.classList.contains("open")); });
    document.addEventListener("click", function (e) { if (!more.contains(e.target)) setMore(false); });
    more.addEventListener("keydown", function (e) { if (e.key === "Escape") { setMore(false); moreBtn.focus(); } });
    more.addEventListener("focusout", function (e) { if (!more.contains(e.relatedTarget)) setMore(false); });
  }

  /* ================= Mobile menu ================= */
  if (header && toggle && menu) {
    // Dimmed backdrop, inserted right after the header so CSS can target it.
    var backdrop = document.createElement("div");
    backdrop.className = "nav-backdrop";
    header.insertAdjacentElement("afterend", backdrop);

    function isOpen() { return header.classList.contains("nav-open"); }

    function openMenu() {
      header.classList.add("nav-open");
      root.classList.add("menu-open");
      toggle.setAttribute("aria-expanded", "true");
      // Move focus into the menu for keyboard/screen-reader users.
      var first = menu.querySelector("a");
      if (first) first.focus({ preventScroll: true });
    }

    function closeMenu(returnFocus) {
      header.classList.remove("nav-open");
      root.classList.remove("menu-open");
      toggle.setAttribute("aria-expanded", "false");
      if (returnFocus) toggle.focus({ preventScroll: true });
    }

    toggle.addEventListener("click", function () {
      isOpen() ? closeMenu() : openMenu();
    });

    // Tap the dimmed area outside the menu to close.
    backdrop.addEventListener("click", function () { closeMenu(); });

    // Tapping any link closes the menu.
    menu.addEventListener("click", function (e) {
      if (e.target.tagName === "A") closeMenu();
    });

    // Escape closes and returns focus to the button.
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && isOpen()) closeMenu(true);
    });

    // If the window grows to desktop width, make sure we're not stuck open.
    window.addEventListener("resize", function () {
      if (window.innerWidth >= 1180 && isOpen()) closeMenu();
    });
  }

  /* ================= Sticky header ================= */
  var lastY = window.pageYOffset;
  var ticking = false;
  function onScroll() {
    var y = window.pageYOffset;
    if (!header.classList.contains("nav-open")) {
      if (y > lastY && y > 80) header.classList.add("header--hidden");
      else header.classList.remove("header--hidden");
    }
    lastY = y;
    ticking = false;
  }
  window.addEventListener("scroll", function () {
    if (!ticking) { window.requestAnimationFrame(onScroll); ticking = true; }
  });
});

/* ================= Announcements pop-out =================
 * Loads announcements.js on every page; edit announcements.html to change the content. */
(function () {
  var a = document.createElement("script");
  a.src = "announcements.js";
  a.defer = true;
  document.body.appendChild(a);
})();

/* ================= Footer: "Report an individual" =================
 * Added next to YouTube · Instagram on every page, so the HTML pages need no changes. */
(function () {
  var links = document.querySelector('footer a[onclick*="openInstagram"]');
  var p = links && links.parentNode;
  if (!p || p.querySelector(".report-form-link")) return;
  var a = document.createElement("a");
  a.href = BB_FORMS.report; a.target = "_blank"; a.rel = "noopener";
  a.className = "report-form-link"; a.textContent = "Report an individual";
  var d = document.createElement("a");
  d.className = "data-form-link"; d.target = "_blank"; d.rel = "noopener"; d.textContent = "Your data";
  p.append(" \u00B7 ", a, " \u00B7 ", d);
})();

/* ================= "Your data" links =================
 * Points every data request link at the form, and opens the rules when a link goes to that section. */
(function () {
  document.querySelectorAll(".data-form-link").forEach(function (a) { a.href = bbDataLink(); });
  function openSection() {
    var el = location.hash === "#your-data" && document.getElementById("your-data");
    if (!el) return;
    el.closest("details").open = true;
    el.scrollIntoView();
  }
  openSection();
  window.addEventListener("hashchange", openSection);
})();

/* ================= News menu links =================
 * Adds "Science News" and "New from the Intermountain West" to the menu on pages that don't already have them. */
(function () {
  var menu = document.getElementById("primary-menu");
  if (!menu) return;
  var archive = menu.querySelector('a[href="Archive.html"]');
  [["News.html", "Science News"], ["News.html#intermountain-west", "New from the Intermountain West"]].forEach(function (m) {
    if (menu.querySelector('a[href="' + m[0] + '"]')) return;
    var li = document.createElement("li"), a = document.createElement("a");
    a.href = m[0]; a.textContent = m[1]; li.append(a);
    menu.insertBefore(li, archive ? archive.parentNode : null);
  });
})();

/* ================= News page ================= */
(function () {
  var COUNTER = "https://script.google.com/macros/s/AKfycby1FcYyimVdXKT59fjHO2b-3XTVVe5m9C2h0Qg5BQgP6o9mxoKdgskKyb3KJr7aTZ_JpQ/exec"; // Google Apps Script web app
  var list = document.getElementById("news-list"), status = document.getElementById("news-status");
  var sort = document.getElementById("news-sort");
  if (!list) return; // only runs on News.html
  var items = [], clicks = {}, comments = {};
  window.BBNews = { render: function (i, ctx) { return renderStory(i, ctx || "other"); }, hooks: [], fieldTag: fieldTag };
  // "Most comments" sort option, added here so the HTML pages need no changes
  sort.append(new Option("Most comments", "comments"));
  // "Contains DOI" sort option: stories with a DOI first, newest first within each group
  sort.append(new Option("Contains DOI", "doi"));
  function hasDoi(i) { return /^10\.\d{4,9}\/\S+$/.test(i.doi || ""); }
  function day(d) { return d.toLocaleDateString("en-CA", { timeZone: "America/Denver" }); }

  // Remembers which stories this browser already counted today (Mountain Time).
  function counted(link) {
    var today = day(new Date()), s;
    try { s = JSON.parse(localStorage.getItem("bb_clicked")) || {}; } catch (err) { s = {}; }
    if (s.date !== today) s = { date: today, links: [] };
    if (s.links.indexOf(link) !== -1) return true;
    s.links.push(link);
    try { localStorage.setItem("bb_clicked", JSON.stringify(s)); } catch (err) {}
    return false;
  }

  /* ---- Comments: one GitHub Discussion per story, keyed by the story's link ----
   * Same giscus settings as Community.html. To keep news threads in their own
   * Discussions category, create it on GitHub, get its ID from giscus.app and
   * change category and categoryId here. */
  var GISCUS = {
    repo: "bonnevillebeaker/bonnevillebeaker.github.io",
    repoId: "R_kgDOTr5YPg",
    category: "Community",
    categoryId: "DIC_kwDOTr5YPs4DMQex",
    theme: "https://bonnevillebeaker.github.io/giscus-theme.css"
  };
  var style = document.createElement("style");
  style.textContent =
    ".news-comments-btn{margin-top:8px;padding:4px 12px;border:1px solid #bcd9dd;border-radius:999px;" +
    "background:#eef6f7;color:#1f6f7a;font:700 .85rem/1.4 Arial,sans-serif;cursor:pointer}" +
    ".news-comments-btn[aria-expanded=true]{background:#176b76;border-color:#176b76;color:#fff}" +
    ".news-comments{margin-top:12px;min-height:150px}" +
    ".news-comments-note{font-size:.85rem;margin:0 0 8px;opacity:.8}";
  document.head.append(style);

  var panel = document.createElement("div");
  panel.className = "news-comments";
  var openLink = null, openCtx = "main", focusLink = null, panelShown = false, toFocus = null;

  function loadComments(link) {
    panel.textContent = "";
    var note = document.createElement("p");
    note.className = "news-comments-note";
    note.append("Commenting uses a free GitHub account, and comments appear publicly under your GitHub username. ");
    var rules = document.createElement("a");
    rules.href = "Community.html"; rules.textContent = "Community rules apply.";
    note.append(rules);
    var s = document.createElement("script");
    s.src = "https://giscus.app/client.js";
    s.setAttribute("data-repo", GISCUS.repo);
    s.setAttribute("data-repo-id", GISCUS.repoId);
    s.setAttribute("data-category", GISCUS.category);
    s.setAttribute("data-category-id", GISCUS.categoryId);
    s.setAttribute("data-mapping", "specific");
    s.setAttribute("data-term", link);
    s.setAttribute("data-strict", "1");
    s.setAttribute("data-reactions-enabled", "1");
    s.setAttribute("data-emit-metadata", "0");
    s.setAttribute("data-input-position", "top");
    s.setAttribute("data-theme", GISCUS.theme);
    s.setAttribute("data-lang", "en");
    s.crossOrigin = "anonymous";
    s.async = true;
    panel.append(note, s);
  }

  function toggleComments(link, ctx) {
    openLink = openLink === link && openCtx === ctx ? null : link;
    openCtx = ctx;
    if (openLink) loadComments(openLink); else panel.textContent = "";
    focusLink = link; // keep keyboard focus on the button after the list redraws
    show();
  }

  /* ---- Field filter: a menu on the "Filter by field or outlet" button ----
   * Keep FIELDS the same as FIELDS in fetch_news.py. */
  var FIELDS = ["Space & Astronomy", "Physics", "Chemistry", "Biology", "Health & Medicine",
                "Earth & Environment", "Technology & Engineering", "Social Sciences", "Other"];
  var field = "", source = "";
  style.textContent +=
    ".news-fields{position:absolute;z-index:20;top:100%;left:0;margin-top:6px;display:flex;flex-direction:column;" +
    "min-width:240px;padding:6px;background:#fff;border:1px solid #dbe5e6;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.12)}" +
    ".news-fields[hidden]{display:none}" +
    ".news-fields button{text-align:left;padding:8px 10px;border:0;background:none;border-radius:8px;font:inherit;color:inherit;cursor:pointer}" +
    ".news-fields button:hover,.news-fields button[aria-pressed=true]{background:#eef6f7;color:#1f6f7a}" +
    ".news-field-tag{display:inline-block;margin:0 6px;padding:4px 12px;border:1px solid;border-radius:999px;" +
    "font:700 .85rem/1.4 Arial,sans-serif}";
  style.textContent +=
    ".news-fields{max-height:70vh;overflow-y:auto}" +
    ".news-fields-h{padding:8px 10px 2px;font:700 .75rem/1.4 Arial,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:#5b6b6e}" +
    ".news-fields-h:not(:first-child){margin-top:6px;border-top:1px solid #dbe5e6;padding-top:12px}";
  style.textContent +=
    ".news-search{display:block;box-sizing:border-box;width:100%;max-width:420px;margin:0 0 14px;padding:10px 14px;" +
    "border:1px solid #bcd9dd;border-radius:999px;background:#fff;color:inherit;font:inherit}" +
    ".news-search:focus{outline:2px solid #1f6f7a;outline-offset:2px}" +
    ".news-doi{overflow-wrap:anywhere}";
  // One color set per field: [background, border, text]
  var FIELD_COLORS = {
    "Space & Astronomy":        ["#eceafc", "#c4bdf2", "#3d3396"],
    "Physics":                  ["#e8f1fc", "#b9d3f2", "#1d4f91"],
    "Chemistry":                ["#fdf0e3", "#f3cfa5", "#9a4f0c"],
    "Biology":                  ["#e8f6ea", "#b7e0bd", "#1f6b2d"],
    "Health & Medicine":        ["#fdeaec", "#f2b9c0", "#a02335"],
    "Earth & Environment":      ["#f3f0e2", "#d8cfa3", "#6b5a14"],
    "Technology & Engineering": ["#eceff3", "#c3cbd6", "#3a4658"],
    "Social Sciences":          ["#fbeaf6", "#eebddf", "#8a2a72"],
    "Other":                    ["#f1f1f1", "#d0d0d0", "#555555"]
  };

  var tab = document.querySelector(".news-tab"), fmenu = document.createElement("div");
  fmenu.className = "news-fields"; fmenu.hidden = true;
  /* Outlet categories, copied from science_sources.py. An outlet not listed here goes under
   * "Science news", so add new journals, universities, agencies etc. to their list. */
  var GROUP_ORDER = ["Science news", "Journals and preprints", "Universities and institutes",
                     "Government and research agencies", "Societies and museums", "Intermountain West"];
  var GROUPS = {
    "Journals and preprints": ["eLife", "PLOS", "PLOS ONE", "PLOS Biology", "arXiv", "Nature", "Science", "PNAS", "Cell", "The Lancet", "NEJM", "JAMA", "BMJ", "bioRxiv", "medRxiv", "Science Advances", "Nature Communications", "Scientific Reports", "Frontiers", "ChemRxiv", "Science Translational Medicine", "Nature Medicine", "Nature Physics", "Nature Climate Change", "Nature Astronomy", "Nature Genetics", "Nature Neuroscience", "Nature Ecology & Evolution", "Current Biology", "Annals of Internal Medicine", "JAMA Network Open", "BMC", "Genome Biology", "MDPI", "Physical Review Letters", "ACS Publications", "RSC Publishing", "Journal of Neuroscience", "Annual Reviews", "PubMed", "PubMed Central", "Europe PMC", "OSF Preprints", "Research Square", "Preprints.org", "EarthArXiv", "PsyArXiv"],
    "Universities and institutes": ["MIT News", "UQ News", "Stanford News", "Harvard Gazette", "Berkeley News", "Caltech News", "Cambridge Research", "Oxford News", "Johns Hopkins Hub", "Duke Today", "Princeton News", "Yale News", "UCLA Newsroom", "University of Michigan News", "Cornell Chronicle", "Columbia News", "Penn Today", "UChicago News", "Northwestern Now", "UC San Diego Today", "UC Davis News", "UCSF News", "UC Santa Barbara News", "University of Washington News", "UT Austin News", "Georgia Tech News", "Carnegie Mellon News", "Rice News", "WashU Source", "Vanderbilt News", "Emory News", "BU The Brink", "Brown News", "Dartmouth News", "MSU Today", "Penn State News", "Ohio State News", "Purdue Newsroom", "UW-Madison News", "CU Boulder Today", "ASU News", "Scripps Research", "Salk Institute", "Broad Institute", "Cold Spring Harbor Laboratory", "Rockefeller University News", "HHMI News", "Allen Institute", "Max Planck Society", "ETH Zurich News", "EPFL News", "Imperial College News", "UCL News", "University of Edinburgh News", "Karolinska Institutet News", "University of Toronto News", "University of Melbourne Pursuit", "University of Sydney News", "NUS News"],
    "Government and research agencies": ["NCI", "NIAID", "CDC", "FDA", "NASA", "NIH", "NSF", "NOAA", "USGS", "ESO", "ALMA Observatory", "ESA/Hubble", "ESA/Webb", "NIST", "NIDDK", "NIMH", "NHLBI", "ESA", "CERN", "WHO", "Department of Energy", "EPA", "NHGRI", "NASA JPL", "NREL", "NINDS", "NIA", "NEI", "NIEHS", "NIGMS", "NIBIB", "NIDA", "NIAMS", "NICHD", "NLM", "NCBI", "HHS", "DOE Office of Science", "ARPA-E", "Argonne National Laboratory", "Oak Ridge National Laboratory", "Los Alamos National Laboratory", "Lawrence Berkeley National Laboratory", "Lawrence Livermore National Laboratory", "Sandia National Laboratories", "Fermilab", "SLAC", "Brookhaven National Laboratory", "Pacific Northwest National Laboratory", "Idaho National Laboratory", "NOAA Climate.gov", "National Weather Service", "National Hurricane Center", "National Park Service", "USDA ARS", "US Fish & Wildlife Service", "Smithsonian Institution", "NSIDC", "NCAR/UCAR", "NEON", "JAXA", "CSIRO", "Canadian Space Agency", "ECDC", "EMBL", "CNRS", "DLR", "UK Met Office", "UKRI", "Wellcome", "Africa CDC", "IPCC", "UNEP", "World Meteorological Organization", "IAEA", "ITER", "SETI Institute", "Planetary Science Institute", "Webb Telescope (STScI)", "NOIRLab"],
    "Societies and museums": ["AAAS", "American Chemical Society", "American Physical Society", "American Geophysical Union", "American Astronomical Society", "American Meteorological Society", "Geological Society of America", "Ecological Society of America", "Society for Neuroscience", "Society for Science", "Royal Society", "Royal Society of Chemistry", "Institute of Physics", "American Institute of Physics", "American Museum of Natural History", "Natural History Museum (London)", "Exploratorium"],
    "Intermountain West": ["University of Utah (@theU)", "Utah State University Today", "BYU News", "Utah Geological Survey", "KUER Science & Environment", "KSL", "High Country News", "Boise State Public Radio Environment", "WyoFile", "Montana Free Press", "Boise State News", "University of Wyoming News", "Colorado State Engineering", "Northern Arizona University News"]
  };
  var openGroups = {};
  function groupOf(name) {
    return Object.keys(GROUPS).filter(function (g) { return GROUPS[g].indexOf(name) !== -1; })[0] || "Science news";
  }
  style.textContent +=
    ".news-fields .news-group{font-weight:700}" +
    ".news-fields .news-group::before{content:'\\25B8';display:inline-block;width:1.2em}" +
    ".news-fields .news-group[aria-expanded=true]::before{content:'\\25BE'}" +
    ".news-fields .news-group-item{padding-left:28px}" +
    ".news-group-list{display:flex;flex-direction:column}" +
    ".news-group-list[hidden]{display:none}";
  function matches(i, f, o) { return (!f || i.field === f) && (!o || i.source === o); }
  function tabLabel() {
    if (!tab) return;
    var parts = [field, source].filter(Boolean);
    tab.textContent = (parts.length ? "Filter: " + parts.join(" \u00B7 ") : "Filter by field or outlet") + " \u25BE";
  }
  // One choice in the menu; "" means "All ..."
  function choice(parent, name, v, label, current, pick) {
    // Counts respect the other filter, so every button leads to at least one story
    var n = items.filter(function (i) {
      return name === "field" ? matches(i, v, source) : matches(i, field, v);
    }).length;
    if (v && !n && v !== current) return 0;
    var b = document.createElement("button");
    b.type = "button"; b.textContent = (v || label) + " (" + n + ")";
    b.setAttribute("aria-pressed", String(v === current));
    b.setAttribute("data-key", name + ":" + v);
    b.addEventListener("click", function () {
      pick(v); tabLabel(); show(); renderMenu(name + ":" + v); // the menu stays open so both filters can be set
    });
    parent.append(b);
    return n;
  }
  function heading(title) {
    var h = document.createElement("div");
    h.className = "news-fields-h"; h.textContent = title; fmenu.append(h);
  }
  // A collapsible category of outlets; left out when none of its outlets has a story
  function outletGroup(title, names, index) {
    var sub = document.createElement("div"), total = 0;
    sub.className = "news-group-list"; sub.id = "news-group-" + index;
    names.forEach(function (v) {
      total += choice(sub, "source", v, "", source, function (x) { source = x; });
    });
    if (!sub.children.length) return;
    Array.prototype.forEach.call(sub.children, function (b) { b.className = "news-group-item"; });
    var t = document.createElement("button");
    t.type = "button"; t.className = "news-group"; t.textContent = title + " (" + total + ")";
    t.setAttribute("data-key", "group:" + title);
    t.setAttribute("aria-controls", sub.id);
    t.setAttribute("aria-expanded", String(!!openGroups[title]));
    sub.hidden = !openGroups[title];
    t.addEventListener("click", function () {
      openGroups[title] = !openGroups[title];
      sub.hidden = !openGroups[title];
      t.setAttribute("aria-expanded", String(!sub.hidden));
    });
    fmenu.append(t, sub);
  }
  function renderMenu(refocus) {
    fmenu.textContent = "";
    if (isArchive && locals.length) {
      heading("Region");
      [[false, "Everywhere"], [true, "Intermountain West only"]].forEach(function (c) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = c[1]; b.setAttribute("aria-pressed", String(localOn === c[0]));
        b.addEventListener("click", function () {
          if (c[0] !== localOn) { if (c[0]) openLocal("news"); else closeLocal(); }
          setMenu(false); tab.focus();
        });
        fmenu.append(b);
      });
    }
    var seenSource = {}, outlets = [];
    items.forEach(function (i) { if (!seenSource[i.source]) { seenSource[i.source] = true; outlets.push(i.source); } });
    outlets.sort();
    heading("Field");
    [""].concat(FIELDS).forEach(function (v) {
      choice(fmenu, "field", v, "All fields", field, function (x) { field = x; });
    });
    heading("Outlet");
    choice(fmenu, "source", "", "All outlets", source, function (x) { source = x; });
    if (source) openGroups[groupOf(source)] = true; // keep the chosen outlet in view
    GROUP_ORDER.forEach(function (g, n) {
      outletGroup(g, outlets.filter(function (o) { return groupOf(o) === g; }), n);
    });
    var buttons = fmenu.querySelectorAll("button"), target = buttons[0];
    Array.prototype.forEach.call(buttons, function (x) { if (refocus && x.getAttribute("data-key") === refocus) target = x; });
    if (target) target.focus();
  }
  function setMenu(open) {
    fmenu.hidden = !open;
    tab.setAttribute("aria-expanded", String(open));
    if (open) renderMenu();
  }
  if (tab) {
    tab.parentNode.style.position = "relative";
    tab.parentNode.classList.add("news-tabs");
    tab.parentNode.append(fmenu);
    // Picking a filter redraws the menu; without this the click reads as "outside" and closes it
    fmenu.addEventListener("click", function (e) { e.stopPropagation(); });
    tab.setAttribute("role", "button");
    tab.setAttribute("aria-haspopup", "true");
    tab.setAttribute("aria-expanded", "false");
    tabLabel();
    tab.addEventListener("click", function (e) {
      e.preventDefault();
      setMenu(fmenu.hidden);
    });
    document.addEventListener("click", function (e) { if (!tab.parentNode.contains(e.target)) setMenu(false); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !fmenu.hidden) { setMenu(false); tab.focus(); }
    });
  }

  /* ---- Intermountain West tab: one place for regional news, papers and dissertations ----
   * News: stories from the region's outlets, or with an author from the region (local.json, last 31 days;
   *       on the Archive page, every past one).
   * Papers, Dissertations: drawn by papers.js, on the News page only (they aren't archived news).
   * Links: News.html#intermountain-west, News.html#papers, News.html#dissertations */
  var locals = [], everyone = null, localOn = false, view = "news", localTab, localBar, fieldPick, papersBox;
  var VIEWS = [["news", "News"], ["papers", "Papers"], ["dissertations", "Dissertations"]];
  style.textContent +=
    ".news-local-tag{display:inline-block;margin:0 6px 0 0;padding:4px 12px;border:1px solid #1f6f7a;border-radius:999px;" +
    "background:#1f6f7a;color:#fff;font:700 .85rem/1.4 Arial,sans-serif}" +
    ".news-tabs{display:flex;flex-wrap:wrap;gap:8px}" +
    ".news-local-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:16px 0}" +
    ".news-local-bar[hidden]{display:none}" +
    ".news-local-bar button{padding:7px 14px;border:0;border-bottom:3px solid transparent;background:none;color:#28484d;font:700 .95rem Arial,sans-serif;cursor:pointer}" +
    ".news-local-bar button[aria-pressed=true]{border-bottom-color:#1f8794;color:#1f6f7a}";
  function localTag(i) {
    if (!i.local || !i.local.places) return null;
    var t = document.createElement("span"); // same badge wherever the regional author is in the list
    t.className = "news-local-tag";
    t.textContent = i.local.places.join(", ");
    t.title = "Intermountain West research";        // the tag's meaning, for hover and screen readers
    t.setAttribute("aria-label", "Intermountain West: " + t.textContent);
    return t;
  }
  function setupLocal() {
    if (!tab) return;
    if (isArchive) {
      locals = items.filter(function (i) { return i.local || i.region; });
      if (locals.length) buildLocal();
      return;
    }
    buildLocal();
    fetch("local.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : { items: [] }; })
      .then(function (f) {
        locals = f.items || [];
        if (localOn) { items = locals.slice(); fillFields(); show(); }
      }).catch(function () {});
    function follow() {
      var want = { "#intermountain-west": "news", "#papers": "papers", "#dissertations": "dissertations" }[location.hash];
      if (want) openLocal(want);
    }
    follow();
    window.addEventListener("hashchange", follow);
  }
  function buildLocal() {
    localTab = document.createElement("button");
    localTab.type = "button"; localTab.className = "news-tab"; localTab.textContent = "New from the Intermountain West";
    localTab.setAttribute("aria-pressed", "false");
    localTab.hidden = true; localTab.style.display = "none";   // kept only for its state; the main menu opens this view
    tab.after(localTab);
    localBar = document.createElement("div");
    localBar.className = "news-local-bar"; localBar.hidden = true;
    if (!isArchive) VIEWS.forEach(function (v) {
      var b = document.createElement("button");
      b.type = "button"; b.textContent = v[1]; b.dataset.view = v[0];
      b.addEventListener("click", function () { openLocal(v[0]); });
      localBar.append(b);
    });
    tab.parentNode.after(localBar);
    fieldPick = document.createElement("select"); // the field filter for regional news
    fieldPick.setAttribute("aria-label", "Field");
    fieldPick.addEventListener("change", function () { field = fieldPick.value; show(); });
    papersBox = document.createElement("div"); papersBox.hidden = true;
    pager.after(papersBox);
    sort.closest("p").append(" ", fieldPick);
    fieldPick.style.display = "none";
  }
  function fillFields() {
    fieldPick.textContent = "";
    fieldPick.append(new Option("All fields (" + items.length + ")", ""));
    FIELDS.forEach(function (f) {
      var n = items.filter(function (i) { return i.field === f; }).length;
      if (n) fieldPick.append(new Option(f + " (" + n + ")", f));
    });
  }
  function openLocal(v) {
    if (!localOn) { everyone = items; localOn = true; }
    items = locals.slice(); view = v; field = source = "";
    fillFields(); drawTabs(); show();
    if (v !== "news") loadPapers(v);
  }
  function closeLocal() { // back to every outlet's news
    items = everyone; localOn = false; view = "news"; field = source = "";
    if (/^#(intermountain-west|papers|dissertations)$/.test(location.hash)) history.replaceState(null, "", location.pathname);
    drawTabs(); show();
  }
  var tabWasCurrent;
  function drawTabs() {
    if (tabWasCurrent === undefined) tabWasCurrent = tab.getAttribute("aria-current");
    if (tabWasCurrent) { if (localOn) tab.removeAttribute("aria-current"); else tab.setAttribute("aria-current", tabWasCurrent); }
    tabLabel(); setMenu(false);
    localTab.setAttribute("aria-pressed", String(localOn));
    if (!isArchive) {                               // the main menu marks whichever of the two is open
      var mNews = document.querySelector('#primary-menu a[href="News.html"]'),
          mLocal = document.querySelector('#primary-menu a[href="News.html#intermountain-west"]');
      if (mNews && mLocal) {
        if (localOn) { mNews.removeAttribute("aria-current"); mLocal.setAttribute("aria-current", "page"); }
        else { mLocal.removeAttribute("aria-current"); mNews.setAttribute("aria-current", "page"); }
      }
    }
    localBar.hidden = !localOn || isArchive;
    var h1 = document.querySelector("main h1");     // the heading says which section is open
    if (h1) h1.textContent = isArchive ? (localOn ? "Archive: Intermountain West" : "Archive")
                                       : (localOn ? "New from the Intermountain West" : "Science News");
    tab.style.display = localOn && !isArchive ? "none" : "";   // regional news has its own field filter
    localBar.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.view === view)); });
    var news = view === "news";
    [sort.closest("p"), box, status, list, pager].forEach(function (e) {
      if (e) e.style.display = news ? "" : "none";
    });
    var tracker = document.getElementById("analytics");   // the topic tracker belongs to Science News only
    if (tracker) tracker.style.display = localOn ? "none" : "";
    fieldPick.style.display = localOn && !isArchive ? "" : "none";
    papersBox.hidden = news;
  }
  var papersScript;
  function loadPapers(v) {
    if (!papersScript) papersScript = new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = "papers.js"; s.onload = ok; s.onerror = no;
      document.head.append(s);
    });
    papersScript.then(function () { if (view === v) window.BBPapers.show(papersBox, v); })
      .catch(function () { papersScript = null; papersBox.textContent = "Papers couldn't load. Try refreshing the page."; });
  }

  /* ---- Search: matches words in the story summaries (all words must appear) ---- */
  var terms = [], searchTimer;
  var box = document.createElement("input");
  box.type = "search"; box.className = "news-search"; box.autocomplete = "off";
  box.placeholder = "Search summaries"; box.setAttribute("aria-label", "Search story summaries");
  list.before(box);
  box.addEventListener("input", function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      terms = box.value.toLowerCase().split(/\s+/).filter(Boolean);
      show();
    }, 150);
  });
  function found(i) {
    var s = (i.summary || "").toLowerCase();
    return terms.every(function (t) { return s.indexOf(t) !== -1; });
  }

  var limit = 10; // 0 means all
  var pager = document.createElement("div");
  pager.className = "news-show";
  pager.setAttribute("role", "group");
  pager.setAttribute("aria-label", "How many stories to show");
  [[10, "Top 10"], [25, "Top 25"], [0, "Show all"]].forEach(function (o) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "news-tab"; b.textContent = o[1];
    b.setAttribute("aria-pressed", String(o[0] === limit));
    b.addEventListener("click", function () {
      limit = o[0];
      Array.prototype.forEach.call(pager.children, function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      show();
    });
    pager.append(b);
  });
  list.after(pager);

  // The colored category tag, on stories, papers and dissertations alike
  function fieldTag(name) {
    var tag = document.createElement("span"), col = FIELD_COLORS[name] || FIELD_COLORS.Other;
    tag.className = "news-field-tag"; tag.textContent = name;
    tag.style.background = col[0]; tag.style.borderColor = col[1]; tag.style.color = col[2];
    return tag;
  }

  // A summary as the feed supplied it, with any hyperlinks the feed put inside it kept (some sources
  // require that). Links are found by their text, in order; one that can't be placed is added at the end.
  function link(text, href) {
    var a = document.createElement("a");
    a.href = href; a.textContent = text; a.target = "_blank"; a.rel = "noopener";
    return a;
  }
  function summaryText(p, i) {
    var t = i.summary || "", at = 0, left = [];
    if (!i.links || !i.links.length) { p.textContent = t; return; }
    i.links.forEach(function (l) {
      var k = t.indexOf(l[0], at);
      if (k < 0 || !/^https:\/\//.test(l[1])) { left.push(l); return; }
      p.append(t.slice(at, k), link(l[0], l[1])); at = k + l[0].length;
    });
    p.append(t.slice(at));
    left.forEach(function (l) { if (/^https:\/\//.test(l[1])) p.append(" ", link(l[0], l[1])); });
  }
  // The credit a source requires beside its summary (built by enforce_permissions.py from science_sources.py):
  // byline, source name, licence with a link to it, and any line linking back to the original.
  function credit(meta, i) {
    var c = i.credit, parts = [];
    if (c.by) parts.push(c.by);
    if (!c.by || c.by.indexOf(c.t) < 0) parts.push(c.cl ? link(c.t, i.link) : c.t);
    if (c.origin) parts.push(link(c.origin, i.link));
    if (c.cta) parts.push(link(c.cta, i.link));
    if (c.lic) { var l = link(c.lic[0], c.lic[1]); l.rel = "license noopener"; parts.push(l); }
    var span = document.createElement("span");
    span.className = "news-credit";
    parts.forEach(function (x, k) { if (k) span.append(" \u00B7 "); span.append(x); });
    meta.append(span);
  }

  // Draws one story. Used by the main list and by the topic tracker, so both look exactly the same.
  // ctx says which list the story is in, so the comments panel opens under the one that was clicked.
  function renderStory(i, ctx) {
    var li = document.createElement("li"), a = document.createElement("a");
    var n = document.createElement("span"), p = document.createElement("p"), meta = document.createElement("small");
    a.href = i.link; a.textContent = i.title; var track = i.track !== false;
    if (track) { a.target = "_blank"; a.rel = "noopener"; }
    function label() {
      var v = clicks[i.link] || 0;
      n.textContent = COUNTER && track ? v + (v === 1 ? " view" : " views") : "";
    }
    function count(e) {
      if (!COUNTER || !track || e.button > 1 || counted(i.link)) return;
      navigator.sendBeacon(COUNTER, i.link);
      clicks[i.link] = (clicks[i.link] || 0) + 1; label();
    }
    a.addEventListener("click", count); a.addEventListener("auxclick", count);
    label(); summaryText(p, i);
    // Layout: outlet and date / title / summary / one bottom row: tags and paper link left, views and comments right
    var top = document.createElement("div"), tags = document.createElement("div"), foot = document.createElement("div");
    top.className = "news-top"; tags.className = "news-tags"; foot.className = "news-foot";
    if (i.summary && i.credit) credit(top, i); else top.append(i.source);
    var when = new Date(i.time * 1000), opts = { timeZone: "America/Denver", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
    if (when.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    top.append(" \u00B7 " + when.toLocaleString("en-US", opts));
    a.className = "news-title";
    var lt = localTag(i);
    if (lt) tags.append(lt);
    if (i.field) tags.append(fieldTag(i.field));
    var left = document.createElement("span"), right = document.createElement("span");
    left.className = "news-foot-l"; right.className = "news-foot-r";
    if (/^10\.\d{4,9}\/\S+$/.test(i.doi || "")) {   // the research paper behind the story
      var d = document.createElement("a");
      d.href = "https://doi.org/" + encodeURIComponent(i.doi).replace(/%2F/gi, "/");
      d.target = "_blank"; d.rel = "noopener"; d.className = "news-doi"; d.textContent = "Paper";
      d.title = "DOI " + i.doi;
      left.append(d);
      if (i.author) left.append(" \u00B7 First author: " + i.author);
    }
    var c = document.createElement("button");
    var isOpen = openLink === i.link && openCtx === ctx;
    c.type = "button"; c.className = "news-comments-btn";
    var nc = comments[i.link] || 0;
    c.textContent = isOpen ? "Hide comments" : nc ? "Comments (" + nc + ")" : "Comments";
    c.setAttribute("aria-expanded", String(isOpen));
    c.addEventListener("click", function () { toggleComments(i.link, ctx); });
    if (focusLink === i.link && ctx === openCtx) toFocus = c;
    n.className = "news-views";
    right.append(n, c);
    if (left.childNodes.length) { var paper = document.createElement("span"); paper.className = "news-paper"; paper.append.apply(paper, Array.prototype.slice.call(left.childNodes)); tags.append(paper); }
    foot.append(tags, right);
    var text = document.createElement("div");
    text.append(top, a, p, foot);
    if (isOpen) { text.append(panel); panelShown = true; }
    if (i.image) {
      var img = document.createElement("img");
      img.src = i.image; img.alt = ""; img.loading = "lazy";
      img.onerror = function () { img.remove(); };
      li.append(img);
    }
    li.append(text);
    return li;
  }

  function show() {
    var by = sort.value;
    items.sort(function (a, b) {
      if (by === "title") return a.title.localeCompare(b.title);
      if (by === "clicks") return (clicks[b.link] || 0) - (clicks[a.link] || 0) || b.time - a.time;
      if (by === "comments") return (comments[b.link] || 0) - (comments[a.link] || 0) || b.time - a.time;
      if (by === "doi") return (hasDoi(b) - hasDoi(a)) || b.time - a.time;
      return b.time - a.time;
    });
    list.textContent = "";
    panelShown = false; toFocus = null;
    var shown = items.filter(function (i) { return matches(i, field, source) && found(i); });
    shown.slice(0, limit || shown.length).forEach(function (i) { list.append(renderStory(i, "main")); });
    window.BBNews.hooks.forEach(function (f) { try { f(); } catch (err) {} }); // other lists on the page (topic tracker) redraw too
    if (openLink && !panelShown) { openLink = null; panel.textContent = ""; }
    if (toFocus) toFocus.focus({ preventScroll: true });
    focusLink = null;
    status.textContent = shown.length ? (terms.length ? shown.length + (shown.length === 1 ? " story matches" : " stories match") + " your search." : "") : terms.length || field || source ? "No stories match your search or filters." : isArchive ? "No past stories yet." : localOn ? "No Intermountain West stories yet." : "No stories yet today. Check back soon.";
  }
  sort.addEventListener("change", show);

  var isArchive = list.dataset.page === "archive";
  function load(file) {
    return fetch(file, { cache: "no-cache" }).then(function (r) {
      if (r.status === 404 && file === "archive.json") return { items: [] };
      if (!r.ok) throw new Error(r.status);
      return r.json();
    });
  }
  Promise.all((isArchive ? ["archive.json", "news.json"] : ["news.json"]).map(load))
    .then(function (files) {
      var today = day(new Date()), seen = {};
      files.forEach(function (f) {
        f.items.forEach(function (i) {
          var past = day(new Date(i.time * 1000)) < today;
          if (past === isArchive && !seen[i.link]) { seen[i.link] = true; items.push(i); }
        });
      });
      show();
      setupLocal();
      fetch("comments.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : {}; })
        .then(function (c) { comments = c; show(); }).catch(function () {});
      if (COUNTER) fetch(COUNTER).then(function (r) { return r.json(); })
        .then(function (c) { clicks = c; show(); }).catch(function () {});
    })
    .catch(function () { status.textContent = "Headlines couldn't load. Try refreshing the page."; });
})();
