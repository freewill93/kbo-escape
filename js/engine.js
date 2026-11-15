/* KBO 방탈출 엔진 — 팀 데이터(teams/*.js의 window.KBO_TEAM)를 읽어 방을 구성한다.
   상태·오디오·키패드·모달·힌트 껍데기·타이머를 담당하고, 소품 내용은 팀 데이터의 panels이 그린다. */
(function () {
  "use strict";

  var T = window.KBO_TEAM;
  if (!T) { document.body.innerHTML = '<p style="padding:20px">팀 데이터를 불러오지 못했습니다.</p>'; return; }

  var IMG = T.images;
  var CODES = T.codes;
  var LEN = T.lens;
  var KS = T.ks;
  var VERSES = T.verses;

  var S = {
    started: false, startAt: 0, endedAt: 0,
    safe: false, drawer: false, exit: false,
    jerseyBack: false, bookPage: 1,
    tapeInserted: false, tapePlayed: false, playing: false,
    hints: { 1: 0, 2: 0, 3: 0 },
    tries: { safe: 0, drawer: 0, exit: 0 },
    seen: {}, entry: { safe: "", drawer: "", exit: "" },
    sound: true, zoom: false, labels: false,
    panel: null, selPlaque: 0
  };


  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------------- audio ---------------- */
  var AC = null, radioTimers = [];
  function ac() {
    if (!S.sound) return null;
    try {
      if (!AC) { var C = window.AudioContext || window.webkitAudioContext; if (!C) return null; AC = new C(); }
      if (AC.state === "suspended") AC.resume();
      return AC;
    } catch (e) { return null; }
  }
  function tone(freq, dur, opts) {
    var a = ac(); if (!a) return;
    opts = opts || {};
    var o = a.createOscillator(), g = a.createGain(), t = a.currentTime + (opts.delay || 0);
    o.type = opts.type || "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(opts.gain || 0.06, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(a.destination);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function sfx(name) {
    if (!ac()) return;
    if (name === "key") tone(760, 0.06, { type: "square", gain: 0.025 });
    else if (name === "err") { tone(180, 0.16, { type: "sawtooth", gain: 0.05 }); tone(140, 0.2, { type: "sawtooth", gain: 0.04, delay: 0.1 }); }
    else if (name === "open") { tone(220, 0.5, { type: "triangle", gain: 0.08 }); tone(330, 0.6, { type: "sine", gain: 0.05, delay: 0.08 }); }
    else if (name === "ok") { tone(660, 0.16, { gain: 0.05 }); tone(880, 0.22, { gain: 0.05, delay: 0.1 }); }
    else if (name === "win") { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.5, { type: "triangle", gain: 0.07, delay: i * 0.13 }); }); }
    else if (name === "tick") tone(1046, 0.05, { gain: 0.02 });
  }
  function crowd() {
    var a = ac(); if (!a) return;
    try {
      var dur = 2.4, sr = a.sampleRate;
      var buf = a.createBuffer(1, Math.floor(sr * dur), sr), d = buf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      var src = a.createBufferSource(); src.buffer = buf;
      var bp = a.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 780; bp.Q.value = 0.7;
      var g = a.createGain(); var t = a.currentTime;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.1, t + 0.35);
      g.gain.setTargetAtTime(0.0001, t + 0.9, 0.55);
      src.connect(bp); bp.connect(g); g.connect(a.destination);
      src.start(t); src.stop(t + dur);
      [0.18, 0.42, 0.7].forEach(function (dt, i) {
        tone(1180 + i * 90, 0.35, { type: "sine", gain: 0.02, delay: dt });
      });
    } catch (e) {}
  }
  function radioMelody() {
    var notes = [523, 587, 659, 784, 659, 587, 523, 440, 523, 659, 784, 880];
    notes.forEach(function (f, i) {
      radioTimers.push(setTimeout(function () { tone(f, 0.3, { type: "triangle", gain: 0.035 }); }, i * 330));
    });
  }
  function clearRadio() {
    radioTimers.forEach(function (t) { clearTimeout(t); });
    radioTimers = [];
  }

  /* ---------------- stage ---------------- */

  function stage() { return S.exit ? 4 : (S.drawer ? 3 : (S.safe ? 2 : 1)); }

  function sync() {
    var st = stage();
    $$("#stages .pill").forEach(function (p) {
      var n = +p.getAttribute("data-st");
      var done = (n === 1 && S.safe) || (n === 2 && S.drawer) || (n === 3 && S.exit);
      p.classList.toggle("done", done);
      p.classList.toggle("active", done && n === 3 ? true : (n === st && !done));
    });
    var badge = $("#stageBadge"), title = $("#objTitle"), desc = $("#objDesc");
    if (S.exit) {
      badge.textContent = T.stageText.done.badge; badge.style.background = "#5fcb92";
      title.textContent = T.stageText.done.t; desc.textContent = T.stageText.done.d;
    } else {
      badge.style.background = "";
      badge.textContent = st + "단계";
      var stx = T.stageText[String(st)];
      if (stx) { title.textContent = stx.t; desc.textContent = stx.d; }
    }
    $$("#prog i").forEach(function (el, i) {
      el.classList.toggle("on", (i === 0 && S.safe) || (i === 1 && S.drawer) || (i === 2 && S.exit));
    });
    var inv = 0;
    var b = $("#invBook"), t = $("#invTape");
    b.classList.toggle("have", S.safe); b.disabled = !S.safe; if (S.safe) inv++;
    t.classList.toggle("have", S.drawer); t.disabled = !S.drawer; if (S.drawer) inv++;
    $("#invCount").textContent = inv + " / 2";
    $$("#objgrid button").forEach(function (btn) {
      btn.classList.toggle("seen", !!S.seen[btn.getAttribute("data-obj")]);
    });
    $$(".hotspot").forEach(function (h) {
      h.classList.toggle("seen", !!S.seen[h.getAttribute("data-obj")]);
    });
    var used = S.hints[1] + S.hints[2] + S.hints[3];
    $("#hintCount").textContent = "사용 " + used + "회";
  }


  /* ---------------- toast ---------------- */
  function toast(msg) {
    var box = $("#toasts");
    var el = document.createElement("div");
    el.className = "toast"; el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.style.transition = "opacity .4s, transform .4s"; el.style.opacity = "0"; el.style.transform = "translateY(8px)"; }, 2300);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2800);
  }

  /* ---------------- modal ---------------- */

  function openPanel(id) {
    S.panel = id;
    S.seen[id] = true;
    renderSheet();
    $("#modal").classList.add("on");
    $("#modal").setAttribute("aria-hidden", "false");
    document.body.classList.add("lock");
    sync();
  }
  function closeModal() {
    stopPlayback();
    $("#modal").classList.remove("on");
    $("#modal").setAttribute("aria-hidden", "true");
    document.body.classList.remove("lock");
    S.panel = null;
  }
  function renderSheet() {
    var id = S.panel;
    if (!id) return;
    $("#sheetTitle").textContent = T.titles[id] || "";
    $("#sheetSub").textContent = T.subs[id] || "";
    $("#sheetBody").innerHTML = renderPanelBody(id);
    var btns = $$("#sheetBody [data-focus]");
    if (btns.length) { try { btns[0].focus({ preventScroll: true }); } catch (e) {} }
    paintAll();
  }

  function paintAll() {
    ["safe", "drawer", "exit"].forEach(function (t) { paint(t); });
  }
  function paint(t) {
    var disp = document.getElementById("disp-" + t);
    if (!disp) return;
    var v = S.entry[t] || "";
    var slots = disp.children;
    for (var i = 0; i < slots.length; i++) slots[i].textContent = v.charAt(i) || "";
  }

  /* ---------------- keypad ---------------- */

  function keypad(target, label) {
    var n = LEN[target];
    var slots = "";
    for (var i = 0; i < n; i++) slots += '<span class="slot"></span>';
    var keys = "";
    for (var k = 1; k <= 9; k++) keys += '<button class="kp-k" data-act="key" data-t="' + target + '" data-v="' + k + '">' + k + '</button>';
    keys += '<button class="kp-k fn" data-act="del" data-t="' + target + '">지우기</button>';
    keys += '<button class="kp-k" data-act="key" data-t="' + target + '" data-v="0">0</button>';
    keys += '<button class="kp-k go" data-act="enter" data-t="' + target + '">열기</button>';
    return '<div class="kp" id="kp-' + target + '">' +
      '<div class="kp-label">' + label + ' · ' + n + '자리</div>' +
      '<div class="kp-display" id="disp-' + target + '">' + slots + '</div>' +
      '<div class="kp-keys">' + keys + '</div>' +
      '<p class="kp-msg" id="msg-' + target + '"></p>' +
      '</div>';
  }

  function pressKey(t, v) {
    if (!LEN[t]) return;
    var cur = S.entry[t] || "";
    if (cur.length >= LEN[t]) return;
    S.entry[t] = cur + v;
    sfx("key");
    paint(t);
    var m = document.getElementById("msg-" + t); if (m) m.textContent = "";
  }
  function delKey(t) { S.entry[t] = (S.entry[t] || "").slice(0, -1); paint(t); sfx("key"); }

  function enterCode(t) {
    var v = S.entry[t] || "";
    var msg = document.getElementById("msg-" + t);
    if (v.length < LEN[t]) { if (msg) msg.textContent = LEN[t] + "자리를 모두 채워라."; sfx("err"); return; }
    if (v === CODES[t]) {
      S.entry[t] = "";
      if (t === "safe") {
        S.safe = true; sfx("open"); toast(T.rewards.safe);
      } else if (t === "drawer") {
        S.drawer = true; sfx("open"); toast(T.rewards.drawer);
      } else if (t === "exit") {
        S.exit = true; S.endedAt = Date.now(); crowd(); sfx("win");
        closeModal(); sync(); showWin(); return;
      }
      renderSheet(); sync();
      return;
    }
    S.tries[t]++;
    sfx("err");
    if (msg) msg.textContent = "삑 — 번호가 맞지 않는다.";
    var kp = document.getElementById("kp-" + t);
    if (kp) { kp.classList.remove("shake"); void kp.offsetWidth; kp.classList.add("shake"); }
    setTimeout(function () {
      S.entry[t] = ""; paint(t);
      var m2 = document.getElementById("msg-" + t);
      if (m2) m2.textContent = "다시 정리해 보자.";
    }, 800);
  }


  /* ---------------- radio playback ---------------- */
  function stopPlayback() {
    clearRadio();
    S.playing = false;
  }
  function playTape() {
    if (!S.tapeInserted) return;
    if (S.playing) { stopPlayback(); renderSheet(); return; }
    clearRadio();
    S.playing = true;
    var box = document.getElementById("subs");
    if (box) box.innerHTML = '<p class="sub-empty">…테이프가 돌아간다</p>';
    var pb = document.getElementById("playBtn");
    if (pb) pb.textContent = "■ 정지";
    radioMelody();
    VERSES.forEach(function (v, i) {
      radioTimers.push(setTimeout(function () {
        var b = document.getElementById("subs");
        if (!b) return;
        b.innerHTML = '<div class="sub-verse"><span class="sv-n">' + v.n + '절</span><p>' + v.air[0] + '<br>' + v.air[1] + '</p></div>';
        var nv = document.getElementById("nowv");
        if (nv) nv.textContent = "지금 " + v.n + " / 4 소절";
        sfx("tick");
      }, 500 + i * 2400));
    });
    radioTimers.push(setTimeout(function () {
      S.playing = false;
      S.tapePlayed = true;
      var b = document.getElementById("subs");
      if (b) b.innerHTML = allAir();
      var pb2 = document.getElementById("playBtn");
      if (pb2) pb2.textContent = "↻ 다시 듣기";
      var nv = document.getElementById("nowv");
      if (nv) nv.textContent = "재생 완료";
      sfx("ok");
      sync();
    }, 500 + 4 * 2400 + 700));
  }
  function allAir() {
    return VERSES.map(function (v) {
      return '<p class="sub-line"><b>' + v.n + '절</b> ' + v.air[0] + ' / ' + v.air[1] + '</p>';
    }).join("");
  }

  /* ---------------- panels ---------------- */

  /* ---------------- team panels ---------------- */
  var API = { keypad: keypad, allAir: allAir, stage: stage };
  function renderPanelBody(id) {
    var f = T.panels[id];
    return f ? f(S, IMG, API) : "";
  }

  function showWin() {
    var secs = Math.max(1, Math.round(((S.endedAt || Date.now()) - S.startAt) / 1000));
    var mm = String(Math.floor(secs / 60)).padStart(2, "0");
    var ss = String(secs % 60).padStart(2, "0");
    var tries = S.tries.safe + S.tries.drawer + S.tries.exit;
    var used = S.hints[1] + S.hints[2] + S.hints[3];
    $("#winChain").innerHTML = T.win.chain.map(function (c) {
      return '<div class="chain-item"><div class="cn">' + c.cn + '</div><div class="cv">' + c.cv + '</div><div class="cd">' + c.cd + '</div></div>';
    }).join("");
    $("#winStats").innerHTML =
      '<span>기록 <b>' + mm + ':' + ss + '</b></span>' +
      '<span>키패드 시도 <b>' + tries + '회</b></span>' +
      '<span>힌트 <b>' + used + '개</b></span>' +
      '<span>수집 <b>2 / 2</b></span>';
    $("#win").classList.add("on");
    $("#win").setAttribute("aria-hidden", "false");
    document.body.classList.add("lock");
    stopTimer();
  }

  function hideWin() {
    $("#win").classList.remove("on");
    $("#win").setAttribute("aria-hidden", "true");
    document.body.classList.remove("lock");
  }


  /* ---------------- timer ---------------- */
  var tickId = null;
  function startTimer() {
    if (tickId) clearInterval(tickId);
    tickId = setInterval(function () {
      if (!S.started || S.endedAt) return;
      var s = Math.round((Date.now() - S.startAt) / 1000);
      $("#clock").textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
    }, 1000);
  }
  function stopTimer() {
    if (tickId) { clearInterval(tickId); tickId = null; }
  }


  /* ---------------- reset ---------------- */
  function resetGame(silent) {
    stopPlayback();
    S.started = true; S.startAt = Date.now(); S.endedAt = 0;
    S.safe = false; S.drawer = false; S.exit = false;
    S.jerseyBack = false; S.bookPage = 1;
    S.tapeInserted = false; S.tapePlayed = false;
    S.hints = { 1: 0, 2: 0, 3: 0 };
    S.tries = { safe: 0, drawer: 0, exit: 0 };
    S.seen = {}; S.entry = { safe: "", drawer: "", exit: "" };
    S.selPlaque = 0;
    hideWin();
    closeModal();
    $("#clock").textContent = "00:00";
    startTimer();
    sync();
    if (!silent) toast("새 게임을 시작했다");
  }


  /* ---------------- static shell from team data ---------------- */
  function renderStatic() {
    document.title = T.meta.docTitle;
    $("#brandB").innerHTML = T.meta.brandHtml;
    $("#brandS").textContent = T.meta.subLine;
    $("#stages").innerHTML = T.meta.stages.map(function (n, i) {
      return '<span class="pill" data-st="' + (i + 1) + '">' + (i + 1) + ' ' + n + '</span>';
    }).join("");
    var scene = $("#scene");
    scene.setAttribute("aria-label", T.meta.sceneAria);
    scene.innerHTML = T.hotspots.map(function (h) {
      return '<button class="hotspot" data-obj="' + h.obj + '" style="--x:' + h.x + ';--y:' + h.y + ';--w:' + h.w + ';--h:' + h.h + '" aria-label="' + h.aria + '"><i class="dot"></i><span class="chip">' + h.chip + '</span></button>';
    }).join("");
    $("#objgrid").innerHTML = T.grid.map(function (g) {
      return '<button data-obj="' + g.obj + '"><span class="e">' + g.icon + '</span>' + g.label + '</button>';
    }).join("");
    $("#invBook").innerHTML = '<span class="ii">' + T.inventory.book.icon + '</span><span class="it">' + T.inventory.book.label + '</span>';
    $("#invTape").innerHTML = '<span class="ii">' + T.inventory.tape.icon + '</span><span class="it">' + T.inventory.tape.label + '</span>';
    $("#introCard").innerHTML = T.introHtml;
    $("#winLead").innerHTML = T.win.lead;
  }

  /* ---------------- events ---------------- */
  document.addEventListener("click", function (e) {
    var objBtn = e.target.closest ? e.target.closest("[data-obj]") : null;
    if (objBtn) {
      var oid = objBtn.getAttribute("data-obj");
      if (oid) { openPanel(oid); return; }
    }
    var el = e.target.closest ? e.target.closest("[data-act]") : null;
    if (!el) return;
    var act = el.getAttribute("data-act");
    switch (act) {
      case "start":
        $("#intro").style.display = "none";
        S.started = true; S.startAt = Date.now();
        startTimer(); sync();
        break;
      case "close": closeModal(); break;
      case "zoom": {
        S.zoom = !S.zoom;
        $("#stage").classList.toggle("zoomed", S.zoom);
        $("#zoomBtn").textContent = S.zoom ? "🔍 축소" : "🔍 확대";
        break;
      }
      case "labels": {
        S.labels = !S.labels;
        document.body.classList.toggle("showlabels", S.labels);
        $("#labelBtn").textContent = S.labels ? "단서 이름 숨기기" : "단서 이름 표시";
        break;
      }
      case "sound": {
        S.sound = !S.sound;
        $("#soundBtn").textContent = S.sound ? "🔊 소리" : "🔇 소리";
        $("#soundBtn").classList.toggle("on", S.sound);
        $("#soundBtn").setAttribute("aria-pressed", S.sound ? "true" : "false");
        if (S.sound) sfx("ok");
        break;
      }
      case "hints": openPanel("hints"); break;
      case "hint": {
        var i = +el.getAttribute("data-i");
        S.hints[i] = Math.min(3, S.hints[i] + 1);
        renderSheet(); sync();
        break;
      }
      case "reset": {
        if (confirm("처음부터 다시 시작할까요? 지금까지의 진행이 사라집니다.")) resetGame();
        break;
      }
      case "again": resetGame(); break;
      case "look": hideWin(); break;
      case "flip": {
        S.jerseyBack = !S.jerseyBack;
        var fl = $("#sheetBody .flip");
        if (fl) fl.classList.toggle("back", S.jerseyBack);
        el.textContent = S.jerseyBack ? "앞면으로 되돌리기" : "유니폼 뒤집기";
        var nt = $("#sheetBody .note");
        if (nt) {
          nt.innerHTML = S.jerseyBack
            ? "안쪽 라벨은 이름이 아니라 <b>1986 추모 · KBO 최초 영구결번</b>. 옆에 달린 태그가 번호를 세 자리로 적으라고 말한다. 이제 이 이름이 누구인지 찾으면 된다."
            : "가슴에는 <b>Y.S.KIM</b>만 남아 있고, 등번호가 있던 자리는 오려져 있다. 액자를 열어 안쪽을 볼 수 있을 것 같다.";
        }
        sfx("tick");
        break;
      }
      case "key": pressKey(el.getAttribute("data-t"), el.getAttribute("data-v")); break;
      case "del": delKey(el.getAttribute("data-t")); break;
      case "enter": enterCode(el.getAttribute("data-t")); break;
      case "book": S.bookPage = 1; openPanel("book"); break;
      case "bookTab": S.bookPage = +el.getAttribute("data-page"); renderSheet(); break;
      case "tape": openPanel("tape"); break;
      case "goRadio": openPanel("radio"); break;
      case "insert": S.tapeInserted = true; S.tapePlayed = false; sfx("ok"); toast("테이프를 넣었다"); renderSheet(); break;
      case "play": playTape(); break;
      case "compare": openPanel("compare"); break;
      case "plaque": {
        var y = +el.getAttribute("data-year");
        var hit = null;
        for (var q = 0; q < KS.length; q++) if (KS[q].year === y) hit = KS[q];
        $$(".tpl").forEach(function (b) { b.classList.toggle("sel", +b.getAttribute("data-year") === y); });
        var info = document.getElementById("plaqueInfo");
        if (info && hit) info.innerHTML = '<b>' + hit.year + '</b> 한국시리즈 우승 · 상대 <b>' + hit.opp + '</b>';
        sfx("tick");
        break;
      }
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if ($("#modal").classList.contains("on")) closeModal(); return; }
    var open = ["safe", "drawer", "exit"].filter(function (t) { return document.getElementById("kp-" + t); });
    if (!open.length) return;
    var t = open[0];
    if (/^[0-9]$/.test(e.key)) { pressKey(t, e.key); e.preventDefault(); }
    else if (e.key === "Backspace") { delKey(t); e.preventDefault(); }
    else if (e.key === "Enter") { enterCode(t); e.preventDefault(); }
  });

  $("#modal").addEventListener("click", function (e) {
    if (e.target === this) closeModal();
  });


  /* ---------------- boot ---------------- */
  $("#stage").addEventListener("scroll", function () {}, { passive: true });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && $("#win").classList.contains("on")) hideWin();
  });
  renderStatic();
  sync();
})();
