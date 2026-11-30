/* KBO 방탈출 · 스테이지 게시판 — 공식 방과 저작자 방을 카드로 보여 준다. */
(function () {
  "use strict";

  var Ui = window.KBOUi, app = Ui.app, esc = app.esc;
  var filter = { team: "all", source: "all" };

  function officialEntries() {
    var list = [];
    var built = window.KBOGenerator.buildRoom(structuredClone(window.KBOOfficial.SAMPLE_SPEC));
    if (built.ok) {
      list.push({ kind: "stage", room: built.room, spec: window.KBOOfficial.SAMPLE_SPEC, href: "#/play/" + window.KBOOfficial.SAMPLE_SPEC.id });
    }
    var c = window.KBOOfficial.CLASSIC;
    list.push({
      kind: "classic", room: {
        id: c.id, title: c.title, subtitle: c.subtitle, team: window.KBOModel.team(c.team),
        difficulty: c.difficulty, attempts: 5, source: "official", stages: new Array(c.stages),
        author: { name: "KBO 방탈출 공식" }, intro: c.note
      }, href: c.href, spec: null
    });
    return list;
  }

  var userCache = [];

  function toEntries(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (rec) {
      if (!rec || !rec.spec) return;
      var built = window.KBOGenerator.buildRoom(rec.spec);
      if (!built.ok) {
        out.push({ kind: "broken", id: rec.id, title: rec.spec.title || "이름 없는 방", error: built.errors.join(" ") });
        return;
      }
      out.push({ kind: "stage", room: built.room, spec: rec.spec, href: "#/play/" + built.room.id, publishedAt: rec.publishedAt });
    });
    return out;
  }

  /* 저장소 어댑터가 localStorage면 바로 배열, 서버(REST)면 Promise를 돌려준다. */
  function loadUserEntries(done) {
    var res;
    try { res = app.store.rooms.list(); } catch (e) { return done([]); }
    if (res && typeof res.then === "function") {
      res.then(function (list) { done(Array.isArray(list) ? list : []); }, function () { done([]); });
      return;
    }
    done(Array.isArray(res) ? res : []);
  }

  function userEntries() { return userCache; }

  function diffChip(room) {
    var d = window.KBOModel.difficulty(room.difficulty);
    return '<span class="chip">난이도 ' + esc(d.name) + " · " + room.attempts + "회</span>";
  }
  function srcBadge(source) {
    return source === "official"
      ? '<span class="src official" title="공식 기록으로 만든 방">공식 검증</span>'
      : '<span class="src author" title="저작자가 입력한 사실과 답">저작자 입력</span>';
  }

  function cardHtml(entry) {
    if (entry.kind === "broken") {
      return '<article class="card room-card broken"><h3>' + esc(entry.title) + "</h3>" +
        '<p class="dim small">이 방은 지금 열 수 없습니다. ' + esc(entry.error) + "</p></article>";
    }
    var room = entry.room;
    var team = room.team;
    var stages = entry.kind === "classic" ? room.stages.length : room.stages.length;
    var playLabel = "플레이";
    return '<article class="card room-card" data-team="' + esc(team.id) + '" data-source="' + esc(room.source) + '">' +
      '<div class="rc-top">' +
      '<span class="team-badge" style="--tc:' + esc(team.color) + '"><i>' + esc(team.mark) + "</i>" + esc(team.short) + "</span>" +
      (entry.kind === "classic" ? '<span class="chip">기존 3단계 · 제한 없음</span>' : diffChip(room) + '<span class="chip">' + stages + "단계</span>") +
      srcBadge(room.source) +
      "</div>" +
      "<h3>" + esc(room.title) + "</h3>" +
      '<p class="rc-sub">' + esc(room.subtitle || "") + " · " + esc(room.author && room.author.name ? room.author.name : "제작자 미상") + "</p>" +
      '<p class="rc-desc">' + esc(room.intro || "") + "</p>" +
      '<div class="rc-foot">' +
      '<a class="btn primary" href="' + entry.href + '">▶ ' + playLabel + "</a>" +
      '<button class="btn ghost sm" data-act="copy-link" data-href="' + esc(entry.href) + '" data-kind="' + entry.kind + '">🔗 공유 링크</button>' +
      (entry.kind === "classic" ? "" : '<button class="btn ghost sm" data-act="report-room" data-id="' + esc(room.id) + '">🚩 신고</button>') +
      "</div></article>";
  }

  function passes(entry) {
    if (entry.kind === "broken") return true;
    var teamId = entry.room.team ? entry.room.team.id : "";
    var src = entry.room.source || "official";
    if (filter.team !== "all" && teamId !== filter.team) return false;
    if (filter.source !== "all" && src !== filter.source) return false;
    return true;
  }

  function listHtml() {
    var all = officialEntries().concat(userEntries());
    var shown = all.filter(passes);
    if (!shown.length) {
      return '<div class="empty"><p>조건에 맞는 방이 없습니다.</p><p class="dim small">방 만들기로 첫 방을 만들어 게시판에 올려 보세요.</p>' +
        '<a class="btn primary" href="#/make">방 만들기</a></div>';
    }
    return '<div class="grid">' + shown.map(cardHtml).join("") + "</div>";
  }

  function paint(root) {
    var box = root.querySelector("[data-list]");
    if (box) box.innerHTML = listHtml();
    var count = root.querySelector("[data-count]");
    if (count) {
      var all = officialEntries().concat(userEntries());
      var userCount = all.filter(function (e) { return e.kind === "stage" && e.room.source === "author"; }).length;
      count.textContent = "방 " + all.length + "개 · 저작자 방 " + userCount + "개";
    }
  }

  function renderList(root) {
    paint(root);
    var before = JSON.stringify(userCache.map(function (e) { return [e.id, e.title]; }));
    loadUserEntries(function (list) {
      var next = toEntries(list);
      var after = JSON.stringify(next.map(function (e) { return [e.id, e.title]; }));
      userCache = next;
      if (before !== after && document.contains(root)) paint(root);
    });
  }

  Ui.views.board = function (root) {
    var teamOptions = '<option value="all">모든 구단</option>' + window.KBOModel.TEAMS.map(function (t) {
      return '<option value="' + t.id + '">' + esc(t.name) + "</option>";
    }).join("");
    root.innerHTML =
      '<section class="hero">' +
      '<div class="hero-txt"><span class="kicker">KBO 방탈출 v2 · 스테이지 메이커</span>' +
      "<h1>스테이지 게시판</h1>" +
      "<p>누구나 자기 KBO 지식으로 4단계 방을 만들고, 링크 하나로 공유합니다. 받은 사람은 로그인 없이 바로 플레이합니다.</p>" +
      '<div class="hero-cta"><a class="btn primary lg" href="#/make">＋ 방 만들기</a>' +
      '<a class="btn ghost lg" href="#/play/' + window.KBOOfficial.SAMPLE_SPEC.id + '">공식 4단계 방 플레이</a></div>' +
      '<p class="dim small" data-count></p></div>' +
      '<div class="hero-art" aria-hidden="true"><span>⚾</span><b>4</b><i>STAGES</i></div>' +
      "</section>" +
      '<section class="filters">' +
      '<label class="fld inline"><span>구단</span><select data-filter="team">' + teamOptions + "</select></label>" +
      '<label class="fld inline"><span>출처</span><select data-filter="source">' +
      '<option value="all">전체</option><option value="official">공식 검증</option><option value="author">저작자 입력</option>' +
      "</select></label>" +
      '<p class="dim tiny filter-note">저작자 방은 이 브라우저에 저장됩니다. 공유 링크를 받은 사람은 어느 기기에서든 플레이할 수 있습니다.</p>' +
      "</section>" +
      '<section class="board"><div data-list></div></section>';

    renderList(root);

    root.addEventListener("change", function (e) {
      var sel = e.target.closest("[data-filter]");
      if (!sel) return;
      filter[sel.getAttribute("data-filter")] = sel.value;
      renderList(root);
    });

    root.addEventListener("click", function (e) {
      var copyBtn = e.target.closest('[data-act="copy-link"]');
      if (copyBtn) {
        var kind = copyBtn.getAttribute("data-kind");
        var href = copyBtn.getAttribute("data-href");
        var text;
        if (kind === "classic") text = location.origin + location.pathname.replace(/[^/]*$/, "") + "doosan.html";
        else {
          var id = href.replace("#/play/", "");
          var spec = id === window.KBOOfficial.SAMPLE_SPEC.id ? window.KBOOfficial.SAMPLE_SPEC : (app.store.rooms.get(id) || {}).spec;
          text = spec ? window.KBOShare.link(spec, location.origin + location.pathname) : location.href;
        }
        app.copy(text).then(function (ok) {
          app.toast(ok ? "공유 링크를 복사했습니다." : "복사하지 못했습니다. 링크를 길게 눌러 복사해 주세요.", ok ? "ok" : "err");
        });
        return;
      }
      var rep = e.target.closest('[data-act="report-room"]');
      if (rep) {
        var rid = rep.getAttribute("data-id");
        var found = null;
        officialEntries().concat(userEntries()).forEach(function (en) { if (en.room && en.room.id === rid) found = en.room; });
        if (found) app.report(found);
        return;
      }
    });
  };
})();
