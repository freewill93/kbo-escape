'use strict';
/* KBO 방탈출 v2 클라이언트 — 정답 판정은 서버(server.js)가 한다.
   이 파일에는 퍼즐 생성도, 정답 코드도 없다. 단서 표시와 입력 전송만 한다.
   타이머는 표시용이며, 남은 시간·페널티·만료 판정은 서버 상태로 동기화한다. */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

/* ---------- 사운드 (WebAudio 합성) ---------- */
let AC = null, soundOn = true;
function beep(freq, dur = .12, type = 'sine', gain = .12) {
  if (!soundOn) return;
  try { AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(gain, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, AC.currentTime + dur);
    o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + dur); } catch (e) {}
}
const snd = { key: () => beep(880, .06, 'square', .05), ok: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, .18, 'triangle', .14), i * 110)); },
  bad: () => beep(140, .35, 'sawtooth', .16), alarm: () => { [0, 1, 2].forEach(i => setTimeout(() => beep(980, .16, 'square', .1), i * 220)); },
  heart: () => { beep(58, .14, 'sine', .3); setTimeout(() => beep(52, .12, 'sine', .22), 180); } };

/* ---------- 상태 (서버 상태의 표시용 사본) ---------- */
const PREVIEW_STAGES = [
  { lock: '금고', zone: '구역 1 · 금고', codeLength: 3, props: [] },
  { lock: '서랍', zone: '구역 2 · 서랍 책상', codeLength: 3, props: [] },
  { lock: '캐비닛', zone: '구역 3 · 진열 캐비닛', codeLength: 3, props: [] },
  { lock: '출구 도어락', zone: '구역 4 · 출구', codeLength: 4, props: [] },
];
let sessionId = null;
let S = null;              // 서버가 내려준 상태
let displayLeft = 1200;    // 화면 표시용 남은 시간(초)
let seen = new Set();      // 열어본 단서 (표시용)
let propCache = new Map(); // 단서 본문 캐시
let codeTableCache = null;
let timerInt = null, heartInt = null, syncInt = null;

async function api(path, options) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function applyState(state) {
  S = state;
  displayLeft = state.remainingSec;
  tickClock();
  renderAll();
  if (state.over) endGame();
}

async function syncState() {
  if (!sessionId || (S && S.over)) return;
  try {
    const { status, data } = await api(`/api/session/${sessionId}/state`);
    if (status === 200) applyState(data.state);
  } catch (e) { /* 일시적 연결 문제는 다음 동기화에서 회복 */ }
}

async function newGame(minutes) {
  let result;
  try {
    result = await api('/api/session', { method: 'POST', body: JSON.stringify({ minutes }) });
  } catch (e) {
    toast('서버에 연결할 수 없습니다. node server.js 로 서버를 먼저 실행하세요.', 'bad');
    return;
  }
  if (result.status !== 201) {
    toast(result.data.error || '게임을 시작할 수 없습니다.', 'bad');
    return;
  }
  sessionId = result.data.sessionId;
  seen = new Set(); propCache = new Map(); codeTableCache = null;
  $('#intro').classList.add('hidden'); $('#ending').classList.add('hidden');
  document.body.classList.remove('tension');
  applyState(result.data.state);
  startTimer();
  toast('🧩 먼저 코드판부터! 아래 코드판 버튼을 눌러 클루를 보고 숫자 타일을 배치하세요.', 'good', 5200);
}

function startTimer() {
  clearInterval(timerInt); clearInterval(heartInt); clearInterval(syncInt);
  timerInt = setInterval(() => {
    if (!S || S.over) return;
    if (displayLeft > 0) displayLeft--;
    tickClock();
    if (displayLeft <= 300) document.body.classList.add('tension');
    if (displayLeft <= 0) syncState(); // 만료 판정은 서버가 한다
  }, 1000);
  heartInt = setInterval(() => { if (S && !S.over && displayLeft <= 300 && displayLeft > 0) snd.heart(); }, 1100);
  syncInt = setInterval(syncState, 5000);
  tickClock();
}
function fmt(s) { s = Math.max(0, s); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function tickClock() {
  const c = $('#clock'); c.textContent = fmt(displayLeft);
  c.className = 'clock' + (displayLeft <= 60 ? ' danger' : displayLeft <= 300 ? ' warn' : '');
}

/* ---------- 렌더 ---------- */
/* 시안 B 그림 위 좌표(%) — 금고/서랍/캐비닛/출구와 단서 물건 칸.
   그림이 바뀌면 이 좌표만 고치면 된다(기획안 시안 B). */
const ZONE_X = [13, 45, 72, 92];
const LOCK_POS = [[14.5, 60], [59, 77], [72.5, 43], [93.5, 46]];
const PROP_POS = [
  [[7.5, 17], [15.5, 30], [13, 85]],        // 포스터 · 마스코트 · 쌓인 상자
  [[29, 49], [38.5, 62], [54, 57]],          // 스탠드 · 봉투 · 라디오
  [[70, 11], [72, 52], [71, 76]],            // 모자 · 트로피 · 선수상
  [[95, 23], [84, 49], [95, 79]],            // 설계도 · 스위치 · 수건 바구니
];
const STAGE_BACKGROUNDS = ['room-safe', 'room-archive', 'room-equipment', 'room-corridor'];
function stages() { return S ? S.stages : PREVIEW_STAGES; }
function applyStageBackground(cur) {
  const room = $('#room');
  const bg = STAGE_BACKGROUNDS[Math.min(Math.max(cur, 0), 3)];
  room.style.backgroundImage = `url("assets/backgrounds/${bg}.svg")`;
  room.style.backgroundPosition = 'center';
  document.body.dataset.stageBg = bg;
}
function curStage() { return S ? S.stage : 0; }
function focusZone(z) {
  const room = $('#room');
  if (z < 0) { room.style.transform = 'scale(1)'; return; }
  room.style.transformOrigin = `${ZONE_X[z]}% 62%`;
  room.style.transform = 'scale(1.55)';
}
function renderAll() {
  const st = stages(), cur = curStage();
  $('#ribbon').innerHTML = st.map((s, i) =>
    `<li class="${i < cur ? 'done' : i === cur ? 'now' : ''}">${i < cur ? '🔓' : '🔒'} ${s.lock}</li>`).join('');
  document.querySelectorAll('.zone-shade').forEach((el, i) => {
    el.classList.toggle('locked', i > cur);
    el.classList.toggle('now', i === cur && !!S && !S.over);
    el.classList.toggle('opened', i < cur);
  });
  document.body.classList.toggle('lockout', !!(S && !S.over && S.lockoutSec > 0));
  $('#stageBadge').textContent = `${Math.min(cur + 1, 4)} / 4`;
  if (S && cur < 4) {
    const s = st[cur];
    $('#objTitle').textContent = `${s.zone} — ${s.lock} 열기 (${s.codeLength}자리)`;
    $('#objDesc').textContent = S.codeAligned
      ? '단서 소품 3개를 모아 숫자를 확정하고 자물쇠를 눌러 입력하세요. 다음 구역은 이 자물쇠를 열어야 드러납니다.'
      : '먼저 코드판 버튼을 눌러 클루 카드를 보고 숫자 타일을 이름 옆에 배치하세요. 배치를 맞추기 전에는 숫자를 조회할 수 없습니다.';
    $('#codeBtn').textContent = S.codeAligned ? '📋 코드판' : '🧩 코드판 배치!';
    $('#codeBtn').classList.toggle('alert', !S.codeAligned);
    const fab = $('#codeFab');
    fab.classList.remove('hidden');
    fab.classList.toggle('alert', !S.codeAligned);
    fab.textContent = S.codeAligned ? '📋 코드판 보기' : '🧩 코드판부터 풀기';
    $('#attempts').textContent = `시도 ${S.attempts[cur]} / ${S.maxAttempts}회 · 힌트 ${S.hintLevel[cur]} / 3단 사용`;
  } else if (!S) {
    $('#objTitle').textContent = '난이도를 골라 시작하세요';
    $('#objDesc').textContent = '게임을 시작하면 서버가 이 판만의 코드표와 퍼즐을 만듭니다.';
    $('#attempts').textContent = '';
  }
  applyStageBackground(cur); renderHotspots(); renderClues(); focusZone(cur < 4 ? cur : -1);
}
function renderHotspots() {
  const box = $('#hotspots'); box.innerHTML = '';
  const cur = curStage();
  stages().forEach((st, zi) => {
    const lock = document.createElement('button');
    lock.className = 'hot lock' + (zi < cur ? ' open' : '') + (LOCK_POS[zi][0] > 90 ? ' edge' : '');
    lock.style.left = LOCK_POS[zi][0] + '%'; lock.style.top = LOCK_POS[zi][1] + '%';
    lock.setAttribute('aria-label', st.lock + ' 자물쇠');
    lock.innerHTML = `${zi < cur ? '🔓' : '🔒'}<span class="tag">${zi < cur ? '열림' : st.lock}</span>`;
    lock.disabled = !S || zi !== cur || S.over;
    lock.onclick = () => openKeypad(zi);
    box.appendChild(lock);
    st.props.forEach((p, pi) => {
      const b = document.createElement('button');
      const id = zi + '-' + pi;
      const pos = PROP_POS[zi][pi] || [ZONE_X[zi], 30 + pi * 14];
      b.className = 'hot' + (seen.has(id) ? ' seen' : '') + (pos[0] > 90 ? ' edge' : '');
      b.style.left = pos[0] + '%'; b.style.top = pos[1] + '%';
      b.setAttribute('aria-label', p.title);
      b.innerHTML = `${p.icon}<span class="tag">${esc(p.title)}</span>`;
      b.disabled = zi > cur;
      b.onclick = () => openProp(zi, pi);
      box.appendChild(b);
    });
  });
}
function renderClues() {
  const list = [...seen].map(id => { const [z, p] = id.split('-').map(Number);
    const prop = stages()[z].props[p];
    return { label: prop ? `${prop.icon} ${prop.title}` : id, z, p }; });
  $('#clueCount').textContent = list.length + '개';
  $('#clueList').innerHTML = list.length ? '' : '<p class="dim">아직 없습니다. 소품을 눌러보세요.</p>';
  list.forEach(c => { const b = document.createElement('button'); b.className = 'clue'; b.textContent = c.label;
    b.onclick = () => openProp(c.z, c.p); $('#clueList').appendChild(b); });
}

/* ---------- 모달 ---------- */
function openSheet(title, sub, bodyHTML, kind) {
  $('#sheetTitle').textContent = title; $('#sheetSub').textContent = sub || '';
  $('#sheetBody').innerHTML = bodyHTML;
  document.querySelector('.sheet').className = 'sheet ' + (kind || 'paper');
  const m = $('#modal'); m.classList.remove('open'); void m.offsetWidth; // 팝업 애니메이션 재시작
  m.classList.add('open');
}
function closeSheet() { $('#modal').classList.remove('open'); }
$('#sheetClose').onclick = closeSheet;
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeSheet(); });

async function openProp(z, p) {
  const id = z + '-' + p;
  snd.key();
  if (!propCache.has(id)) {
    try {
      const { status, data } = await api(`/api/session/${sessionId}/prop?stage=${z}&index=${p}`);
      if (status !== 200) { toast(data.error || '단서를 열 수 없습니다.', 'bad'); return; }
      propCache.set(id, data);
    } catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return; }
  }
  const prop = propCache.get(id);
  seen.add(id);
  if (S && !S.codeAligned) toast('🧩 숫자를 보려면 코드판 배치를 먼저 맞춰야 합니다. 아래 코드판 버튼을 누르세요.', '', 4200);
  openSheet(`${prop.icon} ${prop.title}`, `단서 유형 · ${prop.type}`, esc(prop.body));
  renderHotspots(); renderClues();
}

/* ---------- 코드판 드래그 배치 논리 퍼즐 ----------
   이름 옆 빈 칸에 숫자 타일 0~9를 드래그(또는 선택 후 탭)해 배치한다.
   클루 카드가 전부 성립하는 배치가 정답이며, 판정은 서버가 한다. */
const TEAM_NAMES = new Set(['삼성', '롯데', 'NC', '키움']);
/* 현재 배치에서 클루가 성립하는지. 관련된 이름이 다 놓였을 때만 판정한다. */
function clueSatisfied(clue, placement) {
  const A = placement[clue.a], B = placement[clue.b], C = placement[clue.c];
  const has = x => x !== undefined && x !== null;
  switch (clue.kind) {
    case 'parity': return has(A) && A % 2 === clue.v;
    case 'range': return has(A) && A >= clue.lo && A <= clue.hi;
    case 'mult3': return has(A) && (A % 3 === 0) === !!clue.v;
    case 'compare': return has(A) && has(B) && A > B;
    case 'adjacent': return has(A) && has(B) && Math.abs(A - B) === 1;
    case 'diff': return has(A) && has(B) && A - B === clue.v;
    case 'sum': return has(A) && has(B) && A + B === clue.v;
    case 'sameParity': return has(A) && has(B) && (A % 2 === B % 2) === !!clue.v;
    case 'order3': return has(A) && has(B) && has(C) && A < B && B < C;
    case 'sum3': return has(A) && has(B) && has(C) && A + B + C === clue.v;
    case 'maxOf3': return has(A) && has(B) && has(C) && A > B && A > C;
    case 'minOf3': return has(A) && has(B) && has(C) && A < B && A < C;
    case 'catDigit': {
      const owner = Object.keys(placement).find(n => placement[n] === clue.digit);
      return !!owner && TEAM_NAMES.has(owner) === (clue.cat === 'team');
    }
  }
  return false;
}
$('#codeBtn').onclick = async () => {
  if (!sessionId) { toast('게임을 먼저 시작하세요.'); return; }
  let data;
  try {
    const r = await api(`/api/session/${sessionId}/codetable`);
    if (r.status !== 200) { toast(r.data.error || '코드판을 열 수 없습니다.', 'bad'); return; }
    data = r.data;
  } catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return; }
  if (data.aligned) {
    const rows = Object.entries(data.codeTable)
      .map(([n, d]) => `<tr><td>${esc(n)}</td><td><b>${d}</b></td></tr>`).join('');
    openSheet('📋 코드판 — 배치 완료!', '실제 등번호와 무관 · 판마다 새로 생성',
      `<table><tr><th>이름</th><th>숫자</th></tr>${rows}</table>\n벽 명단 순서: ${data.roster.map(esc).join(' · ')}`);
    return;
  }
  const placement = {};           // 이름 -> 숫자 타일 (없으면 null)
  data.names.forEach(n => placement[n] = null);
  let selected = null;            // 선택된 타일 숫자 (탭 배치용)
  let pending = false;
  const trayDigits = () => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    .filter(d => !Object.values(placement).includes(d));
  const placedCount = () => Object.values(placement).filter(v => v !== null).length;

  const draw = () => {
    const sheetEl = document.querySelector('.sheet');
    const prevScroll = sheetEl ? sheetEl.scrollTop : 0;
    const locked = data.lockoutSec > 0;
    const clueOk = data.clues.map(c => clueSatisfied(c, placement));
    const okCount = clueOk.filter(Boolean).length;
    const allPlaced = placedCount() === 10;
    const allOk = okCount === data.clues.length;
    openSheet('🧩 코드판 타일이 흩어졌다!', '클루를 보고 숫자 타일을 이름 옆에 배치하세요',
      `<div class="code-layout">
         <div class="code-side">
           <p class="code-status ${allOk ? 'ok' : ''}">클루 ${okCount}/${data.clues.length} 성립 중${allOk ? ' — 지금 제출하면 됩니다!' : ''}</p>
           <div class="clue-cards">${data.clues.map((c, i) =>
             `<div class="clue-card ${clueOk[i] ? 'ok' : ''}"><span class="clue-mark">${clueOk[i] ? '✅' : '⬜'}</span>${esc(c.text)}</div>`).join('')}
           </div>
         </div>
         <div class="code-main">
           <div class="code-board" id="codeBoard">${data.names.map(n =>
             `<div class="code-row"><span class="code-name">${esc(n)}</span>
                <button class="code-slot ${placement[n] !== null ? 'filled' : ''}" data-name="${esc(n)}"
                  aria-label="${esc(n)} 칸">${placement[n] !== null
                    ? `<span class="code-tile ${selected === placement[n] ? 'sel' : ''}" data-digit="${placement[n]}">${placement[n]}</span>`
                    : '<span class="slot-empty">?</span>'}</button></div>`).join('')}
           </div>
           <div class="tile-tray" id="tileTray">
             <span class="tray-label">숫자 타일</span>
             ${trayDigits().map(d =>
               `<button class="code-tile tray-tile ${selected === d ? 'sel' : ''}" data-digit="${d}">${d}</button>`).join('')}
             ${trayDigits().length === 0 ? '<span class="tray-done">전부 배치했다!</span>' : ''}
           </div>
           <div class="code-footer">
             <button class="btn primary wide code-submit" ${locked || pending || !allPlaced ? 'disabled' : ''}>${locked
               ? `코드판 잠금 중 (${data.lockoutSec}초)`
               : allPlaced ? '이 배치로 맞췄다!' : `타일을 전부 배치하세요 (${placedCount()}/10)`}</button>
             <p class="code-note">타일을 끌어서 놓거나, 타일을 누른 뒤 칸을 누르세요 · 틀리면 -15초 · ${data.maxAttempts}번 틀리면 코드판 30초 잠금 (지금 ${data.attempts}/${data.maxAttempts})</p>
           </div>
         </div>
       </div>`,
      'metal code-sheet');
    document.querySelector('.sheet').scrollTop = prevScroll;
    bindBoard();
  };

  /* 타일 digit을 이름 칸에 놓는다. 칸에 있던 타일은 원래 자리와 교환하거나 트레이로 돌아간다. */
  const place = (digit, name) => {
    const fromName = data.names.find(n => placement[n] === digit);
    const occupant = placement[name];
    if (fromName === name) { selected = null; draw(); return; }
    if (fromName) placement[fromName] = occupant; // 교환 (빈 칸이면 null)
    placement[name] = digit;
    selected = null;
    snd.key(); draw();
  };
  const unplace = digit => {
    const fromName = data.names.find(n => placement[n] === digit);
    if (fromName) placement[fromName] = null;
    selected = null;
    snd.key(); draw();
  };

  const bindBoard = () => {
    const locked = data.lockoutSec > 0;
    /* 칸 탭: 선택된 타일이 있으면 배치, 없으면 칸 안 타일을 선택 */
    document.querySelectorAll('.code-slot').forEach(slot => {
      slot.addEventListener('click', () => {
        if (locked || pending || slot.dataset.dragged) return;
        const name = slot.dataset.name;
        if (selected !== null) place(selected, name);
        else if (placement[name] !== null) { selected = placement[name]; snd.key(); draw(); }
      });
    });
    /* 트레이 탭: 타일 선택 토글. 선택된 타일을 다시 누르면 선택 해제 */
    document.querySelectorAll('.tray-tile').forEach(t => {
      t.addEventListener('click', () => {
        if (locked || pending || t.dataset.dragged) return;
        const d = Number(t.dataset.digit);
        selected = selected === d ? null : d;
        snd.key(); draw();
      });
    });
    /* 드래그: 포인터를 따라다니는 타일 복제본을 만들고, 놓은 위치의 칸/트레이를 찾는다 */
    document.querySelectorAll('.code-tile[data-digit]').forEach(tile => {
      tile.addEventListener('pointerdown', e => {
        if (locked || pending) return;
        const digit = Number(tile.dataset.digit);
        const startX = e.clientX, startY = e.clientY;
        let ghost = null, moved = false;
        const move = ev => {
          if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) return;
          moved = true;
          if (!ghost) {
            ghost = tile.cloneNode(true);
            ghost.className = 'code-tile drag-ghost';
            document.body.appendChild(ghost);
            tile.classList.add('drag-src');
          }
          ghost.style.left = ev.clientX + 'px';
          ghost.style.top = ev.clientY + 'px';
        };
        const up = ev => {
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
          document.removeEventListener('pointercancel', up);
          if (!moved) return; // 탭은 click 핸들러가 처리한다
          if (ghost) ghost.remove();
          tile.dataset.dragged = '1';
          setTimeout(() => delete tile.dataset.dragged, 350);
          const el = document.elementFromPoint(ev.clientX, ev.clientY);
          const slot = el && el.closest ? el.closest('.code-slot') : null;
          const tray = el && el.closest ? el.closest('#tileTray') : null;
          if (slot) place(digit, slot.dataset.name);
          else if (tray) unplace(digit);
          else draw();
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', up);
      });
    });
    /* 선택된 타일을 트레이 빈 곳에 탭하면 칸에서 빼낸다 */
    const tray = $('#tileTray');
    if (tray) tray.addEventListener('click', e => {
      if (locked || pending || selected === null) return;
      if (e.target.closest('.tray-tile')) return;
      if (Object.values(placement).includes(selected)) unplace(selected);
    });
    const submitBtn = document.querySelector('.code-submit');
    if (submitBtn) submitBtn.onclick = submit;
  };

  const submit = async () => {
    if (pending || placedCount() !== 10) return;
    pending = true; draw();
    let result;
    try {
      result = await api(`/api/session/${sessionId}/codeboard`,
        { method: 'POST', body: JSON.stringify({ placement }) });
    } catch (e) { pending = false; toast('서버에 연결할 수 없습니다.', 'bad'); draw(); return; }
    pending = false;
    const { status, data: d } = result;
    if (status !== 200) {
      if (d.state) applyState(d.state);
      toast(d.error || '배치할 수 없습니다.', 'bad');
      return;
    }
    if (d.correct) {
      snd.ok(); applyState(d.state);
      toast('🧩 코드판 배치 완료! 이제 숫자를 조회할 수 있다.', 'good');
      $('#codeBtn').click(); // 완성된 표를 바로 보여준다
    } else {
      snd.bad();
      document.body.classList.add('shake', 'alarm-flash');
      setTimeout(() => document.body.classList.remove('shake', 'alarm-flash'), 700);
      applyState(d.state);
      if (d.state.over) return;
      data.attempts = (data.attempts + 1) % data.maxAttempts;
      if (d.lockout) { snd.alarm(); data.lockoutSec = 30; toast('🚨 코드판 잠금! 30초 뒤에 다시 배치하세요.', 'bad'); }
      else toast(`아직 어긋났다 (-${d.penaltySec}초). 클루를 다시 봐라.`, 'bad');
      draw();
      if (d.lockout) setTimeout(() => { if ($('#modal').classList.contains('open')) $('#codeBtn').click(); }, 31000);
    }
  };
  draw();
};

$('#hintBtn').onclick = async () => {
  if (!S || S.over || S.stage >= 4) return;
  let result;
  try { result = await api(`/api/session/${sessionId}/hint`, { method: 'POST', body: '{}' }); }
  catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return; }
  const { status, data } = result;
  if (status !== 200) {
    if (data.state) applyState(data.state);
    toast(data.error || '힌트를 열 수 없습니다.', 'bad');
    return;
  }
  openSheet(`💡 힌트 ${data.level}단 / 3`, stages()[S.stage].zone, esc(data.hint));
  toast(`힌트 사용 (-${data.penaltySec / 60}분)`, 'bad');
  applyState(data.state);
};

/* ---------- 키패드 ---------- */
function openKeypad(zi) {
  const st = stages()[zi]; let input = '', pending = false;
  const draw = () => {
    const locked = S && S.lockoutSec > 0;
    openSheet(`🔒 ${st.lock}`,
      locked ? `경보 작동 중 — ${S.lockoutSec}초간 입력할 수 없다`
             : `${st.codeLength}자리 입력 · 시도 ${S.attempts[zi]}/${S.maxAttempts} · 오답 -30초`,
      `<div class="code-display">${input.padEnd(st.codeLength, '·')}</div>
       <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '지움', 0, '입력'].map(k =>
         `<button data-k="${k}" ${locked || pending ? 'disabled' : ''}>${k}</button>`).join('')}</div>`, 'metal');
    document.querySelectorAll('.keypad button').forEach(b => b.onclick = () => {
      const k = b.dataset.k; snd.key();
      if (k === '지움') input = input.slice(0, -1);
      else if (k === '입력') { submit(); return; }
      else if (input.length < st.codeLength) input += k;
      draw();
    });
  };
  const submit = async () => {
    if (pending) return;
    if (input.length < st.codeLength) { toast('자릿수가 모자라다.'); return; }
    pending = true; draw();
    let result;
    try {
      result = await api(`/api/session/${sessionId}/attempt`,
        { method: 'POST', body: JSON.stringify({ code: input }) });
    } catch (e) {
      pending = false; toast('서버에 연결할 수 없습니다.', 'bad'); draw(); return;
    }
    pending = false;
    const { status, data } = result;
    if (status !== 200) {
      if (data.state) applyState(data.state);
      toast(data.error || '입력할 수 없습니다.', 'bad');
      if (S && !S.over) { draw(); setTimeout(() => { if ($('#modal').classList.contains('open')) syncState().then(draw); }, ((S.lockoutSec || 0) + 1) * 1000); }
      return;
    }
    if (data.correct) {
      snd.ok(); closeSheet();
      const wasStage = S.stage;
      applyState(data.state);
      fxUnlock(wasStage);
      if (!data.state.over) toast(`🔓 ${stages()[wasStage].lock} 열림! 쿵 — 코드판 타일이 또 흩어졌다. 아래 코드판 버튼으로 먼저 다시 맞추세요.`, 'good', 5200);
    } else {
      snd.bad(); input = '';
      document.body.classList.add('shake', 'alarm-flash');
      setTimeout(() => document.body.classList.remove('shake', 'alarm-flash'), 700);
      applyState(data.state);
      if (data.state.over) return;
      if (data.lockout) { snd.alarm(); toast('🚨 경보! 30초간 입력 잠금', 'bad'); }
      else toast(`오답 (-${data.penaltySec}초)`, 'bad');
      draw();
      if (data.lockout)
        setTimeout(() => { if ($('#modal').classList.contains('open')) syncState().then(draw); }, (S.lockoutSec + 1) * 1000);
    }
  };
  draw();
}

/* ---------- 엔딩 (서버 판정 결과 표시) ---------- */
let endingShown = false;
function endGame() {
  if (endingShown || !S || !S.over) return;
  endingShown = true;
  $('#codeFab').classList.add('hidden');
  clearInterval(timerInt); clearInterval(heartInt); clearInterval(syncInt);
  closeSheet(); focusZone(-1); document.body.classList.remove('tension');
  const win = S.win;
  document.body.classList.add(win ? 'win' : 'lose');
  document.body.classList.remove('lockout');
  const used = S.totalSec - S.remainingSec;
  let best = null;
  try { best = JSON.parse(localStorage.getItem('kbo-escape-v2-best') || 'null');
    if (win && (!best || S.remainingSec > best.left)) {
      best = { left: S.remainingSec, hints: S.hintsUsed, wrong: S.wrong, date: new Date().toISOString().slice(0, 10) };
      localStorage.setItem('kbo-escape-v2-best', JSON.stringify(best));
    } } catch (e) {}
  $('#endingCard').innerHTML = `
    <p class="kicker">${win ? 'ESCAPED · 4 / 4' : 'TIME UP'}</p>
    <h1>${win ? '탈출 성공! 🎉' : '창고에 갇혔다…'}</h1>
    <p class="lead">${win ? '도어락이 풀리고 복도 불빛이 쏟아진다. 오늘 경기의 진짜 하이라이트는 이거였다.'
      : '제한시간이 끝났다. 경비원이 문을 열 때까지, 코드표만 벽에서 빛난다.'}</p>
    <div class="stats">
      <div><b>${fmt(used)}</b>사용 시간</div>
      <div><b>${fmt(S.remainingSec)}</b>남은 시간</div>
      <div><b>${S.hintsUsed}회</b>힌트 사용</div>
      <div><b>${S.wrong}회</b>오답</div>
    </div>
    ${S.codes ? `<p class="dim">자물쇠 코드: ${S.codes.map(c => esc(c.lock) + ' ' + esc(c.code)).join(' · ')}</p>` : ''}
    ${best ? `<p class="dim">최고 기록: 남은 시간 ${fmt(best.left)} · 힌트 ${best.hints}회 (${best.date})</p>` : ''}
    <div class="diff">
      <button class="btn primary diff-btn" onclick="location.reload()">새 판 (코드·퍼즐 재생성)</button>
      <a class="btn diff-btn" style="text-align:center;text-decoration:none" href="index.html">기존 프로토타입</a>
    </div>`;
  $('#ending').classList.remove('hidden');
  if (win) snd.ok(); else snd.alarm();
}

/* ---------- 기타 ---------- */
function toast(msg, kind, ms) {
  const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), ms || 3400);
}
$('#codeFab').onclick = () => $('#codeBtn').click();
document.querySelectorAll('.diff-btn[data-min]').forEach(b => b.onclick = () => newGame(+b.dataset.min));
$('#restartBtn').onclick = () => location.reload();
$('#wideBtn').onclick = () => focusZone(-1);
$('#soundBtn').onclick = e => { soundOn = !soundOn; e.target.textContent = soundOn ? '🔊' : '🔇'; e.target.setAttribute('aria-pressed', soundOn); };
$('#rotateOk').onclick = () => document.body.classList.add('portrait-ok');
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncState(); });
try { const best = JSON.parse(localStorage.getItem('kbo-escape-v2-best') || 'null');
  if (best) $('#bestRecord').textContent = `최고 기록: 남은 시간 ${fmt(best.left)} · 힌트 ${best.hints}회 · 오답 ${best.wrong}회 (${best.date})`; } catch (e) {}
/* 해제 연출: 자물쇠 위치에서 빛이 터지고 다음 구역 덮개가 벗겨진다 */
function fxUnlock(zi) {
  const burst = $('#burst');
  burst.style.left = LOCK_POS[zi][0] + '%'; burst.style.top = LOCK_POS[zi][1] + '%';
  burst.classList.remove('go'); void burst.offsetWidth; burst.classList.add('go');
  const next = document.querySelector(`.zone-shade[data-zone="${Math.min(zi + 1, 3)}"]`);
  if (next) { next.classList.add('just-opened'); setTimeout(() => next.classList.remove('just-opened'), 1300); }
}
/* 손전등: 포인터를 따라다니는 빛 (터치 포함) */
const sceneEl = $('#scene');
sceneEl.addEventListener('pointermove', e => {
  const r = sceneEl.getBoundingClientRect();
  sceneEl.style.setProperty('--tx', ((e.clientX - r.left) / r.width * 100) + '%');
  sceneEl.style.setProperty('--ty', ((e.clientY - r.top) / r.height * 100) + '%');
});
/* 인트로 배경 미리보기 (세션 없이 자물쇠 이름만 표시) */
renderAll(); tickClock();
