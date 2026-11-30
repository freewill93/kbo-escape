/* KBO 방탈출 · 앱 셸 — 라우터, 토스트, 시트, 신고, 공유 링크 복사, 상단 내비게이션. */
(function () {
  "use strict";

  var Ui = window.KBOUi = window.KBOUi || {};
  var views = Ui.views = Ui.views || {};
  var store = window.KBOStore.create();

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    return String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");
  }

  function toast(msg, kind) {
    var box = document.getElementById("toasts");
    if (!box) return;
    var el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = msg;
    while (box.children.length >= 3) box.removeChild(box.firstChild);
    box.appendChild(el);
    setTimeout(function () { el.classList.add("out"); }, 2600);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3100);
  }

  function copy(text) {
    function fallback() {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch (e) { return false; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, fallback);
    }
    return Promise.resolve(fallback());
  }

  /* ---------------- 시트(모달) ---------------- */
  function openSheet(opts) {
    var wrap = document.createElement("div");
    wrap.className = "sheet-wrap on";
    wrap.innerHTML =
      '<div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(opts.title) + '">' +
      '<div class="sheet-h"><h2>' + esc(opts.title) + "</h2>" +
      '<button class="x" data-sheet="close" aria-label="닫기">✕</button></div>' +
      '<div class="sheet-b">' + (opts.body || "") + "</div></div>";
    document.body.appendChild(wrap);
    document.body.classList.add("lock");
    function close() {
      document.body.classList.remove("lock");
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      document.removeEventListener("keydown", onKey);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    document.addEventListener("keydown", onKey);
    wrap.addEventListener("click", function (e) {
      if (e.target === wrap || e.target.closest("[data-sheet=close]")) close();
    });
    return { close: close, root: wrap };
  }

  /* ---------------- 신고 ---------------- */
  var REASONS = [
    "KBO 기록과 맞지 않는 내용",
    "정답이 없거나 풀 수 없는 방",
    "욕설·비하·혐오 표현",
    "저작권·초상권 침해",
    "기타"
  ];

  function report(room) {
    var body =
      '<p class="dim small">「' + esc(room.title) + '」 방을 신고합니다. 신고 내용은 운영 검토 기록에 남습니다.</p>' +
      '<label class="fld"><span>사유</span><select data-reason>' +
      REASONS.map(function (r) { return "<option>" + esc(r) + "</option>"; }).join("") +
      "</select></label>" +
      '<label class="fld"><span>자세한 내용 (선택)</span><textarea data-detail rows="3" maxlength="400" placeholder="어떤 점이 문제인지 적어 주세요."></textarea></label>' +
      '<div class="row"><button class="btn primary" data-act="send-report">신고 보내기</button>' +
      '<button class="btn ghost" data-sheet="close">취소</button></div>' +
      '<p class="dim tiny mode-note">' + (store.mode === "remote" ? "서버로 전송됩니다." : "지금은 서버가 연결되지 않은 시범 운영이라 이 브라우저에 기록됩니다.") + "</p>";
    var sheet = openSheet({ title: "방 신고", body: body });
    sheet.root.addEventListener("click", function (e) {
      var btn = e.target.closest('[data-act="send-report"]');
      if (!btn) return;
      var reason = sheet.root.querySelector("[data-reason]").value;
      var detail = sheet.root.querySelector("[data-detail]").value.trim();
      var entry = {
        roomId: room.id, roomTitle: room.title, team: room.team ? room.team.short : room.teamShort || "",
        reason: reason, detail: detail, at: new Date().toISOString(), mode: store.mode
      };
      Promise.resolve(store.reports.file(entry)).then(function () {
        sheet.close();
        toast("신고를 기록했습니다. 검토에 반영할게요.", "ok");
      }, function (err) {
        toast(err && err.message ? err.message : "신고를 보내지 못했습니다.", "err");
      });
    });
  }

  /* ---------------- 내비게이션·라우터 ---------------- */
  var NAV = [
    { href: "#/board", label: "스테이지 게시판", key: "board" },
    { href: "#/make", label: "방 만들기", key: "make" },
    { href: "#/play/official-doosan-last-envelope", label: "공식 4단계 방", key: "official" },
    { href: "doosan.html", label: "두산 아카이브 룸", key: "classic" }
  ];

  function setNav(view) {
    var key = view === "shared" ? "official" : view === "play" ? "" : view;
    Array.prototype.forEach.call(document.querySelectorAll("[data-nav]"), function (a) {
      a.classList.toggle("on", a.getAttribute("data-nav") === key);
    });
  }

  function renderShell() {
    var app = document.getElementById("app");
    app.innerHTML =
      '<header class="appbar"><div class="appbar-in">' +
      '<a class="brand" href="#/board"><span class="ball">⚾</span><span><b>KBO 방탈출</b><i>스테이지 메이커</i></span></a>' +
      '<nav class="nav">' + NAV.map(function (n) {
        return '<a href="' + n.href + '" data-nav="' + n.key + '">' + n.label + "</a>";
      }).join("") + "</nav>" +
      "</div></header>" +
      '<main id="view" class="view"></main>' +
      '<footer class="foot"><div class="foot-in">' +
      "<p>KBO 방탈출 v2 · 스테이지 메이커 시범 운영. 공식 방은 저장소에 정리된 기록으로 만들고, 저작자 방의 정답·사실은 저작자가 입력한 내용입니다.</p>" +
      "<p class=\"dim tiny\">방 만들기와 플레이는 서버 없이 브라우저에서 동작합니다. 게시판에 올린 방은 이 브라우저에 저장되고, 공유 링크로는 누구나 플레이할 수 있습니다.</p>" +
      "</div></footer>";
  }

  function errorView(root, message) {
    root.innerHTML = '<section class="panel error-panel"><h2>방을 열 수 없습니다</h2><p>' + esc(message) + "</p>" +
      '<p><a class="btn primary" href="#/board">게시판으로</a></p></section>';
  }

  function route() {
    var host = document.getElementById("view");
    if (!host) return;
    /* 화면마다 새 요소에 그린다 — 같은 #view 요소를 재사용하면 이전 화면의 클릭 리스너가 쌓인다. */
    host.innerHTML = "";
    var root = document.createElement("div");
    host.appendChild(root);
    var parsed = window.KBOShare.parseHash(location.hash);
    setNav(parsed.view);
    root.innerHTML = "";
    try {
      if (parsed.view === "shared") {
        if (!parsed.spec) return errorView(root, parsed.error || "공유 링크가 비어 있습니다.");
        var built = window.KBOGenerator.buildRoom(parsed.spec);
        if (!built.ok) return errorView(root, built.errors.join(" "));
        views.player(root, { room: built.room, spec: parsed.spec, back: "#/board", backLabel: "게시판" });
      } else if (parsed.view === "make") {
        views.maker(root);
      } else if (parsed.view === "play" && parsed.id) {
        var spec = null;
        if (parsed.id === window.KBOOfficial.SAMPLE_SPEC.id) spec = window.KBOOfficial.SAMPLE_SPEC;
        else {
          var rec = store.rooms.get(parsed.id);
          if (rec && rec.spec) spec = rec.spec;
        }
        if (!spec) return errorView(root, "이 방을 찾을 수 없습니다. 게시판에서 다시 골라 주세요. (게시판에 올린 방은 올린 브라우저에만 남습니다)");
        var r = window.KBOGenerator.buildRoom(spec);
        if (!r.ok) return errorView(root, r.errors.join(" "));
        views.player(root, { room: r.room, spec: spec, back: "#/board", backLabel: "게시판" });
      } else {
        if (parsed.error) setTimeout(function () { toast(parsed.error, "err"); }, 60);
        views.board(root);
      }
    } catch (e) {
      errorView(root, "화면을 그리는 중 문제가 생겼습니다: " + (e && e.message ? e.message : e));
      try { console.error(e); } catch (err) {}
    }
    window.scrollTo(0, 0);
  }

  function go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  Ui.app = {
    store: store, esc: esc, toast: toast, copy: copy, openSheet: openSheet, report: report,
    go: go, route: route, fmtTime: fmtTime, REASONS: REASONS
  };

  function boot() {
    renderShell();
    window.addEventListener("hashchange", route);
    route();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
