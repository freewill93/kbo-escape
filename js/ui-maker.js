/* KBO 방탈출 · 스테이지 만들기 마법사 — 유형 고르기 → KBO 정보 → 자동 생성·검증 → 미리보기·공유. */
(function () {
  "use strict";

  var Ui = window.KBOUi, app = Ui.app, esc = app.esc;
  var TYPES = window.KBOTypes.TYPES;
  var DRAFT_KEY = "kbo.draft.v1";
  var UNLOCKS = window.KBOGenerator.UNLOCKS;
  var STEP_NAMES = ["기본 설정", "4단계 유형·정보", "자동 생성·검증", "미리보기·공유"];

  function blankSpec() {
    return {
      schema: "kbo-escape.spec", v: 1,
      title: "", team: "doosan", difficulty: "easy",
      author: window.KBOStore.authorName() || "",
      seed: 0,
      stages: [
        { type: "elimination", input: {} },
        { type: "sequence", input: {} },
        { type: "rearrange", input: {} },
        { type: "chain", input: {} }
      ]
    };
  }

  function loadDraft() {
    try {
      var raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || !d.spec || !Array.isArray(d.spec.stages) || d.spec.stages.length !== 4) return null;
      return d;
    } catch (e) { return null; }
  }
  function saveDraft(state) {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ spec: state.spec, step: state.step })); } catch (e) {}
  }

  function typeOf(id) {
    for (var i = 0; i < TYPES.length; i++) if (TYPES[i].id === id) return TYPES[i];
    return TYPES[0];
  }

  function initialsNote(type, input) {
    var n = type.normalize(input || {});
    return n.ok ? "" : n.errors[0];
  }

  Ui.views.maker = function (root, opts) {
    opts = opts || {};
    var draft = loadDraft();
    var S = {
      step: draft ? Math.min(3, Math.max(0, draft.step || 0)) : 0,
      spec: draft ? draft.spec : blankSpec(),
      built: null,
      verification: null,
      stageErrors: [],
      published: null
    };
    if (S.spec.author === undefined) S.spec.author = "";
    var fresh = !draft;
    /* 4단계에서 새로고침해 돌아오면 같은 시드로 방을 다시 만들어 바로 이어서 게시할 수 있게 한다. */
    if (draft && S.step === 3) {
      var again = window.KBOGenerator.buildRoom(S.spec);
      if (again.ok) {
        S.built = again;
        S.verification = window.KBOVerifier.verifyRoom(again.room);
      }
    }

    function save() { saveDraft(S); }

    /* ---------------- step 1 ---------------- */
    function step1() {
      return '<section class="wizard-card">' +
        "<h2>1. 기본 설정</h2>" +
        '<label class="fld"><span>방 제목</span><input data-f="title" maxlength="40" placeholder="예: 기록실의 마지막 봉투" value="' + esc(S.spec.title) + '">' +
        '<i class="help">2~40자. 게시판 카드에 크게 보입니다.</i></label>' +
        '<label class="fld"><span>KBO 구단</span><select data-f="team">' +
        window.KBOModel.TEAMS.map(function (t) {
          return '<option value="' + t.id + '"' + (S.spec.team === t.id ? " selected" : "") + ">" + esc(t.mark + " " + t.name) + "</option>";
        }).join("") + "</select></label>" +
        '<div class="fld"><span>난이도 · 오답 허용 횟수</span><div class="radio-row">' +
        window.KBOModel.DIFFICULTIES.map(function (d) {
          return '<label class="radio' + (S.spec.difficulty === d.id ? " on" : "") + '">' +
            '<input type="radio" name="difficulty" value="' + d.id + '"' + (S.spec.difficulty === d.id ? " checked" : "") + ">" +
            "<b>" + esc(d.name) + "</b><span>시도 " + d.attempts + "회 · " + esc(d.time) + "</span><i>" + esc(d.note) + "</i></label>";
        }).join("") + "</div></div>" +
        '<label class="fld"><span>제작자 이름</span><input data-f="author" maxlength="20" placeholder="게시판 카드에 표시됩니다" value="' + esc(S.spec.author) + '">' +
        '<i class="help">방 제작자 계정(구글·카카오 로그인)은 백엔드가 붙기 전까지 이 이름으로 대신합니다.</i></label>' +
        '<div class="wiz-foot"><span class="dim small">' + (fresh ? "새 방을 만듭니다." : "작성 중이던 내용을 이어서 채우고 있습니다.") + "</span>" +
        '<button class="btn primary" data-act="next">다음 · 4단계 유형 고르기 →</button></div>' +
        "</section>";
    }

    /* ---------------- step 2 ---------------- */
    function fieldHtml(stage, si, f) {
      var val = stage.input ? stage.input[f.key] : "";
      var name = 'data-fi="' + si + ":" + f.key + '"';
      if (f.kind === "textarea") {
        return '<label class="fld"><span>' + esc(f.label) + "</span>" +
          '<textarea rows="' + (f.rows || 3) + '" ' + name + ' placeholder="' + esc(f.placeholder || "") + '">' + esc(val == null ? "" : val) + "</textarea>" +
          (f.help ? '<i class="help">' + esc(f.help) + "</i>" : "") + "</label>";
      }
      if (f.kind === "select") {
        return '<label class="fld"><span>' + esc(f.label) + "</span><select " + name + ">" +
          (f.options || []).map(function (o) {
            return '<option value="' + esc(o[0]) + '"' + (String(val || "") === String(o[0]) ? " selected" : "") + ">" + esc(o[1]) + "</option>";
          }).join("") + "</select>" + (f.help ? '<i class="help">' + esc(f.help) + "</i>" : "") + "</label>";
      }
      return '<label class="fld"><span>' + esc(f.label) + "</span>" +
        '<input type="' + (f.kind === "number" ? "number" : "text") + '" ' + name + ' placeholder="' + esc(f.placeholder || "") + '" value="' + esc(val == null ? "" : val) + '">' +
        (f.help ? '<i class="help">' + esc(f.help) + "</i>" : "") + "</label>";
    }

    function step2() {
      return '<section class="wizard-card wide">' +
        "<h2>2. 4단계 유형과 KBO 정보</h2>" +
        '<p class="dim small">기획서 3장의 유형 풀에서 8종을 자동 생성용으로 옮겼습니다. 단계마다 유형을 고르고, 그 유형이 요구하는 KBO 정보를 넣으세요. 첫 줄이 정답이 되는 유형이 많습니다.</p>' +
        '<div class="wiz-actions"><button class="btn ghost sm" data-act="fill-sample">공식 샘플 값으로 전부 채우기</button>' +
        '<span class="dim tiny">값을 넣은 뒤 3단계에서 자동 검증이 돌아갑니다.</span></div>' +
        S.spec.stages.map(function (stage, si) {
          var type = typeOf(stage.type);
          var errs = S.stageErrors[si] || [];
          return '<section class="edit">' +
            '<header class="edit-head"><span class="en">' + (si + 1) + "단계</span>" +
            '<span class="unlock">' + esc(UNLOCKS[si]) + "</span>" +
            '<label class="type-pick"><span>유형</span><select data-type="' + si + '">' +
            TYPES.map(function (t) {
              return '<option value="' + t.id + '"' + (stage.type === t.id ? " selected" : "") + ">" + esc(t.name) + "</option>";
            }).join("") + "</select></label></header>" +
            '<p class="summary">' + esc(type.summary) + "</p>" +
            '<div class="fields">' + type.fields.map(function (f) { return fieldHtml(stage, si, f); }).join("") + "</div>" +
            '<div class="edit-foot"><button class="btn ghost sm" data-preset="' + si + '">예시 값 채우기</button>' +
            (errs.length ? '<span class="err">' + errs.map(esc).join(" · ") + "</span>" : '<span class="dim tiny">' + (initialsNote(type, stage.input) || "") + "</span>") +
            "</div></section>";
        }).join("") +
        '<div class="wiz-foot"><button class="btn ghost" data-act="prev">← 기본 설정</button>' +
        '<button class="btn primary" data-act="next">다음 · 자동 생성과 검증 →</button></div>' +
        "</section>";
    }

    /* ---------------- step 3 ---------------- */
    function checkIcon(ok) { return ok ? '<span class="okmark">✔</span>' : '<span class="badmark">✕</span>'; }

    function step3() {
      if (!S.built) {
        return '<section class="wizard-card wide"><h2>3. 자동 생성과 검증</h2>' +
          '<p class="dim small">입력값으로 방 전용 코드표·규칙 문구·힌트 3단·순차 개방 데이터를 만듭니다. 직접 배치를 편집하지는 않습니다(기획서 9장 결정).</p>' +
          '<div class="wiz-foot"><button class="btn ghost" data-act="prev">← 4단계 유형·정보</button>' +
          '<button class="btn primary" data-act="generate">방 생성하기</button></div></section>';
      }
      if (!S.built.ok) {
        return '<section class="wizard-card wide"><h2>3. 자동 생성과 검증</h2>' +
          '<div class="alert err"><b>방을 만들지 못했습니다.</b><ul>' + S.built.errors.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul></div>" +
          '<div class="wiz-foot"><button class="btn ghost" data-act="prev">← 입력 고치기</button>' +
          '<button class="btn primary" data-act="generate">다시 생성</button></div></section>';
      }
      var room = S.built.room;
      var v = S.verification;
      return '<section class="wizard-card wide"><h2>3. 자동 생성과 검증</h2>' +
        '<div class="verify ' + (v.ok ? "pass" : "fail") + '"><b>' + (v.ok ? "모든 자동 검증을 통과했습니다." : "검증을 통과하지 못한 항목이 있습니다.") + "</b>" +
        '<span class="dim tiny">퍼즐 구조 검사입니다. 넣은 KBO 사실의 진위나 실제 풀이 시간은 보장하지 않습니다.</span></div>' +
        '<div class="checks">' + v.results.map(function (r) {
          return '<div class="check ' + (r.pass ? "pass" : "fail") + '">' +
            '<div class="ck-h">' + checkIcon(r.pass) + "<b>" + esc(r.label) + "</b></div>" +
            '<p class="tiny">' + esc(r.detail) + "</p>" +
            ((r.stages || []).length ? '<ul class="tiny">' + r.stages.map(function (s) {
              return "<li>" + checkIcon(s.pass) + " " + s.n + "단계 · " + esc(s.detail) + "</li>";
            }).join("") + "</ul>" : "") + "</div>";
        }).join("") + "</div>" +
        (S.built.warnings.length ? '<div class="alert warn"><b>참고</b><ul>' + S.built.warnings.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join("") + "</ul></div>" : "") +
        '<div class="gen-table"><h3>만들어진 방</h3><table><thead><tr><th>구역</th><th>유형</th><th>정답</th><th>자물쇠</th></tr></thead><tbody>' +
        room.stages.map(function (st) {
          return "<tr><td>" + st.n + " · " + esc(st.unlock) + "</td><td>" + esc(st.typeName) + "</td><td>" + esc(st.answer.terms.join(" · ")) + "</td><td><b>" + esc(st.lock.code) + "</b></td></tr>";
        }).join("") + "</tbody></table>" +
        '<details><summary>방 전용 코드표 ' + room.codebook.length + "줄 보기</summary><p class=\"cbtable\">" +
        room.codebook.map(function (r) { return esc(r.key) + ":" + esc(r.code) + "(" + r.stage + ")"; }).join(" · ") + "</p></details></div>" +
        '<div class="wiz-foot"><button class="btn ghost" data-act="prev">← 입력 고치기</button>' +
        '<button class="btn ghost" data-act="shuffle">🔀 다른 배치로 다시 생성</button>' +
        (v.ok ? '<button class="btn primary" data-act="next">다음 · 미리보기와 공유 →</button>' : '<button class="btn" disabled>검증을 통과해야 게시할 수 있습니다</button>') +
        "</div></section>";
    }

    /* ---------------- step 4 ---------------- */
    function step4() {
      var room = S.built && S.built.room;
      if (!room) return step3();
      var shareUrl = window.KBOShare.link(S.spec, location.origin + location.pathname);
      return '<section class="wizard-card wide"><h2>4. 미리보기와 공유</h2>' +
        '<div class="preview-head"><div><h3>' + esc(room.title) + "</h3>" +
        "<p>" + esc(room.team.mark) + " " + esc(room.team.name) + " · 난이도 " + esc(window.KBOModel.difficulty(room.difficulty).name) + " · " + room.attempts + "회 · 4단계</p>" +
        '<p class="dim small">제작자 ' + esc(room.author.name) + " · " + (room.source === "official" ? "공식 검증" : "저작자 입력") + "</p></div>" +
        '<div class="row"><button class="btn primary" data-act="preview-play">▶ 미리 플레이</button></div></div>' +
        '<div class="clues preview-clues">' + room.stages.map(function (st) {
          return '<article class="clue"><h3>구역 ' + st.n + " · " + esc(st.title) + ' <span class="tiny dim">' + esc(st.typeName) + "</span></h3>" +
            '<ul>' + st.clues.map(function (c) { return "<li><b>" + esc(c.label) + "</b> — " + c.lines.map(function (l) { return esc(l.replace(/^·\s*/, "")); }).join(" / ") + "</li>"; }).join("") + "</ul>" +
            (st.hidden ? '<p class="tiny dim">🔓 ' + esc(st.hidden.label) + " · " + st.hidden.lines.map(function (l) { return esc(l.replace(/^·\s*/, "")); }).join(" / ") + "</p>" : "") +
            '<p class="tiny">규칙: ' + esc(st.rule) + '</p><p class="tiny">자물쇠 <b>' + esc(st.lock.code) + "</b> · 정답 " + esc(st.answer.terms.join(" · ")) + "</p></article>";
        }).join("") + "</div>" +
        '<div class="publish"><h3>게시판에 게시</h3>' +
        '<p class="dim small">게시하면 이 브라우저의 스테이지 게시판에 카드가 올라갑니다. 백엔드(계정·DB·신고 검토)가 붙으면 같은 버튼이 서버 게시로 바뀝니다.</p>' +
        '<div class="row"><button class="btn primary" data-act="publish"' + (S.published ? " disabled" : "") + ">" + (S.published ? "게시 완료" : "게시판에 게시") + "</button>" +
        '<a class="btn ghost" href="#/board">게시판 보기</a>' + "</div>" +
        (S.published ? '<p class="ok small">게시했습니다. 카드 id: ' + esc(S.published.id) + " · " + esc(new Date(S.published.publishedAt).toLocaleString("ko-KR")) + "</p>" : "") +
        "</div>" +
        '<div class="sharebox"><h3>공유 링크</h3>' +
        '<p class="dim small">로그인 없는 플레이어도 이 링크로 바로 4단계 방을 플레이합니다. 게시하지 않아도 링크만으로 공유할 수 있습니다.</p>' +
        '<div class="linkrow"><input readonly value="' + esc(shareUrl) + '" data-share-input><button class="btn primary sm" data-act="copy-share">복사</button></div>' +
        '<p class="dim tiny">링크 길이 ' + shareUrl.length + "자 · 방 데이터는 링크 안에 담깁니다.</p></div>" +
        '<div class="wiz-foot"><button class="btn ghost" data-act="prev">← 검증 결과</button>' +
        '<button class="btn ghost" data-act="reset">새 방 만들기</button></div>' +
        "</section>";
    }

    /* ---------------- shell ---------------- */
    function render() {
      var errs = S.stageErrors.filter(function (e) { return e && e.length; });
      root.innerHTML =
        '<div class="maker">' +
        '<div class="maker-head"><div><span class="kicker">스테이지 만들기</span><h1>방 만들기 마법사</h1></div>' +
        '<a class="btn ghost sm" href="#/board">← 게시판</a></div>' +
        '<ol class="steps">' + STEP_NAMES.map(function (n, i) {
          return '<li class="' + (i === S.step ? "now" : i < S.step ? "done" : "todo") + '"><span>' + (i + 1) + "</span>" + esc(n) + "</li>";
        }).join("") + "</ol>" +
        (errs.length ? '<div class="alert err"><b>입력을 확인해 주세요.</b><ul>' + errs.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul></div>" : "") +
        (S.step === 0 ? step1() : S.step === 1 ? step2() : S.step === 2 ? step3() : step4()) +
        "</div>";
      save();
    }

    function collectField(target) {
      var f = target.getAttribute("data-f");
      if (f === "title" || f === "author") S.spec[f] = target.value;
      else if (f === "team") S.spec.team = target.value;
    }

    function goStep(n) {
      S.step = Math.max(0, Math.min(3, n));
      if (S.step === 0) S.stageErrors = [];
      render();
    }

    function validateStep1() {
      var errs = [];
      if (!S.spec.title.trim() || S.spec.title.trim().length < 2) errs.push("방 제목을 2자 이상 적어 주세요.");
      if (!S.spec.author.trim()) errs.push("제작자 이름을 적어 주세요.");
      return errs;
    }

    function validateStep2() {
      var errs = [], per = [];
      S.spec.stages.forEach(function (st, i) {
        var type = window.KBOTypes.get(st.type);
        if (!type) { per[i] = ["유형을 골라 주세요."]; return; }
        var n = type.normalize(st.input || {});
        per[i] = n.ok ? [] : n.errors;
        if (!n.ok) errs.push((i + 1) + "단계 · " + type.name + ": " + n.errors[0]);
      });
      var ids = S.spec.stages.map(function (s) { return s.type; });
      ids.forEach(function (id, i) { if (ids.indexOf(id) !== i) errs.push("같은 유형을 두 번 쓸 수 없습니다."); });
      S.stageErrors = per;
      return errs;
    }

    function generate() {
      var errs = validateStep2();
      if (errs.length) { S.step = 1; render(); app.toast("입력이 덜 찼습니다. 표시된 곳을 고쳐 주세요.", "err"); return; }
      if (!S.spec.seed) S.spec.seed = (Date.now() % 2000000000) + 1;
      S.step = 2;
      var built = window.KBOGenerator.buildRoom(S.spec);
      S.built = built;
      S.verification = built.ok ? window.KBOVerifier.verifyRoom(built.room) : null;
      if (built.ok && !S.verification.ok) {
        app.toast("자동 검증에서 막힌 항목이 있습니다. 결과를 확인해 주세요.", "err");
      } else if (built.ok) {
        app.toast("방을 만들었습니다. 자동 검증을 통과했습니다.", "ok");
      }
      render();
    }

    function publish() {
      if (!S.built || !S.built.ok || !S.verification || !S.verification.ok) {
        app.toast("자동 검증을 통과한 방만 게시할 수 있습니다.", "err");
        return;
      }
      var rec = { id: S.built.room.id, spec: S.spec, publishedAt: new Date().toISOString() };
      window.KBOStore.rememberAuthor(S.spec.author);
      Promise.resolve(app.store.rooms.save(rec)).then(function () {
        S.published = rec;
        app.toast(app.store.mode === "remote" ? "게시판에 게시했습니다." : "이 브라우저의 게시판에 게시했습니다.", "ok");
        render();
      }, function (err) {
        app.toast(err && err.message ? err.message : "게시하지 못했습니다.", "err");
      });
    }

    root.addEventListener("input", function (e) {
      var t = e.target;
      if (t.hasAttribute("data-f")) { collectField(t); save(); }
      else if (t.hasAttribute("data-fi")) {
        var parts = t.getAttribute("data-fi").split(":");
        var st = S.spec.stages[Number(parts[0])];
        if (!st.input) st.input = {};
        st.input[parts[1]] = t.value;
        save();
      }
    });

    root.addEventListener("change", function (e) {
      var t = e.target;
      if (t.hasAttribute("data-f")) { collectField(t); if (t.getAttribute("data-f") === "team") render(); }
      else if (t.name === "difficulty") { S.spec.difficulty = t.value; render(); }
      else if (t.hasAttribute("data-type")) {
        var si = Number(t.getAttribute("data-type"));
        S.spec.stages[si].type = t.value;
        S.spec.stages[si].input = {};
        S.built = null; S.verification = null; S.published = null;
        render();
      } else if (t.hasAttribute("data-fi")) {
        var parts = t.getAttribute("data-fi").split(":");
        var st = S.spec.stages[Number(parts[0])];
        if (!st.input) st.input = {};
        st.input[parts[1]] = t.value;
        save();
      }
    });

    root.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-act],[data-preset]");
      if (!btn) return;
      if (btn.hasAttribute("data-preset")) {
        var si = Number(btn.getAttribute("data-preset"));
        var type = typeOf(S.spec.stages[si].type);
        S.spec.stages[si].input = structuredClone(type.presets[0].input);
        S.stageErrors[si] = [];
        render();
        return;
      }
      var act = btn.getAttribute("data-act");
      if (act === "next") {
        if (S.step === 0) {
          var e1 = validateStep1();
          if (e1.length) { app.toast(e1[0], "err"); return; }
        }
        if (S.step === 1) {
          var e2 = validateStep2();
          if (e2.length) { render(); app.toast("입력이 덜 찼습니다. 표시된 곳을 고쳐 주세요.", "err"); return; }
          generate();
          return;
        }
        if (S.step === 2) {
          if (!S.verification || !S.verification.ok) { app.toast("검증을 통과해야 다음으로 갈 수 있습니다.", "err"); return; }
        }
        goStep(S.step + 1);
      } else if (act === "prev") goStep(S.step - 1);
      else if (act === "generate") generate();
      else if (act === "shuffle") {
        S.spec.seed = ((S.spec.seed || 1) + 7919) % 2000000000;
        S.built = window.KBOGenerator.buildRoom(S.spec);
        S.verification = S.built.ok ? window.KBOVerifier.verifyRoom(S.built.room) : null;
        S.published = null;
        render();
      } else if (act === "fill-sample") {
        S.spec.stages = structuredClone(window.KBOOfficial.SAMPLE_SPEC.stages);
        S.stageErrors = [];
        render();
        app.toast("공식 샘플 값을 채웠습니다. 구단과 제목에 맞게 고쳐 주세요.");
      } else if (act === "publish") publish();
      else if (act === "copy-share") {
        var url = window.KBOShare.link(S.spec, location.origin + location.pathname);
        app.copy(url).then(function (ok) { app.toast(ok ? "공유 링크를 복사했습니다." : "복사하지 못했습니다.", ok ? "ok" : "err"); });
      } else if (act === "preview-play") {
        var built = window.KBOGenerator.buildRoom(S.spec);
        if (!built.ok) { app.toast(built.errors[0] || "방을 만들 수 없습니다.", "err"); return; }
        Ui.views.player(root, {
          room: built.room, spec: S.spec, preview: true,
          back: "#/make", backLabel: "만들기", onBack: function () { Ui.views.maker(root); }
        });
      } else if (act === "reset") {
        if (!confirm("작성 중인 방을 지우고 새로 시작할까요?")) return;
        try { localStorage.removeItem(DRAFT_KEY); } catch (err) {}
        S.step = 0; S.spec = blankSpec(); S.built = null; S.verification = null; S.stageErrors = []; S.published = null;
        render();
      }
    });

    render();
  };
})();
