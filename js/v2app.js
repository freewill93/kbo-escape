/* v2app.js — 서버 API(/api/rooms)에서 방을 받아 play.html에서 플레이하게 하는 DOM 레이어.
   게임 규칙은 js/v2core.cjs(window.V2CORE)가 담당하고, 여기서는 화면 렌더링만 한다.
   정적 파일 직접 열람은 지원하지 않는다. node server/server.cjs 로 서버를 띄워야 한다. */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };

  var els = {
    roomSub: $('#roomSub'), stageList: $('#stageList'), clock: $('#clock'),
    pickerWrap: $('#pickerWrap'), pickerCount: $('#pickerCount'), roomPick: $('#roomPick'),
    roomWrap: $('#roomWrap'),
    stageTitle: $('#stageTitle'), stageBadge: $('#stageBadge'), stageQuestion: $('#stageQuestion'),
    answerInput: $('#answerInput'), submitBtn: $('#submitBtn'),
    lockout: $('#lockout'), feedback: $('#feedback'),
    propList: $('#propList'), propCount: $('#propCount'),
    codeTable: $('#codeTable'), hintList: $('#hintList'), hintCount: $('#hintCount'), hintBtn: $('#hintBtn'),
    factList: $('#factList'), factStage: $('#factStage'),
    winView: $('#winView'), winStats: $('#winStats'), againBtn: $('#againBtn'),
  };

  var game = null;
  var startAt = 0;
  var ticker = null;

  function fmtClock(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- 방 목록(시드 고르기) ---------- */
  function showPicker(manifest, error) {
    els.pickerWrap.hidden = false;
    els.roomWrap.hidden = true;
    if (error) {
      els.roomPick.innerHTML = '<p class="dim">방 목록을 불러오지 못했습니다: ' + esc(error) + '</p>';
      return;
    }
    els.pickerCount.textContent = manifest.rooms.length + '개';
    els.roomPick.innerHTML = manifest.rooms.map(function (r) {
      return '<a href="play.html?seed=' + r.seed + '">시드 ' + r.seed +
        '<br><span class="dim" style="font-size:11.5px">유형 ' + r.types.join('·') + '</span></a>';
    }).join('');
  }

  /* ---------- 렌더링 ---------- */
  function renderStages(now) {
    var st = V2CORE.stageStatus(game, now);
    els.stageList.innerHTML = st.map(function (s) {
      var cls = 'stage-chip' + (s.solved ? ' done' : s.active ? ' on' : '');
      return '<span class="' + cls + '">' + s.n + ' ' + esc(s.title) + (s.solved ? ' ✓' : '') + '</span>';
    }).join('');
  }

  function renderStage() {
    var stage = V2CORE.currentStage(game);
    els.stageTitle.textContent = stage.n + '단계 · ' + stage.title;
    els.stageBadge.textContent = stage.n + ' / ' + game.room.stages.length;
    els.stageQuestion.textContent = stage.puzzle && stage.puzzle.question ? stage.puzzle.question : '';
  }

  function renderProps() {
    var props = V2CORE.visibleProps(game);
    els.propCount.textContent = props.length + '개 (구역 1~' + game.zonesOpen + ')';
    els.propList.innerHTML = props.map(function (p) {
      return '<div class="prop-card card" style="padding:10px 12px">' +
        '<div class="card-h"><span>' + esc(p.title) + '</span><span class="prop-zone">구역 ' + p.zone + '</span></div>' +
        '<pre>' + esc(p.content) + '</pre></div>';
    }).join('');
  }

  function renderCodeTable() {
    var ct = game.room.codeTable || {};
    els.codeTable.innerHTML = Object.keys(ct).map(function (name) {
      return '<span>' + esc(name) + '</span><b>' + esc(ct[name]) + '</b>';
    }).join('');
  }

  function renderHints() {
    var stage = V2CORE.currentStage(game);
    var revealed = game.hints[game.current];
    var total = (stage.hints || []).length;
    els.hintCount.textContent = revealed + ' / ' + total;
    var html = '';
    for (var i = 0; i < revealed; i++) {
      html += '<div class="hint-item">힌트 ' + (i + 1) + '단 · ' + esc(stage.hints[i].text) + '</div>';
    }
    els.hintList.innerHTML = html;
    els.hintBtn.disabled = revealed >= total;
  }

  function renderFacts() {
    var facts = V2CORE.factsStatus(game);
    els.factStage.textContent = (game.current + 1) + '단계 기준';
    els.factList.innerHTML = facts.map(function (f) {
      return '<div class="fact-item">[' + esc(f.label) + '] ' + esc(f.id) +
        ' — <a href="' + esc(f.source) + '" target="_blank" rel="noopener">출처</a></div>';
    }).join('');
  }

  function renderAll(now) {
    renderStages(now);
    renderStage();
    renderProps();
    renderCodeTable();
    renderHints();
    renderFacts();
    renderLock(now || Date.now());
  }

  function renderLock(now) {
    var st = V2CORE.stageStatus(game, now)[game.current];
    if (st && st.locked) {
      els.lockout.hidden = false;
      els.lockout.textContent = '오답 5회로 잠겼습니다. ' + Math.ceil(st.remainingMs / 1000) + '초 뒤에 다시 입력할 수 있습니다.';
      els.answerInput.disabled = true;
      els.submitBtn.disabled = true;
    } else {
      els.lockout.hidden = true;
      els.answerInput.disabled = false;
      els.submitBtn.disabled = false;
    }
  }

  function feedback(msg, ok) {
    els.feedback.textContent = msg;
    els.feedback.className = 'feedback ' + (ok ? 'ok' : 'bad');
  }

  function showWin() {
    var elapsed = Date.now() - startAt;
    els.roomWrap.hidden = true;
    els.winView.hidden = false;
    var hintTotal = game.hints.reduce(function (a, b) { return a + b; }, 0);
    els.winStats.textContent = '시드 ' + game.room.seed + ' 탈출 — 걸린 시간 ' + fmtClock(elapsed) +
      ', 오답 ' + game.wrongTotal + '회, 힌트 ' + hintTotal + '개 사용.';
    els.againBtn.href = 'play.html?seed=' + game.room.seed;
  }

  /* ---------- 입력 ---------- */
  function onSubmit() {
    if (!game) return;
    var r = V2CORE.submitAnswer(game, els.answerInput.value, Date.now());
    els.answerInput.value = '';
    if (r.result === 'correct') {
      feedback(r.escaped ? '마지막 자물쇠가 열렸습니다!' : '열렸습니다. 다음 구역이 열렸습니다.', true);
      if (r.escaped) { renderAll(Date.now()); showWin(); return; }
    } else if (r.result === 'wrong') {
      feedback('아닙니다. 남은 시도 ' + r.attemptsLeft + '회.', false);
    } else if (r.result === 'locked') {
      if (r.autoHint) feedback('오답 5회 — 60초 동안 잠기고 힌트 1단을 공개했습니다.', false);
      else feedback('잠겨 있습니다. ' + Math.ceil((r.remainingMs || 0) / 1000) + '초 뒤에 다시 시도하세요.', false);
    } else if (r.result === 'escaped') {
      showWin(); return;
    }
    renderAll(Date.now());
  }

  function onHint() {
    if (!game) return;
    var h = V2CORE.requestHint(game);
    if (h) feedback('힌트 ' + h.tier + '단을 열었습니다.', true);
    renderHints();
  }

  /* ---------- 부팅 ---------- */
  function start(room) {
    game = V2CORE.createGame(room);
    startAt = Date.now();
    els.roomSub.textContent = '시드 ' + room.seed + ' · ' + room.team;
    els.pickerWrap.hidden = true;
    els.winView.hidden = true;
    els.roomWrap.hidden = false;
    renderAll(Date.now());
    els.answerInput.focus();
  }

  function boot() {
    els.submitBtn.addEventListener('click', onSubmit);
    els.answerInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') onSubmit(); });
    els.hintBtn.addEventListener('click', onHint);
    ticker = setInterval(function () {
      if (game && !game.escaped) {
        els.clock.textContent = fmtClock(Date.now() - startAt);
        renderLock(Date.now());
      }
    }, 1000);

    var seed = new URLSearchParams(location.search).get('seed');
    fetch('/api/rooms').then(function (res) {
      if (!res.ok) throw new Error('/api/rooms ' + res.status);
      return res.json();
    }).then(function (manifest) {
      if (!seed) { showPicker(manifest); return; }
      var entry = (manifest.rooms || []).find(function (r) { return String(r.seed) === String(seed); });
      if (!entry) { showPicker(manifest, '시드 ' + seed + ' 방이 없습니다. 아래에서 고르세요.'); return; }
      fetch('/api/rooms/' + encodeURIComponent(seed)).then(function (res) {
        if (!res.ok) throw new Error('/api/rooms/' + seed + ' ' + res.status);
        return res.json();
      }).then(start).catch(function (e) { showPicker(manifest, e.message); });
    }).catch(function (e) { showPicker({ rooms: [] }, e.message); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
