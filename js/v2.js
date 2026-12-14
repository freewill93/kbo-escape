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
  toast('문이 잠겼다. 구역 1 금고부터 열어라.');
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
const ZONE_X = [13.5, 38.5, 63.5, 88.5];
function stages() { return S ? S.stages : PREVIEW_STAGES; }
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
  document.querySelectorAll('.zone').forEach((el, i) => {
    el.classList.toggle('locked', i > cur);
    el.classList.toggle('opened', i < cur);
  });
  $('#stageBadge').textContent = `${Math.min(cur + 1, 4)} / 4`;
  if (S && cur < 4) {
    const s = st[cur];
    $('#objTitle').textContent = `${s.zone} — ${s.lock} 열기 (${s.codeLength}자리)`;
    $('#objDesc').textContent = '단서 소품 3개를 모아 숫자를 확정하고 자물쇠를 눌러 입력하세요. 다음 구역은 이 자물쇠를 열어야 드러납니다.';
    $('#attempts').textContent = `시도 ${S.attempts[cur]} / ${S.maxAttempts}회 · 힌트 ${S.hintLevel[cur]} / 3단 사용`;
  } else if (!S) {
    $('#objTitle').textContent = '난이도를 골라 시작하세요';
    $('#objDesc').textContent = '게임을 시작하면 서버가 이 판만의 코드표와 퍼즐을 만듭니다.';
    $('#attempts').textContent = '';
  }
  renderHotspots(); renderClues(); focusZone(cur < 4 ? cur : -1);
}
function renderHotspots() {
  const box = $('#hotspots'); box.innerHTML = '';
  const cur = curStage();
  stages().forEach((st, zi) => {
    const cx = ZONE_X[zi];
    const lock = document.createElement('button');
    lock.className = 'hot lock'; lock.style.left = cx + '%'; lock.style.top = '58%';
    lock.textContent = zi < cur ? '🔓 열림' : `🔒 ${st.lock}`;
    lock.disabled = !S || zi !== cur || S.over;
    lock.onclick = () => openKeypad(zi);
    box.appendChild(lock);
    st.props.forEach((p, pi) => {
      const b = document.createElement('button');
      const id = zi + '-' + pi;
      b.className = 'hot' + (seen.has(id) ? ' seen' : '');
      b.style.left = (cx - 7 + pi * 7) + '%'; b.style.top = (26 + (pi % 2) * 10) + '%';
      b.textContent = `${p.icon} ${p.title}`;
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
function openSheet(title, sub, bodyHTML) {
  $('#sheetTitle').textContent = title; $('#sheetSub').textContent = sub || '';
  $('#sheetBody').innerHTML = bodyHTML; $('#modal').classList.add('open');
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
  openSheet(`${prop.icon} ${prop.title}`, `단서 유형 · ${prop.type}`, esc(prop.body));
  renderHotspots(); renderClues();
}

$('#codeBtn').onclick = async () => {
  if (!sessionId) { toast('게임을 먼저 시작하세요.'); return; }
  if (!codeTableCache) {
    try {
      const { status, data } = await api(`/api/session/${sessionId}/codetable`);
      if (status !== 200) { toast(data.error || '코드표를 열 수 없습니다.', 'bad'); return; }
      codeTableCache = data;
    } catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return; }
  }
  const rows = Object.entries(codeTableCache.codeTable)
    .map(([n, d]) => `<tr><td>${esc(n)}</td><td><b>${d}</b></td></tr>`).join('');
  openSheet('📋 이 방만의 코드표', '실제 등번호와 무관 · 판마다 새로 생성',
    `<table><tr><th>이름</th><th>숫자</th></tr>${rows}</table>\n벽 명단 순서: ${codeTableCache.roster.map(esc).join(' · ')}`);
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
         `<button data-k="${k}" ${locked || pending ? 'disabled' : ''}>${k}</button>`).join('')}</div>`);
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
      if (!data.state.over) toast(`🔓 ${stages()[wasStage].lock} 열림! 다음 구역이 드러났다.`, 'good');
    } else {
      snd.bad(); input = '';
      document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 500);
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
  clearInterval(timerInt); clearInterval(heartInt); clearInterval(syncInt);
  closeSheet(); focusZone(-1); document.body.classList.remove('tension');
  const win = S.win;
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
function toast(msg, kind) {
  const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3400);
}
document.querySelectorAll('.diff-btn[data-min]').forEach(b => b.onclick = () => newGame(+b.dataset.min));
$('#restartBtn').onclick = () => location.reload();
$('#wideBtn').onclick = () => focusZone(-1);
$('#soundBtn').onclick = e => { soundOn = !soundOn; e.target.textContent = soundOn ? '🔊' : '🔇'; e.target.setAttribute('aria-pressed', soundOn); };
$('#rotateOk').onclick = () => document.body.classList.add('portrait-ok');
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncState(); });
try { const best = JSON.parse(localStorage.getItem('kbo-escape-v2-best') || 'null');
  if (best) $('#bestRecord').textContent = `최고 기록: 남은 시간 ${fmt(best.left)} · 힌트 ${best.hints}회 · 오답 ${best.wrong}회 (${best.date})`; } catch (e) {}
/* 인트로 배경 미리보기 (세션 없이 자물쇠 이름만 표시) */
renderAll(); tickClock();
