/* KBO 방탈출 · v2 순차 개방 플레이어 — 구역 단서·코드표·힌트·시도 제한·신고. */
(function () {
  "use strict";

  var Ui = window.KBOUi, app = Ui.app, esc = app.esc, fmt = app.fmtTime;

  var HINT_NAMES = ["생각거리", "방향", "거의 정답"];

  function beep(freq, dur, type, gain) {
    try {
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      var ac = window.__kboAc || (window.__kboAc = new C());
      if (ac.state === "suspended") ac.resume();
      var o = ac.createOscillator(), g = ac.createGain();
      o.type = type || "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ac.currentTime);
      g.gain.linearRampToValueAtTime(gain || 0.05, ac.currentTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
      o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + dur + 0.02);
      return ac;
    } catch (e) { return null; }
  }

  Ui.views.player = function (root, opts) {
    var room = opts.room;
    var spec = opts.spec || null;
    var preview = !!opts.preview;
    var back = opts.back || "#/board";
    var backLabel = opts.backLabel || "게시판";
    var total = room.stages.length;

    function backBtn() {
      if (opts.onBack) return '<button class="back" data-act="back">← ' + esc(backLabel) + "</button>";
      return '<a class="back" href="' + back + '">← ' + esc(backLabel) + "</a>";
    }

    var S = {
      idx: 0, attempts: [], hints: [], solved: [],
      entry: "", message: "", messageKind: "",
      locked: false, finished: false,
      startedAt: Date.now(), endedAt: 0,
      hintTotal: 0, wrongTotal: 0, sound: true, flashHidden: false
    };
    for (var i = 0; i < total; i++) { S.attempts.push(0); S.hints.push(0); S.solved.push(false); }

    var clockId = null;

    function stageByIndex(n) { return room.stages[n]; }
    function curStage() { return stageByIndex(S.idx); }
    function attemptsUsed(n) { return S.attempts[n] || 0; }
    function attemptsLeft(n) { return Math.max(0, room.attempts - attemptsUsed(n)); }

    /* ---------------- markup ---------------- */
    function zonebar() {
      return '<ol class="zonebar">' + room.stages.map(function (st, i) {
        var cls = S.solved[i] ? "done" : (i === S.idx && !S.finished ? "now" : "todo");
        return '<li class="' + cls + '"><span class="zn">' + (i + 1) + "</span>" +
          '<span class="zt">' + esc(st.unlock) + "</span>" +
          '<span class="zs">' + (S.solved[i] ? "해금" : (i === S.idx ? "도전 중" : "잠김")) + "</span></li>";
      }).join("") + "</ol>";
    }

    function clueCards(st) {
      return st.clues.map(function (c) {
        return '<article class="clue"><h3>' + esc(c.label) + "</h3>" +
          '<ul>' + c.lines.map(function (l) { return "<li>" + esc(l.replace(/^·\s*/, "")) + "</li>"; }).join("") + "</ul></article>";
      }).join("");
    }

    function hiddenCard(st) {
      if (!st.hidden) return "";
      return '<article class="clue reveal" data-reveal="' + st.n + '">' +
        '<h3>🔓 ' + esc(st.hidden.label) + "</h3>" +
        '<p class="tiny dim">' + esc(stageByIndex(st.n - 2).unlock) + "를 열어서 나온 쪽지입니다.</p>" +
        '<ul>' + st.hidden.lines.map(function (l) { return "<li>" + esc(l.replace(/^·\s*/, "")) + "</li>"; }).join("") + "</ul></article>";
    }

    function codebook(st) {
      var rows = room.codebook.filter(function (r) { return r.stage <= st.n; });
      return '<article class="codebook"><h3>방 전용 코드표 <span class="tiny dim">· ' + st.n + "구역까지 해금</span></h3>" +
        '<p class="tiny dim">실제 등번호·연도와 상관없는 이 방만의 표입니다.</p>' +
        '<table><tbody>' + rows.map(function (r) {
          var isAnswer = st.answer.terms.indexOf(r.key) >= 0;
          return '<tr class="' + (isAnswer ? "keyrow" : "") + '"><th>' + esc(r.key) + "</th><td>" + esc(r.code) + "</td></tr>";
        }).join("") + "</tbody></table></article>";
    }

    function keypad(st) {
      var digits = st.lock.digits;
      var slots = "";
      for (var i = 0; i < digits; i++) slots += '<span class="slot">' + esc(S.entry.charAt(i) || "") + "</span>";
      var keys = "";
      for (var k = 1; k <= 9; k++) keys += '<button class="kp" data-act="key" data-v="' + k + '">' + k + "</button>";
      keys += '<button class="kp fn" data-act="del">지우기</button>';
      keys += '<button class="kp" data-act="key" data-v="0">0</button>';
      keys += '<button class="kp go" data-act="enter">열기</button>';
      return '<div class="keypad ' + (S.locked ? "locked" : "") + '">' +
        '<div class="kp-head"><span>' + esc(st.lock.label) + " · " + digits + "자리</span>" +
        '<span class="tries">남은 시도 <b>' + attemptsLeft(S.idx) + "</b> / " + room.attempts + "</span></div>" +
        '<div class="kp-disp">' + slots + "</div>" +
        '<div class="kp-keys">' + keys + "</div>" +
        '<p class="kp-msg ' + (S.messageKind || "") + '">' + esc(S.message || "") + "</p>" +
        "</div>";
    }

    function hintBox(st) {
      var opened = S.hints[S.idx] || 0;
      return '<article class="hints"><h3>힌트 사다리</h3><p class="tiny dim">1단 생각거리 → 2단 방향 → 3단 거의 정답. 여는 만큼 기록에 남습니다.</p>' +
        '<div class="hint-list">' + st.hints.map(function (h, i) {
          var on = opened > i;
          return '<div class="hint ' + (on ? "on" : "") + '">' +
            '<button class="hint-btn" data-act="hint" data-i="' + i + '"' + (on ? " disabled" : "") + ">" +
            '<span class="hn">힌트 ' + (i + 1) + "</span><span>" + esc(HINT_NAMES[i]) + "</span>" +
            (on ? '<i class="ho">열림</i>' : '<i class="ho">열기</i>') + "</button>" +
            (on ? '<p class="hint-txt">' + esc(h) + "</p>" : "") + "</div>";
        }).join("") + "</div>" +
        (opened >= 3 ? '<p class="tiny dim">이 구역의 힌트를 모두 열었습니다.</p>' : "") + "</article>";
    }

    function stageHtml() {
      var st = curStage();
      var authorStage = st.source === "author";
      return '<section class="stagebox" data-stage="' + st.n + '">' +
        '<div class="sc-head"><span class="zone">구역 ' + st.n + "</span><h2>" + esc(st.title) + "</h2>" +
        '<span class="chip">' + esc(st.typeName) + "</span>" +
        (authorStage ? '<span class="src author">저작자 입력</span>' : "") + "</div>" +
        '<p class="scene">' + esc(st.scene) + "</p>" +
        '<div class="split">' +
        '<div class="clues">' + clueCards(st) + hiddenCard(st) + "</div>" +
        '<div class="side">' + codebook(st) + "</div>" +
        "</div>" +
        '<div class="qbox"><h3>규칙</h3><p>' + esc(st.rule) + "</p><p class=\"question\">❓ " + esc(st.question) + "</p></div>" +
        (S.locked ? lockPanel() : keypad(st)) +
        hintBox(st) +
        "</section>";
    }

    function lockPanel() {
      return '<div class="lockpanel"><h3>🔒 자물쇠가 잠겼습니다</h3>' +
        "<p>시도 " + room.attempts + "회를 모두 썼습니다. 단서를 다시 읽고 처음부터 도전해 보세요.</p>" +
        '<div class="row"><button class="btn primary" data-act="restart">방 처음부터</button>' +
        (opts.onBack ? '<button class="btn ghost" data-act="back">' + esc(backLabel) + "으로</button>" : '<a class="btn ghost" href="' + back + '">' + esc(backLabel) + "으로</a>") + "</div></div>";
    }

    function winHtml() {
      var secs = ((S.endedAt || Date.now()) - S.startedAt) / 1000;
      return '<section class="win">' +
        '<div class="win-kicker">ESCAPED · ' + total + " / " + total + "</div>" +
        "<h1>탈출 성공</h1>" +
        '<p class="win-sub">' + esc(room.title) + " · " + esc(room.team.name) + "</p>" +
        '<ol class="chain">' + room.stages.map(function (st) {
          return '<li><span class="cn">구역 ' + st.n + " · " + esc(st.unlock) + "</span>" +
            '<span class="ct">' + esc(st.answer.terms.join(" · ")) + "</span>" +
            '<span class="cc">' + esc(st.lock.code) + "</span></li>";
        }).join("") + "</ol>" +
        '<div class="win-stats"><span>기록 <b>' + fmt(secs) + "</b></span>" +
        "<span>오답 <b>" + S.wrongTotal + "회</b></span>" +
        "<span>힌트 <b>" + S.hintTotal + "개</b></span>" +
        "<span>난이도 <b>" + esc(window.KBOModel.difficulty(room.difficulty).name) + "</b></span></div>" +
        '<div class="row"><button class="btn primary" data-act="restart">다시 플레이</button>' +
        (spec ? '<button class="btn ghost" data-act="share">🔗 공유 링크 복사</button>' : "") +
        (opts.onBack ? '<button class="btn ghost" data-act="back">' + esc(backLabel) + "으로</button>" : '<a class="btn ghost" href="' + back + '">' + esc(backLabel) + "으로</a>") + "</div>" +
        '<p class="dim tiny">' + (room.source === "official"
          ? "공식 기록으로 만든 방입니다."
          : "이 방의 정답과 KBO 정보는 저작자가 입력한 내용이며, 공식 기록 검증을 거치지 않았습니다.") + "</p>" +
        "</section>";
    }

    function render() {
      var st = S.finished ? null : curStage();
      root.innerHTML =
        '<div class="playhead">' +
        backBtn() +
        '<div class="ph-mid"><h1>' + esc(room.title) + "</h1>" +
        "<p>" + esc(room.team.mark) + " " + esc(room.team.name) + " · " + esc(window.KBOModel.difficulty(room.difficulty).name) + " 난이도 · " +
        esc(room.author.name) + (preview ? " · 미리보기" : "") + "</p></div>" +
        '<div class="ph-tools"><span class="clock" data-clock>' + fmt((Date.now() - S.startedAt) / 1000) + "</span>" +
        '<button class="ib" data-act="sound">' + (S.sound ? "🔊" : "🔇") + "</button>" +
        (preview ? "" : '<button class="ib" data-act="report">🚩 신고</button>') + "</div></div>" +
        (room.source === "author"
          ? '<p class="src-note"><span class="src author">저작자 입력</span> 이 방의 KBO 사실과 정답은 저작자가 입력했습니다. 공식 기록 검증을 거치지 않았습니다.</p>'
          : "") +
        (preview ? '<p class="src-note preview-note">저작자 미리보기입니다. 실제 게시 전에 단서와 코드표를 확인하세요.</p>' : "") +
        (S.finished ? winHtml()
          : '<div class="playwrap">' + zonebar() + '<div class="stagearea">' + (st ? stageHtml() : "") + "</div></div>");

      var reveal = root.querySelector(".clue.reveal");
      if (reveal && S.flashHidden) {
        reveal.classList.add("fresh");
        S.flashHidden = false;
      }
    }

    /* ---------------- timer ---------------- */
    function tick() {
      var el = root.querySelector("[data-clock]");
      if (el) el.textContent = fmt(((S.endedAt || Date.now()) - S.startedAt) / 1000);
    }
    if (clockId) clearInterval(clockId);
    clockId = setInterval(function () {
      if (!document.contains(root)) { clearInterval(clockId); clockId = null; return; }
      if (!S.finished) tick();
    }, 1000);

    /* ---------------- actions ---------------- */
    function pressKey(v) {
      if (S.locked || S.finished) return;
      var st = curStage();
      if (S.entry.length >= st.lock.digits) return;
      S.entry += v;
      S.message = "";
      S.messageKind = "";
      if (S.sound) beep(760, 0.05, "square", 0.02);
      render();
    }
    function delKey() {
      if (S.locked) return;
      S.entry = S.entry.slice(0, -1);
      S.message = "";
      render();
    }
    function enterCode() {
      if (S.locked || S.finished) return;
      var st = curStage();
      if (S.entry.length < st.lock.digits) {
        S.message = st.lock.digits + "자리를 모두 채워 주세요.";
        S.messageKind = "warn";
        render();
        return;
      }
      if (S.entry === st.lock.code) {
        S.solved[S.idx] = true;
        S.entry = "";
        S.message = "";
        if (S.sound) beep(660, 0.16, "sine", 0.05), beep(880, 0.2, "sine", 0.05);
        app.toast("🔓 " + st.unlock + " 열림 — " + st.answer.terms.join(" · "), "ok");
        if (S.idx >= total - 1) {
          S.finished = true;
          S.endedAt = Date.now();
          if (S.sound) [523, 659, 784, 1046].forEach(function (f, i) { setTimeout(function () { beep(f, 0.4, "triangle", 0.06); }, i * 130); });
        } else {
          S.idx += 1;
          S.flashHidden = true;
        }
        render();
        return;
      }
      S.attempts[S.idx] += 1;
      S.wrongTotal += 1;
      S.entry = "";
      S.messageKind = "err";
      if (S.sound) { beep(180, 0.16, "sawtooth", 0.05); beep(140, 0.2, "sawtooth", 0.04); }
      if (attemptsLeft(S.idx) <= 0) {
        S.locked = true;
        S.message = "삑 — 시도 횟수를 모두 썼습니다.";
      } else {
        S.message = "삑 — 번호가 맞지 않습니다. 남은 시도 " + attemptsLeft(S.idx) + "회.";
      }
      render();
      var kp = root.querySelector(".keypad");
      if (kp) { kp.classList.add("shake"); setTimeout(function () { kp.classList.remove("shake"); }, 450); }
    }
    function openHint(i) {
      if (S.hints[S.idx] > i) return;
      S.hints[S.idx] = i + 1;
      S.hintTotal += 1;
      render();
    }
    function restart() {
      S.idx = 0; S.entry = ""; S.message = ""; S.locked = false; S.finished = false;
      S.startedAt = Date.now(); S.endedAt = 0; S.hintTotal = 0; S.wrongTotal = 0;
      for (var i = 0; i < total; i++) { S.attempts[i] = 0; S.hints[i] = 0; S.solved[i] = false; }
      render();
      app.toast("방을 처음부터 시작합니다.");
    }
    function shareLink() {
      if (!spec) return;
      var url = window.KBOShare.link(spec, location.origin + location.pathname);
      app.copy(url).then(function (ok) {
        app.toast(ok ? "공유 링크를 복사했습니다." : "복사하지 못했습니다.", ok ? "ok" : "err");
      });
    }

    root.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-act]");
      if (!btn) return;
      var act = btn.getAttribute("data-act");
      if (act === "key") pressKey(btn.getAttribute("data-v"));
      else if (act === "del") delKey();
      else if (act === "enter") enterCode();
      else if (act === "hint") openHint(Number(btn.getAttribute("data-i")));
      else if (act === "restart") restart();
      else if (act === "share") shareLink();
      else if (act === "report") app.report(room);
      else if (act === "back" && opts.onBack) opts.onBack();
      else if (act === "sound") {
        S.sound = !S.sound;
        render();
        if (S.sound) beep(880, 0.08, "sine", 0.03);
      }
    });

    function onKey(e) {
      if (!document.contains(root)) { document.removeEventListener("keydown", onKey); return; }
      if (e.key === "Escape") return;
      if (S.finished || S.locked) return;
      if (/^[0-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey) { pressKey(e.key); e.preventDefault(); }
      else if (e.key === "Backspace") { delKey(); e.preventDefault(); }
      else if (e.key === "Enter") { enterCode(); e.preventDefault(); }
    }
    document.addEventListener("keydown", onKey);

    render();
  };
})();
