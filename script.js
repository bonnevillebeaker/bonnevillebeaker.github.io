/* script.js — The Bonneville Beaker
 * Loading screen + mobile menu + sticky header.
 */

/* -------- Loading screen behavior --------
 * "session" -> show once per browser session (default)
 * "always"  -> show on every page load
 * "home"    -> show only on the Home page
 */
var SPLASH_MODE = "session";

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

/* ================= News menu link =================
 * Adds "News" to the menu on pages that don't already have it. */
(function () {
  var menu = document.getElementById("primary-menu");
  if (!menu || menu.querySelector('a[href="News.html"]')) return;
  var li = document.createElement("li"), a = document.createElement("a");
  a.href = "News.html"; a.textContent = "News"; li.append(a);
  var archive = menu.querySelector('a[href="Archive.html"]');
  menu.insertBefore(li, archive ? archive.parentNode : null);
})();

/* ================= News page ================= */
(function () {
  var COUNTER = "https://script.google.com/macros/s/AKfycby1FcYyimVdXKT59fjHO2b-3XTVVe5m9C2h0Qg5BQgP6o9mxoKdgskKyb3KJr7aTZ_JpQ/exec"; // Google Apps Script web app
  var list = document.getElementById("news-list"), status = document.getElementById("news-status");
  var sort = document.getElementById("news-sort");
  if (!list) return; // only runs on News.html
  var items = [], clicks = {};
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

  function show() {
    var by = sort.value;
    items.sort(function (a, b) {
      if (by === "title") return a.title.localeCompare(b.title);
      if (by === "clicks") return (clicks[b.link] || 0) - (clicks[a.link] || 0) || b.time - a.time;
      return b.time - a.time;
    });
    list.textContent = "";
    items.slice(0, limit || items.length).forEach(function (i) {
      var li = document.createElement("li"), a = document.createElement("a");
      var n = document.createElement("span"), p = document.createElement("p"), meta = document.createElement("small");
      a.href = i.link; a.textContent = i.title; var track = i.track !== false;
      if (track) { a.target = "_blank"; a.rel = "noopener"; }
      function label() {
        var v = clicks[i.link] || 0;
        n.textContent = COUNTER && track ? "(" + v + (v === 1 ? " view)" : " views)") : "";
      }
      function count(e) {
        if (!COUNTER || !track || e.button > 1 || counted(i.link)) return;
        navigator.sendBeacon(COUNTER, i.link);
        clicks[i.link] = (clicks[i.link] || 0) + 1; label();
      }
      a.addEventListener("click", count); a.addEventListener("auxclick", count);
      label(); p.textContent = i.summary; meta.textContent = i.source + " · Released " + new Date(i.time * 1000).toLocaleString("en-US", { timeZone: "America/Denver", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
      var text = document.createElement("div");
      text.append(a, n, p, meta);
      if (i.image) {
        var img = document.createElement("img");
        img.src = i.image; img.alt = ""; img.loading = "lazy";
        img.onerror = function () { img.remove(); };
        li.append(img);
      }
      li.append(text); list.append(li);
    });
    status.textContent = items.length ? "" : isArchive ? "No past stories yet." : "No stories yet today. Check back soon.";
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
      if (COUNTER) fetch(COUNTER).then(function (r) { return r.json(); })
        .then(function (c) { clicks = c; show(); }).catch(function () {});
    })
    .catch(function () { status.textContent = "Headlines couldn't load. Try refreshing the page."; });
})();
