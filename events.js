/* events.js — The Bonneville Beaker
 * Reads a PUBLIC Google Calendar through the Calendar API and draws it as a
 * month grid (wider screens) and an agenda list (phones).
 *
 * SETUP: fill in the two values below. See the notes at the bottom of this file.
 */
var CAL_CONFIG = {
  calendarId: "85028f5f31fa17ae1b6307a786f1651483b2b578ef5222a55e4b7d769bb8864d@group.calendar.google.com",
  apiKey: "AIzaSyAzZJ0zXtQ4EiMOPTu7aMq2RhCfaeyz50o",
  timeZone: "America/Denver"   // times are always shown in this zone, for every visitor
};

(function () {
  "use strict";

  var TZ = CAL_CONFIG.timeZone;
  var DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  var elGrid = document.getElementById("cal-grid");
  var elList = document.getElementById("cal-list");
  var elTitle = document.getElementById("cal-title");
  var elStatus = document.getElementById("cal-status");
  var elNote = document.getElementById("cal-note");
  var dlg = document.getElementById("cal-dialog");
  var dlgBody = document.getElementById("cal-dialog-body");
  if (!elGrid || !elList) return;

  var configured =
    CAL_CONFIG.apiKey.indexOf("YOUR_") !== 0 &&
    CAL_CONFIG.calendarId.indexOf("YOUR_") !== 0;

  /* ---------- date helpers (everything is keyed as "YYYY-MM-DD" in TZ) ---------- */
  var keyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  function dayKey(date) { return keyFmt.format(date); }
  function keyToDate(k) { return new Date(k + "T00:00:00Z"); }
  function addDays(k, n) { var d = keyToDate(k); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmtDay(k, opts) {
    opts = opts || {}; opts.timeZone = "UTC";
    return keyToDate(k).toLocaleDateString("en-US", opts);
  }
  function fmtTime(iso) {
    return new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" })
      .replace(":00", "");
  }
  function tzName(iso) {
    var parts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "short" }).formatToParts(new Date(iso));
    for (var i = 0; i < parts.length; i++) if (parts[i].type === "timeZoneName") return parts[i].value;
    return "";
  }

  var todayKey = dayKey(new Date());
  var view = { y: +todayKey.slice(0, 4), m: +todayKey.slice(5, 7) };   // m is 1-12
  var cache = {};
  var token = 0;

  /* ---------- turn raw API items into simple event objects ---------- */
  function normalize(item) {
    if (!item || item.status === "cancelled" || !item.start) return null;
    var ev = {
      id: item.id,
      title: item.summary || "Untitled event",
      description: item.description || "",
      location: item.location || "",
      link: item.htmlLink || "",
      allDay: !!item.start.date
    };
    if (ev.allDay) {
      ev.startKey = item.start.date;
      ev.endKey = addDays(item.end && item.end.date ? item.end.date : addDays(item.start.date, 1), -1);
      if (ev.endKey < ev.startKey) ev.endKey = ev.startKey;
    } else {
      ev.startISO = item.start.dateTime;
      ev.endISO = (item.end && item.end.dateTime) || item.start.dateTime;
      ev.startKey = dayKey(new Date(ev.startISO));
      // an event ending exactly at midnight belongs to the previous day
      ev.endKey = dayKey(new Date(new Date(ev.endISO).getTime() - 60000));
      if (ev.endKey < ev.startKey) ev.endKey = ev.startKey;
    }
    return ev;
  }

  function byDay(events) {
    var map = {};
    events.forEach(function (ev) {
      var k = ev.startKey, n = 0;
      while (k <= ev.endKey && n < 62) {
        (map[k] = map[k] || []).push(ev);
        k = addDays(k, 1); n++;
      }
    });
    Object.keys(map).forEach(function (k) {
      map[k].sort(function (a, b) {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        return (a.startISO || "").localeCompare(b.startISO || "");
      });
    });
    return map;
  }

  /* ---------- fetch one month (plus the grid's spill-over days) ---------- */
  function gridRange() {
    var first = view.y + "-" + pad(view.m) + "-01";
    var lead = keyToDate(first).getUTCDay();
    var start = addDays(first, -lead);
    var last = addDays(addDays(first.slice(0, 8) + "01", 0), 0);
    var next = view.m === 12 ? (view.y + 1) + "-01-01" : view.y + "-" + pad(view.m + 1) + "-01";
    var end = addDays(next, (7 - keyToDate(next).getUTCDay()) % 7);   // through the Saturday that closes the grid
    return { first: first, start: start, end: end };
  }

  function load(range) {
    var ck = view.y + "-" + view.m;
    if (cache[ck]) return Promise.resolve(cache[ck]);
    var url = "https://www.googleapis.com/calendar/v3/calendars/" +
      encodeURIComponent(CAL_CONFIG.calendarId) + "/events" +
      "?key=" + encodeURIComponent(CAL_CONFIG.apiKey) +
      "&singleEvents=true&orderBy=startTime&maxResults=250" +
      "&timeZone=" + encodeURIComponent(TZ) +
      "&timeMin=" + encodeURIComponent(addDays(range.start, -1) + "T00:00:00Z") +
      "&timeMax=" + encodeURIComponent(addDays(range.end, 2) + "T00:00:00Z") +
      "&fields=" + encodeURIComponent("items(id,status,summary,description,location,htmlLink,start,end)");
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error("Calendar request failed (" + r.status + ")");
      return r.json();
    }).then(function (data) {
      var events = (data.items || []).map(normalize).filter(Boolean);
      cache[ck] = events;
      return events;
    });
  }

  /* ---------- small DOM helper ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function timeLabel(ev) {
    return ev.allDay ? "All day" : fmtTime(ev.startISO);
  }

  /* ---------- render ---------- */
  function render(events, range) {
    var days = byDay(events);
    var monthStart = range.first;
    var monthEnd = addDays(view.m === 12 ? (view.y + 1) + "-01-01" : view.y + "-" + pad(view.m + 1) + "-01", -1);

    elTitle.textContent = fmtDay(monthStart, { month: "long", year: "numeric" });

    /* Month grid */
    elGrid.textContent = "";
    DOW.forEach(function (d) { elGrid.appendChild(el("div", "cal-dow", d)); });
    for (var k = range.start; k <= range.end; k = addDays(k, 1)) {
      var cell = el("div", "cal-day");
      if (k < monthStart || k > monthEnd) cell.classList.add("is-outside");
      if (k === todayKey) cell.classList.add("is-today");
      var num = el("span", "cal-num", String(+k.slice(8)));
      cell.appendChild(num);

      var list = days[k] || [];
      list.slice(0, 3).forEach(function (ev) { cell.appendChild(chip(ev)); });
      if (list.length > 3) {
        var more = el("button", "cal-more", "+" + (list.length - 3) + " more");
        more.type = "button";
        more.addEventListener("click", (function (l) { return function () { openDialog(l); }; })(list));
        cell.appendChild(more);
      }
      elGrid.appendChild(cell);
    }

    /* Agenda list (this month only) */
    elList.textContent = "";
    var any = false;
    for (var d = monthStart; d <= monthEnd; d = addDays(d, 1)) {
      var dayEvents = days[d];
      if (!dayEvents) continue;
      any = true;
      var row = el("li", "cal-row" + (d === todayKey ? " is-today" : ""));
      var dateBox = el("div", "cal-row-date");
      dateBox.appendChild(el("span", null, fmtDay(d, { weekday: "short" })));
      dateBox.appendChild(el("b", null, String(+d.slice(8))));
      var evBox = el("div", "cal-row-events");
      dayEvents.forEach(function (ev) {
        var b = el("button", "cal-item");
        b.type = "button";
        b.appendChild(el("strong", null, ev.title));
        b.appendChild(el("small", null, timeLabel(ev) + (ev.location ? " · " + ev.location : "")));
        b.addEventListener("click", function () { openDialog([ev]); });
        evBox.appendChild(b);
      });
      row.appendChild(dateBox);
      row.appendChild(evBox);
      elList.appendChild(row);
    }
    if (!any && configured) {
      var empty = el("li", "cal-empty", "No events scheduled this month. Check back soon, or try the next month.");
      elList.appendChild(empty);
    }
  }

  function chip(ev) {
    var b = el("button", "cal-chip" + (ev.allDay ? " is-allday" : ""));
    b.type = "button";
    b.title = ev.title;
    if (!ev.allDay) b.appendChild(el("span", "cal-chip-time", fmtTime(ev.startISO)));
    b.appendChild(document.createTextNode(ev.title));
    b.setAttribute("aria-label", ev.title + ", " + fmtDay(ev.startKey, { month: "long", day: "numeric" }) + ", " + timeLabel(ev));
    b.addEventListener("click", function () { openDialog([ev]); });
    return b;
  }

  /* ---------- event details dialog ---------- */
  function whenText(ev) {
    var long = { weekday: "long", month: "long", day: "numeric" };
    if (ev.allDay) {
      if (ev.startKey === ev.endKey) return fmtDay(ev.startKey, long);
      return fmtDay(ev.startKey, { month: "long", day: "numeric" }) + " – " + fmtDay(ev.endKey, { month: "long", day: "numeric" });
    }
    var t = fmtTime(ev.startISO);
    if (ev.endISO !== ev.startISO) t += " – " + fmtTime(ev.endISO);
    t += " " + tzName(ev.startISO);
    if (ev.startKey !== ev.endKey) {
      return fmtDay(ev.startKey, { month: "long", day: "numeric" }) + " – " + fmtDay(ev.endKey, { month: "long", day: "numeric" }) + " · " + t;
    }
    return fmtDay(ev.startKey, long) + " · " + t;
  }

  /* Google descriptions can contain HTML. Reduce to plain text, then make http(s) links. */
  function descriptionNode(raw) {
    var doc = new DOMParser().parseFromString(raw, "text/html");
    doc.querySelectorAll("br").forEach(function (b) { b.replaceWith("\n"); });
    doc.querySelectorAll("p,div,li,h1,h2,h3,h4,ul,ol").forEach(function (n) { n.append("\n"); });
    var text = (doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
    var box = el("p", "cal-ev-desc");
    text.split(/(https?:\/\/[^\s<>"]+)/g).forEach(function (part) {
      if (/^https?:\/\//.test(part)) {
        var a = el("a", null, part);
        a.href = part; a.target = "_blank"; a.rel = "noopener noreferrer";
        box.appendChild(a);
      } else if (part) {
        box.appendChild(document.createTextNode(part));
      }
    });
    return box;
  }

  function locationNode(loc) {
    var p = el("p", "cal-ev-where");
    var a = el("a", null, loc);
    a.href = /^https?:\/\/\S+$/.test(loc)
      ? loc
      : "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(loc);
    a.target = "_blank"; a.rel = "noopener noreferrer";
    p.appendChild(a);
    return p;
  }

  function openDialog(list) {
    dlgBody.textContent = "";
    list.forEach(function (ev) {
      var art = el("article", "cal-ev");
      art.appendChild(el("h3", null, ev.title));
      art.appendChild(el("p", "cal-ev-when", whenText(ev)));
      if (ev.location) art.appendChild(locationNode(ev.location));
      if (ev.description) art.appendChild(descriptionNode(ev.description));
      if (ev.link) {
        var a = el("a", "cal-ev-link", "View in Google Calendar");
        a.href = ev.link; a.target = "_blank"; a.rel = "noopener noreferrer";
        art.appendChild(a);
      }
      dlgBody.appendChild(art);
    });
    dlgBody.scrollTop = 0;
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
  }

  document.getElementById("cal-dialog-close").addEventListener("click", function () { dlg.close(); });
  dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });   // click outside to close

  /* ---------- navigation ---------- */
  function go(deltaMonths) {
    var m = view.m + deltaMonths, y = view.y;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    view = { y: y, m: m };
    refresh();
  }
  document.getElementById("cal-prev").addEventListener("click", function () { go(-1); });
  document.getElementById("cal-next").addEventListener("click", function () { go(1); });
  document.getElementById("cal-today").addEventListener("click", function () {
    view = { y: +todayKey.slice(0, 4), m: +todayKey.slice(5, 7) };
    refresh();
  });

  function setStatus(msg, isError) {
    elStatus.className = "cal-status" + (isError ? " is-error" : "");
    elStatus.textContent = msg || "";
  }

  function refresh() {
    var range = gridRange();
    var mine = ++token;
    render([], range);                       // draw the empty month right away
    if (!configured) {
      setStatus("The calendar isn't connected yet. Add the Calendar ID and API key in events.js.", true);
      return;
    }
    setStatus("Loading events…");
    load(range).then(function (events) {
      if (mine !== token) return;            // user already moved to another month
      setStatus("");
      render(events, range);
    }).catch(function () {
      if (mine !== token) return;
      setStatus("Couldn't load events right now. Refresh the page to try again.", true);
    });
  }

  /* ---------- footer links ---------- */
  (function () {
    var id = CAL_CONFIG.calendarId;
    var add = document.getElementById("cal-add");
    var ics = document.getElementById("cal-ics");
    if (configured) {
      add.href = "https://calendar.google.com/calendar/u/0?cid=" + btoa(id).replace(/=+$/, "");
      ics.href = "https://calendar.google.com/calendar/ical/" + encodeURIComponent(id) + "/public/basic.ics";
    } else {
      add.parentNode.hidden = true;
    }
    elNote.textContent = "Times shown in " + (TZ === "America/Denver" ? "Mountain Time" : TZ) + ".";
  })();

  refresh();
})();

/* ============================================================
   SETUP NOTES

   1. Calendar ID
      Google Calendar > the "Beaker Public Events" calendar > Settings >
      Integrate calendar > Calendar ID. Paste it into calendarId above.

   2. API key (free)
      console.cloud.google.com > create a project > APIs & Services >
      Library > enable "Google Calendar API" > Credentials > Create
      credentials > API key.

   3. Lock the key down (important, this key is visible in page source)
      Edit the key and set:
        - Application restrictions: Websites, then add your site's address(es),
          for example  https://yourdomain.com/*
        - API restrictions: Restrict key > Google Calendar API only.
      With those two restrictions the key can only read public calendars from
      your website, which is exactly what visitors can already see.

   4. The calendar must be public: Settings > Access permissions >
      "Make available to public" > "See all event details".
   ============================================================ */
