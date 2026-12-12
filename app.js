// Gurobi tokens: who uses them now and in the past 7 days (live.json), plus an optional
// one-click booking post (data.json for links and bookings). Names are inserted with textContent only.
(function () {
  "use strict";

  var REFRESH_MS = 60 * 1000;
  var DAY = 24 * 3600 * 1000;
  var data = null, live = null;
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "text") node.textContent = v;
      else if (k === "class") node.className = v;
      else if (k === "href") { if (/^https:\/\//.test(v)) node.setAttribute("href", v); }
      else node.setAttribute(k, v);
    });
    (children || []).forEach(function (c) {
      if (c) node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

  function dur(ms) {
    var mins = Math.max(0, Math.round(ms / 60000));
    if (mins < 60) return mins + " min";
    var h = Math.floor(mins / 60), m = mins % 60;
    return h < 24 ? h + " h" + (m ? " " + m + " min" : "") : Math.floor(h / 24) + " d " + (h % 24) + " h";
  }

  function hm(t) { return new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }); }
  function dayName(t) {
    var d = new Date(t);
    return d.toLocaleDateString(undefined, { weekday: "short" }) + " " + d.getDate();
  }
  function stamp(t) { return dayName(t) + ", " + hm(t); }
  function hours(ms) { var h = ms / 3600000; return h < 10 ? h.toFixed(1) : String(Math.round(h)); }

  function capacity() { return (live && live.ok && live.capacity) || (data && data.capacity) || 3; }

  // ---------------------------------------------------------------- now

  function liveState() {
    if (!live) return "missing";
    if ((Date.now() - new Date(live.checked_at).getTime()) / 60000 > (live.stale_minutes || 45)) return "stale";
    return live.ok ? "ok" : "error";
  }

  // Start time of each user's open session, from the recorder history.
  function openSince() {
    var out = {};
    ((live && live.history && live.history.sessions) || []).forEach(function (s) {
      if (s.end === null) out[s.user.toLowerCase()] = Math.min(out[s.user.toLowerCase()] || Infinity, new Date(s.start).getTime());
    });
    return out;
  }

  function renderNow() {
    var cap = capacity(), st = liveState(), note = $("now-note"), list = $("holders");
    document.querySelectorAll("[data-cap]").forEach(function (n) { n.textContent = cap; });
    list.textContent = "";
    var used = st === "ok" ? live.in_use : null;
    $("in-use").textContent = used === null ? "?" : used;
    var pips = $("pips");
    pips.textContent = "";
    for (var i = 0; i < Math.max(cap, used || 0); i++) {
      pips.appendChild(el("span", { class: "pip" + (used !== null && i < used ? (i >= cap ? " over" : " on") : "") }));
    }
    note.className = "small";
    if (st === "missing") { note.textContent = "No data yet."; note.classList.add("muted"); }
    else if (st === "error") { note.textContent = "Token server not reachable."; note.classList.add("warn-text"); }
    else if (st === "stale") { note.textContent = "No update since " + stamp(live.checked_at) + "."; note.classList.add("warn-text"); }
    else if (used >= cap) { note.textContent = "All tokens in use."; note.classList.add("warn-text"); }
    else { note.textContent = plural(cap - used, "token") + " free."; note.classList.add("good-text"); }

    if (st === "ok") {
      var since = openSince();
      (live.users || []).forEach(function (u) {
        var t = since[u.user.toLowerCase()];
        list.appendChild(el("li", { class: "row" }, [
          el("span", { class: "who", text: u.user }),
          el("span", { class: "muted", text: plural(u.tokens, "token") + (t ? " · since " + hm(t) + " (" + dur(Date.now() - t) + ")" : "") })
        ]));
      });
    }
    document.title = (used === null ? "?" : used) + "/" + cap + " in use · Gurobi tokens";
  }

  // ---------------------------------------------------------------- past 7 days

  // Step function of tokens in use: [{t0, t1, n}] over [from, to], from the sessions.
  function steps(sessions, from, to, coverEnd) {
    var ev = [];
    sessions.forEach(function (s) {
      var a = Math.max(from, new Date(s.start).getTime());
      var b = Math.min(to, s.end === null ? coverEnd : new Date(s.end).getTime());
      if (b > a) { ev.push([a, s.tokens]); ev.push([b, -s.tokens]); }
    });
    ev.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; });
    var out = [], n = 0, t = from;
    ev.forEach(function (e) {
      if (e[0] > t && n > 0) out.push({ t0: t, t1: e[0], n: n });
      t = Math.max(t, e[0]);
      n += e[1];
    });
    return out;
  }

  // Spans with no data: before recording began, the gaps, and after the last check if it is old.
  function noData(h, from, now) {
    var out = [], since = h.since ? new Date(h.since).getTime() : now, until = h.until ? new Date(h.until).getTime() : now;
    if (since > from) out.push([from, since]);
    (h.gaps || []).forEach(function (g) { out.push([new Date(g.start).getTime(), new Date(g.end).getTime()]); });
    if (now - until > 10 * 60000) out.push([until, now]);
    return out;
  }

  function renderWeek() {
    var h = live && live.history;
    $("week").hidden = !h;
    $("week-empty").hidden = !!h;
    if (!h) return;
    var now = Date.now(), cap = capacity(), from = now - 7 * DAY;
    var until = h.until ? new Date(h.until).getTime() : now;
    var coverEnd = now - until > 10 * 60000 ? until : now;
    var segs = steps(h.sessions, from, now, coverEnd), gaps = noData(h, from, now);

    var th = 0, full = 0, peak = 0, person = {};
    segs.forEach(function (s) {
      th += s.n * (s.t1 - s.t0);
      if (s.n >= cap) full += s.t1 - s.t0;
      peak = Math.max(peak, s.n);
    });
    h.sessions.forEach(function (s) {
      var a = Math.max(from, new Date(s.start).getTime()), b = Math.min(now, s.end === null ? coverEnd : new Date(s.end).getTime());
      if (b > a) person[s.user] = (person[s.user] || 0) + s.tokens * (b - a);
    });
    $("st-th").textContent = hours(th);
    $("st-full").textContent = full ? dur(full) : "0 h";
    $("st-peak").textContent = String(peak);

    // One row per day, today on top; each bar spans 00:00-24:00 local time.
    var tl = $("timeline");
    tl.textContent = "";
    var axis = el("div", { class: "tl-row tl-axis" }, [el("span")]);
    var ticks = el("div", { class: "tl-ticks" });
    ["0", "6", "12", "18", "24"].forEach(function (t) { ticks.appendChild(el("span", { text: t })); });
    axis.appendChild(ticks);
    tl.appendChild(axis);
    var today = new Date(); today.setHours(0, 0, 0, 0);
    for (var d = 0; d < 7; d++) {
      var day0 = new Date(today); day0.setDate(today.getDate() - d);
      var a = day0.getTime(), day1 = new Date(day0); day1.setDate(day0.getDate() + 1);
      var b = day1.getTime(), span = b - a;
      var bar = el("div", { class: "tl-bar" });
      function place(cls, t0, t1, title) {
        var x0 = Math.max(a, t0), x1 = Math.min(b, t1);
        if (x1 <= x0) return;
        var seg = el("i", { class: cls, title: title });
        seg.style.left = (100 * (x0 - a) / span) + "%";
        seg.style.width = (100 * (x1 - x0) / span) + "%";
        bar.appendChild(seg);
      }
      gaps.forEach(function (g) { place("nodata", Math.max(g[0], from), g[1], "No data " + hm(Math.max(g[0], a)) + "–" + hm(Math.min(g[1], b))); });
      segs.forEach(function (s) {
        place("c" + Math.min(3, Math.round(3 * Math.min(s.n, cap) / cap)), s.t0, s.t1,
          hm(Math.max(s.t0, a)) + "–" + hm(Math.min(s.t1, b)) + " · " + plural(s.n, "token"));
      });
      if (d === 0) place("future", now, b, "");
      tl.appendChild(el("div", { class: "tl-row" }, [el("span", { class: "tl-day", text: d === 0 ? "Today" : dayName(a) }), bar]));
    }

    var cov = $("coverage");
    cov.textContent = h.since && new Date(h.since).getTime() > from ? "Recording since " + stamp(h.since) + "." : "";

    var list = $("people"), names = Object.keys(person).sort(function (x, y) { return person[y] - person[x]; });
    list.textContent = "";
    var max = names.length ? person[names[0]] : 1;
    names.forEach(function (n) {
      var fill = el("i");
      fill.style.width = Math.max(2, Math.round(100 * person[n] / max)) + "%";
      list.appendChild(el("li", null, [
        el("div", { class: "bar-label" }, [el("span", { text: n }), el("span", { text: hours(person[n]) + " token-h" })]),
        el("div", { class: "bar" }, [fill])
      ]));
    });
    if (!names.length) list.appendChild(el("li", { class: "muted small", text: "Nobody used a token." }));
  }

  // ---------------------------------------------------------------- optional booking

  var form = $("book-form");

  function fillDays() {
    var sel = form.elements.day;
    if (sel.options.length) return;
    var d = new Date();
    for (var i = 2; i < 92; i++) {
      var x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
      var iso = x.getFullYear() + "-" + ("0" + (x.getMonth() + 1)).slice(-2) + "-" + ("0" + x.getDate()).slice(-2);
      sel.appendChild(el("option", { value: iso, text: x.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) }));
    }
  }

  form.addEventListener("change", function () {
    var other = form.elements.when.value === "day";
    if (other) fillDays();
    form.elements.day.hidden = !other;
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!data) return;
    var f = form.elements, when = f.when.value === "day" ? f.day.value : f.when.value, n = f.tokens.value;
    var text = ["When: " + when, "Tokens: " + n, "Flexible: yes", "", "/label ~might-run"].join("\n");
    var label = { now: "now", "today night": "tonight", tomorrow: "tomorrow" }[when] || when;
    var url = data.links.new_issue + "?issue[title]=" + encodeURIComponent("Gurobi: " + plural(Number(n), "token") + " " + label) +
      "&issue[description]=" + encodeURIComponent(text);
    var tab = window.open(url, "_blank");
    if (tab) { try { tab.opener = null; } catch (err) { /* fine */ } }
    else window.location.href = url;
  });

  function renderBookings() {
    var list = $("bookings");
    list.textContent = "";
    ((data && data.bookings) || []).forEach(function (b) {
      list.appendChild(el("li", { class: "row" }, [
        el("span", { class: "who", text: b.who }),
        el("a", { class: "muted", href: b.url, target: "_blank", rel: "noopener",
          text: b.range + " · " + plural(b.tokens_min === b.tokens_max ? b.tokens_min : b.tokens_max, "token") })
      ]));
    });
  }

  // ---------------------------------------------------------------- load

  function render() {
    renderNow();
    renderWeek();
    renderBookings();
    if (data) $("issues-link").setAttribute("href", data.links.issues);
    var t = live && live.checked_at;
    $("updated").textContent = t ? stamp(t) + " (" + dur(Date.now() - new Date(t).getTime()) + " ago)" : "–";
    $("updated").classList.toggle("warn-text", liveState() !== "ok");
  }

  function getJson(name) {
    return fetch(name + "?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }

  function load() {
    Promise.all([getJson("data.json").catch(function () { return null; }), getJson("live.json").catch(function () { return null; })])
      .then(function (res) {
        data = res[0] || data; live = res[1] || live;
        $("load-error").hidden = !!(data || live);
        render();
      });
  }

  load();
  setInterval(load, REFRESH_MS);
})();
