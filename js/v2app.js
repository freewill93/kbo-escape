/* v2app.js — 서버 API 기반 플레이 DOM 레이어.
   게임 상태와 정답 검증은 서버(server/server.cjs + js/v2core.cjs)가 들고 있고,
   클라이언트는 세션 뷰를 렌더링하고 입력만 보낸다. 정답·미공개 힌트는 클라이언트에 오지 않는다.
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

  var sessionId = null;
  var view = null;
  var lockUntil = 0;   // 현재 단계 잠금 해제 시각(화면 카운트다운용, 권위는 서버)
  var startAt = 0;
  var ticker = null;

  function api(path, options) {
    return fetch(path, options).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) {
          var e = new Error(body.error || ('HTTP ' + res.status));
          e.status = res.status;
          throw e;
        }
        return body;
      });
    });
  }

  function post(path, obj) {
    return api(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obj || {}),
    });
  }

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

  function loadPicker(error) {
    api('/api/rooms').then(function (manifest) {
      showPicker(manifest, error);
    }).catch(function (e) {
      showPicker({ rooms: [] }, error || e.message);
    });
  }

  /* ---------- 렌더링(뷰 → 화면) ---------- */
  function currentChip() {
    return view.stages[view.current];
  }

  function renderStages() {
    els.stageList.innerHTML = view.stages.map(function (s) {
      var cls = 'stage-chip' + (s.solved ? ' done' : s.active ? ' on' : '');
      return '<span class="' + cls + '">' + s.n + ' ' + esc(s.title) +
        (s.solved ? ' ✓' : (s.locked ? ' 🔒' : '')) + '</span>';
    }).join('');
  }

  function renderStage() {
    var chip = currentChip();
    els.stageTitle.textContent = chip.n + '단계 · ' + chip.title;
    els.stageBadge.textContent = chip.n + ' / ' + view.stageCount;
    els.stageQuestion.textContent = view.question || '';
  }

  function renderProps() {
    els.propCount.textContent = view.props.length + '개 (구역 1~' + view.zonesOpen + ')';
    els.propList.innerHTML = view.props.map(function (p) {
      return '<div class="prop-card card" style="padding:10px 12px">' +
        '<div class="card-h"><span>' + esc(p.title) + '</span><span class="prop-zone">구역 ' + p.zone + '</span></div>' +
        '<pre>' + esc(p.content) + '</pre></div>';
    }).join('');
  }

  function renderCodeTable() {
    var ct = view.codeTable || {};
    els.codeTable.innerHTML = Object.keys(ct).map(function (name) {
      return '<span>' + esc(name) + '</span><b>' + esc(ct[name]) + '</b>';
    }).join('');
  }

  function renderHints() {
    els.hintCount.textContent = view.hints.revealed + ' / ' + view.hints.total;
    els.hintList.innerHTML = view.hints.texts.map(function (t, i) {
      return '<div class="hint-item">힌트 ' + (i + 1) + '단 · ' + esc(t) + '</div>';
    }).join('');
    els.hintBtn.disabled = view.hints.revealed >= view.hints.total;
  }

  function renderFacts() {
    els.factStage.textContent = (view.current + 1) + '단계 기준';
    els.factList.innerHTML = view.facts.map(function (f) {
      return '<div class="fact-item">[' + esc(f.label) + '] ' + esc(f.id) +
        ' — <a href="' + esc(f.source) + '" target="_blank" rel="noopener">출처</a></div>';
    }).join('');
  }

  function renderLock(now) {
    var chip = currentChip();
    if (chip && chip.locked && now < lockUntil) {
      els.lockout.hidden = false;
      els.lockout.textContent = '오답 ' + view.attemptLimit + '회로 잠겼습니다. ' +
        Math.ceil((lockUntil - now) / 1000) + '초 뒤에 다시 입력할 수 있습니다.';
      els.answerInput.disabled = true;
      els.submitBtn.disabled = true;
    } else {
      els.lockout.hidden = true;
      els.answerInput.disabled = false;
      els.submitBtn.disabled = false;
    }
  }

  function renderAll() {
    var chip = currentChip();
    lockUntil = chip && chip.locked ? Date.now() + (chip.remainingMs || 0) : 0;
    renderStages();
    renderStage();
    renderProps();
    renderCodeTable();
    renderHints();
    renderFacts();
    renderLock(Date.now());
  }

  function feedback(msg, ok) {
    els.feedback.textContent = msg;
    els.feedback.className = 'feedback ' + (ok ? 'ok' : 'bad');
  }

  function showWin() {
    var elapsed = Date.now() - startAt;
    els.roomWrap.hidden = true;
    els.winView.hidden = false;
    els.winStats.textContent = '시드 ' + view.seed + ' 탈출 — 걸린 시간 ' + fmtClock(elapsed) +
      ', 오답 ' + view.wrongTotal + '회, 힌트 ' + view.hintsUsed + '개 사용.';
    els.againBtn.href = 'play.html?seed=' + view.seed;
  }

  /* ---------- 입력(서버 왕복) ---------- */
  function onSubmit() {
    if (!sessionId || !view || view.escaped) return;
    var answer = els.answerInput.value;
    els.answerInput.value = '';
    post('/api/sessions/' + sessionId + '/guess', { answer: answer }).then(function (r) {
      view = r.view;
      if (r.result === 'correct') {
        feedback(view.escaped ? '마지막 자물쇠가 열렸습니다!' : '열렸습니다. 다음 구역이 열렸습니다.', true);
      } else if (r.result === 'wrong') {
        feedback('아닙니다. 남은 시도 ' + r.attemptsLeft + '회.', false);
      } else if (r.result === 'locked') {
        if (r.autoHint) feedback('오답 ' + view.attemptLimit + '회 — 60초 동안 잠기고 힌트 1단을 공개했습니다.', false);
        else feedback('잠겨 있습니다. ' + Math.ceil((r.remainingMs || 0) / 1000) + '초 뒤에 다시 시도하세요.', false);
      }
      renderAll();
      if (view.escaped) showWin();
    }).catch(function (e) {
      feedback('서버 오류: ' + e.message, false);
    });
  }

  function onHint() {
    if (!sessionId || !view) return;
    post('/api/sessions/' + sessionId + '/hint').then(function (r) {
      view = r.view;
      if (r.hint) feedback('힌트 ' + r.hint.tier + '단을 열었습니다.', true);
      renderAll();
    }).catch(function (e) {
      feedback('서버 오류: ' + e.message, false);
    });
  }

  /* ---------- 부팅 ---------- */
  function start(sid, firstView) {
    sessionId = sid;
    view = firstView;
    startAt = Date.now();
    els.roomSub.textContent = '시드 ' + view.seed + ' · ' + view.team;
    els.pickerWrap.hidden = true;
    els.winView.hidden = true;
    els.roomWrap.hidden = false;
    renderAll();
    els.answerInput.focus();
  }

  function boot() {
    els.submitBtn.addEventListener('click', onSubmit);
    els.answerInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') onSubmit(); });
    els.hintBtn.addEventListener('click', onHint);
    ticker = setInterval(function () {
      if (view && !view.escaped) {
        els.clock.textContent = fmtClock(Date.now() - startAt);
        renderLock(Date.now());
      }
    }, 1000);

    var seed = new URLSearchParams(location.search).get('seed');
    if (!seed) { loadPicker(); return; }
    post('/api/rooms/' + encodeURIComponent(seed) + '/session').then(function (r) {
      start(r.sessionId, r.view);
    }).catch(function (e) {
      loadPicker(e.status === 404
        ? '시드 ' + seed + ' 방이 없습니다. 아래에서 고르세요.'
        : '방을 열지 못했습니다: ' + e.message);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
