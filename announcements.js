/* ============================================================
   The Bonneville Beaker — announcements pop-out
   Adds a tab on the right edge of every page that slides out a panel.
   The panel's content is loaded from announcements.html.
   Loaded on every page by one line at the bottom of script.js:
     var a=document.createElement("script");a.src="announcements.js";document.body.appendChild(a);
   ============================================================ */
(function () {
  return; /* TEMPORARILY DISABLED: delete this line to turn announcements back on */
  var SRC = "announcements.html";
  var SEEN_KEY = "bb-announcements-seen";

  function hash(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    return String(h);
  }

  function init() {
    if (document.querySelector(".ann")) return;   /* never add it twice */
    var wrap = document.createElement("aside");
    wrap.className = "ann";
    wrap.setAttribute("aria-label", "Announcements");
    wrap.hidden = true; /* stays hidden until content loads */
    wrap.innerHTML =
      '<button class="ann-tab" type="button" aria-expanded="false" aria-controls="ann-panel">' +
        '<span class="ann-dot" hidden></span>Announcements' +
      '</button>' +
      '<div class="ann-panel" id="ann-panel" role="region" aria-label="Announcements">' +
        '<div class="ann-head"><span>Announcements</span>' +
          '<button class="ann-close" type="button" aria-label="Close announcements">&times;</button></div>' +
        '<div class="ann-body" id="ann-body"></div>' +
      '</div>';
    document.body.appendChild(wrap);

    var tab = wrap.querySelector(".ann-tab");
    var dot = wrap.querySelector(".ann-dot");
    var close = wrap.querySelector(".ann-close");
    var body = wrap.querySelector("#ann-body");
    var contentHash = "";

    function setOpen(open) {
      wrap.classList.toggle("is-open", open);
      tab.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        dot.hidden = true;
        try { localStorage.setItem(SEEN_KEY, contentHash); } catch (e) {}
      }
    }

    tab.addEventListener("click", function () { setOpen(!wrap.classList.contains("is-open")); });
    close.addEventListener("click", function () { setOpen(false); tab.focus(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && wrap.classList.contains("is-open")) { setOpen(false); tab.focus(); }
    });

    fetch(SRC, { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(function (html) {
        /* strip comments so an "empty" file really counts as empty */
        var content = html.replace(/<!--[\s\S]*?-->/g, "").trim();
        if (!content) return;
        body.innerHTML = content;
        contentHash = hash(content);
        var seen = null;
        try { seen = localStorage.getItem(SEEN_KEY); } catch (e) {}
        dot.hidden = (seen === contentHash);   /* gold dot until opened once */
        wrap.hidden = false;
      })
      .catch(function () { /* no announcements file or offline: show nothing */ });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
