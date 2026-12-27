'use strict';
const B = window.KboBuilder;
const root = document.getElementById('playRoot');
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
let game = null, stage = 0, left = 0, timer = null, wrong = 0, hints = 0, startedAt = 0, over = false;
let boardState = null, session = null, state = null, deadline = 0, busy = false;
const room = new URLSearchParams(location.search).get('room');
const REPORT_ISSUES = 'https://github.com/freewill93/kbo-escape/issues/new';
function reportUrl(roomId) {
  const id = typeof roomId === 'string' && /^[A-Za-z0-9_-]{22}$/.test(roomId) ? roomId : '';
  const title = id ? '[신고] 공유 방 ' + id + ' 콘텐츠 신고' : '[신고] 공유 방 콘텐츠 신고';
  const body = ['방 ID: ' + (id || '(플레이 화면 주소의 room 값)'),
    '방 링크: ' + (id ? location.origin + location.pathname + '?room=' + id : '(play.html?room=... 주소 전체)'),
    '문제 내용과 사유: ', '결과 받을 연락 방법(이슈 댓글 또는 이메일): '].join('\n');
  return REPORT_ISSUES + '?' + new URLSearchParams({ title, body }).toString();
}
const reportLink = document.getElementById('reportLink');
if (reportLink) reportLink.href = reportUrl(room);
async function api(url, body) {
  const response = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '다시 시도해 주세요.');
  return data;
}
function sync(next) {
  state = next; stage = next.stage; left = next.remainingSec; wrong = next.wrong; hints = next.hints;
  deadline = Date.now() + left * 1000; inventory = next.inventory;
  codeTablePlacement = next.placement ? Object.fromEntries(game.ct.names.map((n, i) => [n, next.placement[i]])) : null;
  const clock = document.getElementById('clock'); if (clock) clock.textContent = fmt(left);
  if (next.win || next.expired) {
    const dialog = document.getElementById('revisitDialog'); if (dialog.open) dialog.close();
    if (memo.open) memo.close();
    end(next.win);
  }
}
async function move(action, fields = {}) {
  if (busy || over) return null;
  busy = true;
  try {
    const data = await api('/api/community/sessions/' + session + '/' + action, { ...fields, stage });
    sync(data.state);
    return over ? null : data;
  } catch (e) { toast(e.message, 'bad'); return null; }
  finally { busy = false; }
}
let inventory = []; // 단계 보상으로 얻은 아이템
let codeTablePlacement = null; // 처음 한 번 조합해 확정한 코드표 (이름->숫자)

function toast(msg, kind) {
  const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg;
  document.getElementById('toasts').appendChild(t); setTimeout(() => t.remove(), 3600);
}
function fmt(s) { s = Math.max(0, s); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function hero(bg, kicker, title, body, extra) {
  return '<section class="play-hero"><img alt="" src="' + B.bgUrl(bg) + '"><div class="shade"></div>' +
    '<div class="hero-text"><p class="kicker">' + esc(kicker) + '</p><h1>' + esc(title) + '</h1><p>' + esc(body) + '</p>' + (extra || '') + '</div></section>';
}
const memo = document.getElementById('memoDialog'), memoText = document.getElementById('memoText');
root.addEventListener('click', e => {
  if (e.target.closest('[data-memo]') && !over && !memo.open) memo.showModal();
});
function hud() {
  return '<div class="hud"><ol class="ribbon">' + game.s.map((s, i) =>
    '<li class="' + (i < stage ? 'done' : i === stage ? 'now' : '') + '">' + (i < stage ? '<button class="btn small ghost" data-revisit="' + i + '">🔓 ' + esc(s.l) + ' 단서</button>' : '🔒 ' + esc(s.l)) + '</li>').join('') +
    '</ol><span class="clock' + (left <= 60 ? ' danger' : '') + '" id="clock">' + fmt(left) + '</span><button type="button" class="btn small ghost" data-memo>📝 메모</button></div>';
}
function renderIntro() {
  root.innerHTML = hero(game.ib, '방탈출 · ' + game.s.length + '개의 자물쇠 · ' + game.m + '분', game.t,
    (game.i || '단서를 모아 탈출하자.') + (game.ct ? ' 먼저 코드표를 한 번 조합해 확정하면, 이후 단계에서는 조회만 하면 됩니다. 자물쇠를 열면 다음 단계에 쓸 아이템이 나옵니다.' : ''),
    '<div class="actions"><button class="btn primary" id="startBtn">게임 시작</button><a class="btn ghost" href="builder.html">나도 게임 만들기</a></div>');
  document.getElementById('startBtn').onclick = start;
}
async function start() {
  const startBtn = document.getElementById('startBtn'); startBtn.disabled = true;
  try {
    const data = await api('/api/community/rooms/' + encodeURIComponent(room) + '/session', {});
    session = data.sid; memoText.value = ''; over = false; startedAt = Date.now(); sync(data.state);
    clearInterval(timer);
    timer = setInterval(async () => {
      if (over) return;
      left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      const c = document.getElementById('clock');
      if (c) { c.textContent = fmt(left); c.classList.toggle('danger', left <= 60); }
      if (left <= 0 && !busy) {
        busy = true;
        try { sync((await api('/api/community/sessions/' + session)).state); }
        catch (e) { clearInterval(timer); toast('서버에 다시 연결한 뒤 재도전해 주세요.', 'bad'); }
        finally { busy = false; }
      }
    }, 1000);
    renderCodeTableGate();
  } catch (e) { startBtn.disabled = false; toast(e.message, 'bad'); }
}
function bindRevisit() {
  root.querySelectorAll('[data-revisit]').forEach(btn => btn.onclick = async () => {
    if (busy || over) return;
    busy = true;
    try {
      const data = await api('/api/community/sessions/' + session + '/revisit', { stage: Number(btn.dataset.revisit) });
      sync(data.state);
      if (!data.clue || over) return;
      document.getElementById('revisitBody').textContent = data.clue.c + (data.clue.hiddenClue ? '\n\n' + data.clue.hiddenClue : '');
      const dialog = document.getElementById('revisitDialog'); if (!dialog.open) dialog.showModal();
    } catch (e) { toast(e.message, 'bad'); } finally { busy = false; }
  });
}
function inventoryHtml() {
  if (!inventory.length && !codeTablePlacement) return '';
  let html = '';
  if (inventory.length) {
    const last = inventory[inventory.length - 1];
    html += '<div class="inventory-box"><b>🎒 보유 아이템</b> ' +
      inventory.map(r => esc(r.t)).join(' · ') +
      '<br>방금 얻은 <b>' + esc(last.t) + '</b>: ' + esc(last.b) + '</div>';
  }
  if (codeTablePlacement) {
    html += '<details class="codetable-box"><summary>📋 확정된 코드표 보기 (조회만 하면 됩니다)</summary><div class="ct-grid">' +
      game.ct.names.map(n => '<span class="ct-cell">' + esc(n) + ' <b>' + codeTablePlacement[n] + '</b></span>').join('') +
      '</div></details>';
  }
  return html;
}
/* 게임 전체 코드표: 처음 한 번만 클루로 조합하면 확정된다. */
function renderCodeTableGate() {
  const names = game.ct.names;
  boardState = { slots: Array(10).fill(null), selected: null,
    clues: B.CodeBoard.expandClues(names, game.ct.bc), deck: window.KboClueDeck.create() };
  root.innerHTML = hero(game.ib, '먼저 코드표 확정', '🧩 코드표 조합 (한 번만)',
    '클루 카드를 전부 만족하게 숫자 타일 0~9를 이름 옆에 배치하세요. 한 번 맞추면 코드표가 확정되어 이후 단계에서는 이름→숫자 조회만 하면 됩니다.') + hud() +
    '<section class="card"><h2>클루 카드</h2><div id="boardClues"></div>' +
    '<div class="board-names" id="boardNames"></div><div class="tile-tray" id="tileTray"></div>' +
    '<div class="play-actions"><button class="btn primary" id="boardSubmit">이 배치로 코드표 확정</button></div>' +
    '<p class="dim">숫자 타일을 누른 뒤 이름 옆 칸을 누르세요. 칸을 다시 누르면 타일이 돌아옵니다. 틀리면 -15초입니다.</p></section>';
  window.scrollTo({ top: 0 });
  bindBoard({ names }, async () => {
    const r = await move('board', { placement: boardState.slots });
    if (!r) return;
    if (r.result !== 'correct') return toast(r.result === 'locked' ? '잠시 잠겼습니다. 잠금이 풀리면 다시 시도하세요.' : '배치가 맞지 않습니다 (-15초).', 'bad');
    toast('📋 코드표 확정! 이후에는 조회만 하면 됩니다.', 'good');
    renderStage();
  });
}
function renderStage() {
  const st = state.active;
  boardState = null;
  let answerHtml = '';
  if (st.y === 'code' || st.y === 'calc') {
    answerHtml = '<div class="code-display" id="codeDisplay">' + '·'.repeat(st.n) + '</div>' +
      '<div class="keypad">' + [1,2,3,4,5,6,7,8,9,'지움',0,'입력'].map(k => '<button data-k="' + k + '">' + k + '</button>').join('') + '</div>';
  } else if (st.y === 'word') {
    answerHtml = '<div class="answer-row"><input id="wordInput" autocomplete="off" placeholder="정답 단어 입력"><button class="btn primary" id="wordSubmit">입력</button></div>';
  } else if (st.y === 'choice') {
    answerHtml = '<div class="choice-list">' + st.opts.map((o, i) => '<button class="btn" data-choice="' + i + '">' + (i + 1) + '. ' + esc(o) + '</button>').join('') + '</div>';
  } else if (st.y === 'board') {
    boardState = { slots: Array(st.names.length).fill(null), selected: null,
      clues: st.bc && B.CodeBoard ? B.CodeBoard.expandClues(st.names, st.bc) : [] };
    answerHtml = (boardState.clues.length ? '<div id="boardClues"></div>' : '') +
      '<div class="board-names" id="boardNames"></div><div class="tile-tray" id="tileTray"></div>' +
      '<div class="play-actions"><button class="btn primary" id="boardSubmit">배치 제출</button></div>' +
      '<p class="dim">숫자 타일을 누른 뒤 이름 옆 칸을 누르세요. 칸을 다시 누르면 타일이 돌아옵니다.</p>';
  } else if (st.y === 'hidden') {
    answerHtml = '<p class="dim">도구 상자에서 알맞은 도구를 골라 숨은 단서를 찾으세요.</p>' +
      '<div class="tool-row">' + Object.entries(B.TOOLS).map(([id, t]) =>
        '<button class="btn tool-btn" data-tool="' + id + '">' + esc(t.title) + '<span>' + esc(t.desc) + '</span></button>').join('') + '</div>' +
      '<p class="dim" id="toolMsg" aria-live="polite"></p>' +
      '<div id="hiddenClueBox" hidden><h2>숨은 단서</h2><div class="clue-paper hidden-clue" id="hiddenClueText"></div></div>' +
      '<div id="hiddenCodeWrap" hidden><div class="code-display" id="codeDisplay">' + '·'.repeat(st.n) + '</div>' +
      '<div class="keypad">' + [1,2,3,4,5,6,7,8,9,'지움',0,'입력'].map(k => '<button data-k="' + k + '">' + k + '</button>').join('') + '</div></div>';
  }
  root.innerHTML = hero(st.b, (stage + 1) + ' / ' + game.s.length + '단계', '🔒 ' + st.l, B.PUZZLE_TYPES[st.y].desc) + hud() +
    '<section class="card">' + inventoryHtml() + '<h2>단서</h2><div class="clue-paper">' + esc(st.c) + '</div>' +
    (st.y === 'calc' ? '<p class="dim">계산식: <b>' + esc(st.e) + '</b></p>' : '') + answerHtml +
    (st.hasHint ? '<div class="actions"><button class="btn ghost" id="hintBtn"' + (st.hint ? ' disabled' : '') + '>💡 힌트 (-1분)</button></div><p class="dim" id="hintText" aria-live="polite">' + esc(st.hint) + '</p>' : '') +
    '</section>';
  window.scrollTo({ top: 0 });
  const hintBtn = document.getElementById('hintBtn');
  if (hintBtn) hintBtn.onclick = async () => {
    const data = await move('hint');
    if (!data) return;
    hintBtn.disabled = true;
    document.getElementById('hintText').textContent = state.active.hint || '';
  };
  bindRevisit();
  if (st.y === 'code' || st.y === 'calc') bindKeypad(st);
  if (st.y === 'word') {
    const submit = () => attempt(st, document.getElementById('wordInput').value);
    document.getElementById('wordSubmit').onclick = submit;
    document.getElementById('wordInput').addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  }
  if (st.y === 'choice') root.querySelectorAll('[data-choice]').forEach(b => b.onclick = () => attempt(st, b.dataset.choice));
  if (st.y === 'board') bindBoard(st);
  if (st.y === 'hidden') bindHidden(st);
}
function bindHidden(st) {
  bindKeypad(st); // 코드 입력칸은 숨은 단서가 공개될 때까지 hidden 상태
  root.querySelectorAll('[data-tool]').forEach(b => b.onclick = async () => {
    const r = await move('tool', { tool: b.dataset.tool });
    if (!r) return;
    const msg = document.getElementById('toolMsg');
    if (r.result !== 'found') { msg.textContent = '이 도구에는 반응이 없습니다.'; b.classList.add('tried'); return; }
    msg.textContent = '숨은 단서를 찾았습니다!';
    document.getElementById('hiddenClueText').textContent = state.active.hiddenClue;
    document.getElementById('hiddenClueBox').hidden = false;
    document.getElementById('hiddenCodeWrap').hidden = false;
    root.querySelectorAll('[data-tool]').forEach(x => { x.disabled = true; x.classList.toggle('sel', x === b); });
  });
}

function bindKeypad(st) {
  let input = '';
  const draw = () => { document.getElementById('codeDisplay').textContent = input.padEnd(st.n, '·'); };
  root.querySelectorAll('.keypad button').forEach(b => b.onclick = () => {
    const k = b.dataset.k;
    if (k === '지움') input = input.slice(0, -1);
    else if (k === '입력') { if (input.length < st.n) return toast('자릿수가 모자랍니다.', 'bad'); attempt(st, input); input = ''; }
    else if (input.length < st.n) input += k;
    draw();
  });
  draw();
}
function bindBoard(st, onSubmit) {
  const draw = () => {
    const clueBox = document.getElementById('boardClues');
    if (clueBox && boardState.clues.length) {
      const placement = {};
      st.names.forEach((name, i) => placement[name] = boardState.slots[i]);
      const ok = boardState.clues.map(c => B.CodeBoard.clueSatisfied(c, placement));
      if (boardState.deck) window.KboClueDeck.render(clueBox, boardState.deck, boardState.clues, ok);
      else {
        const okCount = ok.filter(Boolean).length;
        clueBox.innerHTML = '<p class="dim">클루 ' + okCount + '/' + boardState.clues.length + ' 성립 중' +
          (okCount === boardState.clues.length ? ' — 지금 제출하면 됩니다!' : ' — 클루를 전부 만족하는 배치는 하나뿐입니다.') + '</p>' +
          '<div class="clue-cards">' + boardState.clues.map((c, i) =>
            '<div class="clue-card' + (ok[i] ? ' ok' : '') + '"><span class="clue-mark">' + (ok[i] ? '✅' : '⬜') + '</span>' + esc(c.text) + '</div>').join('') + '</div>';
      }
    }
    document.getElementById('boardNames').innerHTML = st.names.map((name, i) =>
      '<div class="board-row"><span>' + esc(name) + '</span><button class="board-slot" data-slot="' + i + '">' + (boardState.slots[i] === null ? '·' : boardState.slots[i]) + '</button></div>').join('');
    const used = new Set(boardState.slots.filter(x => x !== null));
    document.getElementById('tileTray').innerHTML = [0,1,2,3,4,5,6,7,8,9].map(d =>
      '<button class="tile' + (used.has(d) ? ' used' : '') + (boardState.selected === d ? ' sel' : '') + '" data-tile="' + d + '" ' + (used.has(d) ? 'disabled' : '') + '>' + d + '</button>').join('');
    root.querySelectorAll('[data-tile]').forEach(b => b.onclick = () => { boardState.selected = Number(b.dataset.tile); draw(); });
    root.querySelectorAll('[data-slot]').forEach(b => b.onclick = () => {
      const i = Number(b.dataset.slot);
      if (boardState.slots[i] !== null) { boardState.selected = boardState.slots[i]; boardState.slots[i] = null; }
      else if (boardState.selected !== null) { boardState.slots[i] = boardState.selected; boardState.selected = null; }
      draw();
    });
  };
  document.getElementById('boardSubmit').onclick = () => {
    if (boardState.slots.some(x => x === null)) return toast('모든 이름에 숫자를 배치하세요.', 'bad');
    if (onSubmit) return onSubmit();
    attempt(st, boardState.slots.join(''));
  };
  draw();
}
async function attempt(st, value) {
  const r = await move('guess', { answer: String(value) });
  if (!r) return;
  if (r.result !== 'correct') {
    toast(r.result === 'locked' ? '잠금 중입니다. ' + state.lockedSec + '초 뒤 다시 시도하세요.' : '오답입니다 (-30초).', 'bad');
    return;
  }
  toast('🔓 ' + st.l + ' 열림!' + (r.reward ? ' 안에서 아이템을 찾았다.' : ''), 'good');
  if (r.reward) renderReward(st, r.reward); else renderStage();
}
function renderReward(prevStage, reward) {
  const next = state.active;
  root.innerHTML = hero(next.b, '🔓 ' + prevStage.l + ' 열림', '🎁 ' + reward.t,
    reward.b || '다음 단계에서 쓸 수 있는 아이템을 얻었다.') + hud() +
    '<section class="card"><p class="dim">이 아이템은 보유 목록에 들어갔습니다. 다음 단계 화면에서도 확인할 수 있습니다.</p>' +
    inventoryHtml() +
    '<div class="actions"><button class="btn primary" id="nextStageBtn">다음 단계: ' + esc(next.l) + '로 가기</button></div></section>';
  window.scrollTo({ top: 0 });
  document.getElementById('nextStageBtn').onclick = renderStage;
  bindRevisit();
}
function end(win) {
  over = true; clearInterval(timer);
  const used = Math.round((Date.now() - startedAt) / 1000);
  root.innerHTML = hero(win ? game.eb : game.ib, win ? 'ESCAPED' : 'TIME UP', win ? '탈출 성공! 🎉' : '시간 종료…',
    win ? '모든 자물쇠를 열었다. 오늘의 하이라이트는 이거였다.' : '제한시간이 끝났다. 단서를 다시 보고 재도전하자.') +
    '<section class="card"><div class="stats"><div><b>' + fmt(used) + '</b>사용 시간</div><div><b>' + fmt(left) + '</b>남은 시간</div>' +
    '<div><b>' + hints + '회</b>힌트</div><div><b>' + wrong + '회</b>오답</div></div>' +
    (inventory.length ? '<p class="dim">얻은 아이템: ' + inventory.map(r => esc(r.t)).join(' · ') + '</p>' : '') +
    '<div class="actions"><button class="btn primary" id="againBtn">다시 플레이</button><a class="btn" href="builder.html">나도 게임 만들기</a></div></section>';
  document.getElementById('againBtn').onclick = renderIntro;
  window.scrollTo({ top: 0 });
}
(async function load() {
  try {
    if (!room) throw new Error(location.hash ? '이전 형식의 링크입니다. 제작자에게 새 서버 공유 링크를 요청해 주세요.' : '공유 링크가 없습니다. 제작자에게 링크를 받아주세요.');
    game = await api('/api/community/rooms/' + encodeURIComponent(room));
    document.title = game.t + ' — 방탈출 플레이';
    renderIntro();
  } catch (e) {
    root.innerHTML = '<section class="card"><h1>게임을 열 수 없습니다</h1><p class="dim">' + esc(e.message) + '</p>' +
      '<div class="actions"><a class="btn primary" href="builder.html">게임 만들기</a><a class="btn" href="v2.html">기존 게임</a></div></section>';
  }
})();
