'use strict';
/* KBO 방탈출 v2 클라이언트 — 정답 판정은 서버(server.js)가 한다.
   이 파일에는 퍼즐 생성도, 정답 코드도 없다. 단서 표시와 입력 전송만 한다.
   타이머는 표시용이며, 남은 시간·페널티·만료 판정은 서버 상태로 동기화한다.
   도구(인벤토리)·숨은 단서·확인된 자리·시드도 모두 서버 상태를 그대로 그린다. */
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
const snd = {
  key: () => beep(880, .06, 'square', .05),
  ok: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, .18, 'triangle', .14), i * 110)); },
  bad: () => beep(140, .35, 'sawtooth', .16),
  alarm: () => { [0, 1, 2].forEach(i => setTimeout(() => beep(980, .16, 'square', .1), i * 220)); },
  heart: () => { beep(58, .14, 'sine', .3); setTimeout(() => beep(52, .12, 'sine', .22), 180); },
  paper: () => beep(1180, .035, 'square', .035),
  /* 1단계 금고: 다이얼 걸리는 소리 → 텀블러 → 철문 */
  dial: () => beep(420, .05, 'square', .05),
  tumbler: () => { beep(300, .07, 'square', .09); setTimeout(() => beep(210, .09, 'square', .07), 65); },
  safe: () => { [0, 1, 2].forEach(i => setTimeout(() => beep(150 + i * 28, .12, 'square', .12), i * 105));
    setTimeout(() => { beep(72, .42, 'sine', .26); beep(1046, .18, 'triangle', .1); }, 360); },
  /* 2단계 서랍: 나무가 끌리는 소리 */
  wheel: () => beep(760, .04, 'square', .05),
  drawer: () => { beep(190, .13, 'triangle', .16); setTimeout(() => beep(140, .22, 'triangle', .12), 105);
    setTimeout(() => beep(95, .26, 'sine', .14), 260); },
  /* 3단계 캐비닛: 쇠 잠금쇠 → 경첩 */
  cabinet: () => { beep(540, .06, 'square', .1); setTimeout(() => beep(600, .07, 'square', .09), 95);
    setTimeout(() => { beep(90, .3, 'sawtooth', .12); beep(330, .12, 'square', .07); }, 230); },
  /* 4단계 도어락: 무거운 빗장 → 복도 불빛 */
  door: () => { beep(84, .34, 'sine', .3); setTimeout(() => { beep(62, .5, 'sine', .24);
    [523, 659, 784, 1046, 1319].forEach((f, i) => setTimeout(() => beep(f, .3, 'triangle', .11), i * 115)); }, 300); },
  reveal: () => { [660, 880, 1320].forEach((f, i) => setTimeout(() => beep(f, .16, 'sine', .12), i * 90)); }
};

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
let timerInt = null, heartInt = null, syncInt = null;
let lockRefresh = null;    // 열려 있는 자물쇠 팝업의 갱신 함수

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
  const seedRaw = ($('#seedInput').value || '').trim();
  const payload = { minutes };
  if (seedRaw) payload.seed = seedRaw;
  let result;
  try {
    result = await api('/api/session', { method: 'POST', body: JSON.stringify(payload) });
  } catch (e) {
    toast('서버에 연결할 수 없습니다. node server.js 로 서버를 먼저 실행하세요.', 'bad');
    return;
  }
  if (result.status !== 201) {
    toast(result.data.error || '게임을 시작할 수 없습니다.', 'bad');
    return;
  }
  sessionId = result.data.sessionId;
  seen = new Set(); propCache = new Map();
  $('#intro').classList.add('hidden'); $('#ending').classList.add('hidden');
  document.body.classList.remove('tension', 'win', 'lose');
  // 새로고침해도 같은 판이 열리도록 주소에 시드를 남긴다(공유용 링크와 같은 형태)
  try {
    const u = new URL(location.href);
    u.searchParams.set('seed', result.data.seed);
    u.searchParams.set('min', String(minutes));
    history.replaceState(null, '', u);
  } catch (e) {}
  applyState(result.data.state);
  startTimer();
  renderMemoPreview();
  toast(`🎲 시드 ${result.data.seed} · 같은 판으로 함께 테스트할 수 있습니다. 먼저 코드판부터!`, 'good', 5600);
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
/* 도구를 장착했을 때만 나타나는 구역 벽면 좌표 */
const WALL_POS = [[22, 12], [45, 20], [83, 62], [88, 10]];
/* 구역 확대(카메라) 배율·초점. 배율을 너무 키우면 위쪽 소품이 화면 밖으로 밀려나
   누를 수 없게 되므로, 구역별 소품 범위 안에 다 들어오는 값으로 고정한다. */
const FOCUS_SCALE = 1.25;
const FOCUS_Y = [55, 55, 32, 30];
function stages() { return S ? S.stages : PREVIEW_STAGES; }
function curStage() { return S ? S.stage : 0; }
function itemOf(code) { return S && S.inventory ? S.inventory.find(i => i.code === code) || { icon: '🎒', name: code, desc: '' } : { icon: '🎒', name: code, desc: '' }; }
function focusZone(z) {
  const room = $('#room');
  if (z < 0) { room.style.transform = 'scale(1)'; return; }
  room.style.transformOrigin = `${ZONE_X[z]}% ${FOCUS_Y[z]}%`;
  room.style.transform = `scale(${FOCUS_SCALE})`;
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
    const conf = S.confirmed.filter(c => c.stage === cur);
    $('#confirmed').textContent = conf.length
      ? `도구로 확인: ${conf.map(c => `${c.slot + 1}번째 자리 = ${c.digit}`).join(' · ')}` : '';
  } else if (!S) {
    $('#objTitle').textContent = '난이도를 골라 시작하세요';
    $('#objDesc').textContent = '게임을 시작하면 서버가 이 판만의 코드표와 퍼즐을 만듭니다.';
    $('#attempts').textContent = '';
    $('#confirmed').textContent = '';
  } else {
    $('#objTitle').textContent = S.win ? '탈출 완료' : '제한시간 종료';
    $('#objDesc').textContent = '';
    $('#attempts').textContent = '';
    $('#confirmed').textContent = '';
    $('#codeFab').classList.add('hidden');
  }
  renderSeed(); renderInventory(); renderHotspots(); renderClues();
  if (lockRefresh) lockRefresh();
  focusZone(cur < 4 ? cur : -1);
}
function renderSeed() {
  const chip = $('#seedChip');
  if (!S || !S.seed) { chip.classList.add('hidden'); return; }
  chip.classList.remove('hidden');
  $('#seedVal').textContent = S.seed;
}
function shareUrl() {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  if (S) { u.searchParams.set('seed', S.seed); u.searchParams.set('min', String(Math.round(S.totalSec / 60))); }
  return u.toString();
}
function renderInventory() {
  const inv = (S && S.inventory) || [];
  const equipped = S && S.equipped && !S.over ? S.equipped : null;
  $('#invCount').textContent = inv.length + '개';
  const list = $('#invList');
  if (!inv.length) {
    list.innerHTML = '<p class="dim">소품을 뒤지면 도구가 나옵니다.</p>';
  } else {
    list.innerHTML = '';
    inv.forEach(it => {
      const b = document.createElement('button');
      b.className = 'inv-item' + (equipped === it.code ? ' on' : '');
      b.setAttribute('aria-pressed', equipped === it.code);
      b.innerHTML = `<span class="inv-ico">${it.icon}</span><span>${esc(it.name)}<span class="inv-desc">${esc(it.desc)}</span></span>`;
      b.onclick = () => equipItem(equipped === it.code ? null : it.code);
      list.appendChild(b);
    });
  }
  document.body.classList.toggle('equipped', !!equipped);
  $('#invHint').textContent = equipped
    ? `${itemOf(equipped).name} 장착됨 · 소품을 열어 '사용'을 누르거나, 구역 이름표 위 벽 핫스팟을 누르세요.`
    : '도구를 고른 뒤 소품이나 구역 벽에 쓰면 숨은 글씨가 드러납니다.';
  $('#sceneHint').textContent = equipped
    ? `${itemOf(equipped).name} 사용 중 — 벽면(🧱)과 소품에 써 보세요.`
    : '빛나는 소품을 눌러 단서를 모으고, 자물쇠를 눌러 입력하세요.';
}
function renderHotspots() {
  const box = $('#hotspots'); box.innerHTML = '';
  const cur = curStage();
  const equipped = S && S.equipped && !S.over ? S.equipped : null;
  stages().forEach((st, zi) => {
    const lock = document.createElement('button');
    lock.className = 'hot lock' + (zi < cur ? ' open' : '') + (LOCK_POS[zi][0] > 90 ? ' edge' : '');
    lock.style.left = LOCK_POS[zi][0] + '%'; lock.style.top = LOCK_POS[zi][1] + '%';
    lock.setAttribute('aria-label', st.lock + ' 자물쇠');
    lock.innerHTML = `${zi < cur ? '🔓' : '🔒'}<span class="tag">${zi < cur ? '열림' : st.lock}</span>`;
    lock.disabled = !S || zi !== cur || S.over;
    lock.onclick = () => openLock(zi);
    box.appendChild(lock);
    st.props.forEach((p, pi) => {
      const b = document.createElement('button');
      const id = zi + '-' + pi;
      const pos = PROP_POS[zi][pi] || [ZONE_X[zi], 30 + pi * 14];
      b.className = 'hot' + (seen.has(id) ? ' seen' : '') + (pos[0] > 90 ? ' edge' : pos[0] < 9 ? ' edge-l' : '');
      b.style.left = pos[0] + '%'; b.style.top = pos[1] + '%';
      b.setAttribute('aria-label', p.title);
      b.innerHTML = `${p.icon}<span class="tag">${esc(p.title)}</span>`;
      b.disabled = zi > cur;
      b.onclick = () => openProp(zi, pi);
      box.appendChild(b);
    });
    /* 도구를 장착하면 구역 벽면에 쓸 수 있다 */
    if (equipped && zi <= cur) {
      const wall = document.createElement('button');
      wall.className = 'hot wall' + (WALL_POS[zi][0] > 90 ? ' edge' : WALL_POS[zi][0] < 9 ? ' edge-l' : '');
      wall.style.left = WALL_POS[zi][0] + '%'; wall.style.top = WALL_POS[zi][1] + '%';
      wall.setAttribute('aria-label', st.zone + ' 벽면에 도구 사용');
      wall.innerHTML = `🧱<span class="tag">${esc(itemOf(equipped).name)} 쓰기</span>`;
      wall.onclick = () => useTarget('zone-' + zi);
      box.appendChild(wall);
    }
  });
}
function renderClues() {
  const items = [];
  [...seen].forEach(id => {
    const [z, p] = id.split('-').map(Number);
    const prop = stages()[z] && stages()[z].props[p];
    if (prop) items.push({ label: `${prop.icon} ${prop.title}`, kind: 'prop', z, p });
  });
  ((S && S.reveals) || []).forEach(rv => {
    items.push({ label: `🔓 ${rv.title}`, kind: 'reveal', rv });
  });
  $('#clueCount').textContent = items.length + '개';
  $('#clueList').innerHTML = items.length ? '' : '<p class="dim">아직 없습니다. 소품을 눌러보세요.</p>';
  items.forEach(c => {
    const b = document.createElement('button');
    b.className = 'clue' + (c.kind === 'reveal' ? ' found' : '');
    b.textContent = c.label;
    b.onclick = () => c.kind === 'reveal' ? openReveal(c.rv) : openProp(c.z, c.p);
    $('#clueList').appendChild(b);
  });
}

/* ---------- 모달 ---------- */
function openSheet(title, sub, bodyHTML, kind) {
  $('#sheetTitle').textContent = title; $('#sheetSub').textContent = sub || '';
  $('#sheetBody').innerHTML = bodyHTML;
  document.querySelector('.sheet').className = 'sheet ' + (kind || 'paper');
  const m = $('#modal'); m.classList.remove('open'); void m.offsetWidth; // 팝업 애니메이션 재시작
  m.classList.add('open');
  document.body.classList.add('sheet-open');
}
function closeSheet() {
  $('#modal').classList.remove('open');
  document.body.classList.remove('sheet-open');
  lockRefresh = null;
}
$('#sheetClose').onclick = closeSheet;
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeSheet(); });

/* ---------- 단서 문서 렌더링 ----------
   텍스트 나열 대신 소품 문서(신문·메모·포스터·카드·표·대본·봉투·형광)로 그린다. */
const DOC_META = {
  newspaper: { mast: 'KBO 아카이브 신문', stamp: '보도자료' },
  note: { mast: 'MEMO', stamp: '' },
  poster: { mast: 'ARCHIVE POSTER', stamp: '' },
  card: { mast: 'RECORD CARD', stamp: '' },
  table: { mast: 'RECORD TABLE', stamp: '' },
  script: { mast: 'RADIO SCRIPT', stamp: '' },
  board: { mast: 'NOTICE BOARD', stamp: '' },
  envelope: { mast: 'TO. NEXT', stamp: '' },
  uv: { mast: 'UV 365nm', stamp: '' },
  paper: { mast: 'ARCHIVE', stamp: '' },
};
function docHTML(prop) {
  const style = DOC_META[prop.style] ? prop.style : 'paper';
  const meta = DOC_META[style];
  let body = esc(prop.body || '');
  if (style === 'table') body = tableize(prop.body || '');
  if (style === 'poster') body = body.replace(/「([^」]*)」/g, '<span class="doc-quote">「$1」</span>');
  const head = `<div class="doc-head"><span class="doc-mast">${esc(meta.mast)}</span>`
    + (meta.stamp ? `<span class="doc-stamp">${esc(meta.stamp)}</span>` : '')
    + `<span class="doc-title">${esc(prop.title || '')}</span></div>`;
  return `${head}<div class="doc-body">${body}</div>`;
}
/* 기록표는 '|' 로 구분된 줄을 실제 표로 바꾼다 */
function tableize(text) {
  const out = [];
  let rows = [];
  const flush = () => {
    if (!rows.length) return;
    out.push(`<table class="doc-table-el">${rows.map(r =>
      `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`);
    rows = [];
  };
  String(text).split('\n').forEach(line => {
    if (line.includes('|')) rows.push(line.split('|').map(s => s.trim()));
    else { flush(); if (line.trim()) out.push(`<p class="doc-para">${esc(line)}</p>`); }
  });
  flush();
  return out.join('');
}

/* ---------- 소품 열기 / 도구 사용 ---------- */
async function openProp(z, p) {
  const id = z + '-' + p;
  snd.paper();
  if (!propCache.has(id)) {
    try {
      const { status, data } = await api(`/api/session/${sessionId}/prop?stage=${z}&index=${p}`);
      if (status !== 200) { toast(data.error || '단서를 열 수 없습니다.', 'bad'); return; }
      propCache.set(id, data);
    } catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return; }
  }
  const prop = propCache.get(id);
  seen.add(id);
  if (prop.state) applyState(prop.state);
  if (prop.foundItem) {
    snd.reveal();
    toast(`${prop.foundItem.icon} ${prop.foundItem.name} 획득 — 도구 칸에서 장착하세요.`, 'good', 5600);
  }
  const found = prop.foundItem
    ? `<p class="found-item">${prop.foundItem.icon} ${esc(prop.foundItem.name)} 획득 — ${esc(prop.foundItem.desc)}</p>` : '';
  const actions = (S && S.equipped && !S.over)
    ? `<div class="prop-actions">
         <button class="btn sm" id="useHere">${itemOf(S.equipped).icon} ${esc(itemOf(S.equipped).name)} 사용</button>
         <button class="btn sm ghost" id="unequipHere">장착 해제</button>
       </div>` : '';
  openSheet(`${prop.icon} ${prop.title}`, `단서 유형 · ${prop.type}`,
    docHTML(prop) + found + actions, `paper doc-${prop.style || 'paper'}`);
  const useBtn = $('#useHere');
  if (useBtn) useBtn.onclick = () => useTarget(id);
  const un = $('#unequipHere');
  if (un) un.onclick = () => equipItem(null);
  if (S && !S.codeAligned) toast('🧩 숫자를 보려면 코드판 배치를 먼저 맞춰야 합니다.', '', 4200, 20000);
  renderHotspots(); renderClues(); renderInventory();
}
function openReveal(rv) {
  snd.paper();
  openSheet(`🔓 ${rv.title}`, `도구로 드러난 단서 · ${stages()[rv.stage] ? stages()[rv.stage].zone : ''}`,
    docHTML({ title: '', style: rv.style, body: rv.text }), `paper doc-${rv.style || 'paper'}`);
}
async function equipItem(code) {
  if (!sessionId) { toast('게임을 먼저 시작하세요.'); return; }
  let r;
  try { r = await api(`/api/session/${sessionId}/equip`, { method: 'POST', body: JSON.stringify({ item: code }) }); }
  catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return; }
  if (r.status !== 200) { toast(r.data.error || '장착할 수 없습니다.', 'bad'); return; }
  snd.key();
  applyState(r.data.state);
  toast(code ? `${itemOf(code).icon} ${itemOf(code).name} 장착 — 방의 소품·벽에 사용해 보세요.` : '장착을 풀었습니다.', '', 2800);
}
async function useTarget(target) {
  if (!S || !S.equipped) { toast('먼저 도구를 고르세요.', 'bad'); return; }
  let r;
  try { r = await api(`/api/session/${sessionId}/use`, { method: 'POST', body: JSON.stringify({ target }) }); }
  catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return; }
  const d = r.data || {};
  if (r.status !== 200) {
    if (d.state) applyState(d.state);
    toast(d.error || '도구를 쓸 수 없습니다.', 'bad');
    return;
  }
  applyState(d.state);
  if (d.result === 'reveal' || d.result === 'already') {
    snd.reveal();
    const rv = d.reveal;
    openSheet(`🔓 ${rv.title}`, `도구로 드러난 단서 · ${stages()[rv.stage].zone}`,
      docHTML({ title: '', style: rv.style, body: rv.text }), `paper doc-${rv.style || 'paper'}`);
    if (d.result === 'reveal')
      toast(`숨은 단서 발견 — ${stages()[rv.stage].lock} ${rv.slot + 1}번째 자리 = ${rv.digit}`, 'good', 5600);
  } else {
    snd.bad();
    toast(d.line || '아무 일도 일어나지 않는다.', '', 3400);
  }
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

/* ---------- 자물쇠 입력: 단계마다 조작 장치와 소리가 다르다 ---------- */
function openLock(zi) {
  if (!S || S.over) return;
  if (zi === 0) return openDialLock(zi);
  if (zi === 1) return openWheelLock(zi);
  if (zi === 2) return openKeypadLock(zi, 'cabinet');
  return openKeypadLock(zi, 'door');
}
async function attemptCode(zi, code) {
  try {
    return await api(`/api/session/${sessionId}/attempt`, { method: 'POST', body: JSON.stringify({ code }) });
  } catch (e) { toast('서버에 연결할 수 없습니다.', 'bad'); return null; }
}
/* 모든 자물쇠가 공유하는 판정 결과 처리 */
function handleAttempt(result, redraw) {
  if (!result) return;
  const { status, data } = result;
  if (status !== 200) {
    if (data.state) applyState(data.state);
    toast(data.error || '입력할 수 없습니다.', 'bad');
    if (data.state && data.state.lockoutSec > 0)
      setTimeout(() => { if ($('#modal').classList.contains('open')) syncState(); }, (data.state.lockoutSec + 1) * 1000);
    redraw();
    return;
  }
  if (data.correct) {
    const was = S.stage;
    snd.ok(); closeSheet();
    applyState(data.state);
    fxUnlock(was);
    if (!data.state.over)
      toast(`🔓 ${stages()[was].lock} 열림! 쿵 — 코드판 타일이 또 흩어졌다. 다시 맞춰라.`, 'good', 5200);
    return;
  }
  snd.bad();
  document.body.classList.add('shake', 'alarm-flash');
  setTimeout(() => document.body.classList.remove('shake', 'alarm-flash'), 700);
  applyState(data.state);
  if (data.state.over) return;
  if (data.lockout) { snd.alarm(); toast('🚨 경보! 30초간 입력 잠금', 'bad'); }
  else toast(`오답 (-${data.penaltySec}초)`, 'bad');
  redraw();
}

/* 1단계 · 금고 다이얼: 돌려서 자리마다 확정 */
function openDialLock(zi) {
  const st = stages()[zi];
  let entered = '', cur = 0, pending = false;
  const locked = () => !!(S && S.lockoutSec > 0);
  const subText = () => locked()
    ? `경보 작동 중 — ${S.lockoutSec}초간 입력할 수 없다`
    : `다이얼을 돌려 ${st.codeLength}자리를 확정한다 · 시도 ${S.attempts[zi]}/${S.maxAttempts} · 오답 -30초`;
  const update = () => {
    if (!document.querySelector('.dial-ring')) return;
    document.querySelector('.dial-ring').style.transform = `rotate(${-cur * 36}deg)`;
    document.querySelectorAll('.dial-num').forEach(b => b.classList.toggle('hit', Number(b.dataset.n) === cur));
    const hub = document.querySelector('.dial-hub');
    if (hub) hub.querySelector('.hub-digit').textContent = cur;
    const steps = document.querySelector('.dial-steps');
    if (steps) steps.innerHTML = Array.from({ length: st.codeLength }, (_, i) =>
      `<span class="dial-step ${entered.length > i ? '' : 'empty'}">${entered[i] !== undefined ? entered[i] : '·'}</span>`).join('');
    document.querySelectorAll('.dial-controls button, .dial-hub').forEach(b => { b.disabled = locked() || pending; });
    $('#sheetSub').textContent = subText();
  };
  const submit = async () => {
    pending = true; update();
    const r = await attemptCode(zi, entered);
    pending = false;
    handleAttempt(r, () => { entered = ''; cur = 0; update(); });
  };
  const build = () => {
    const nums = Array.from({ length: 10 }, (_, i) => {
      const ang = i * 36;
      return `<button class="dial-num" data-n="${i}" style="transform:rotate(${ang}deg) translate(0,-96px) rotate(${-ang}deg)" aria-label="${i}">${i}</button>`;
    }).join('');
    openSheet('🔒 금고 다이얼', subText(), `
      <div class="dial-wrap">
        <div class="dial-stage">
          <div class="dial"></div>
          <div class="dial-ring">${nums}</div>
          <div class="dial-pointer"></div>
          <button class="dial-hub" aria-label="현재 숫자 확정"><span class="hub-digit">0</span><span class="hub-label">확정</span></button>
        </div>
        <div class="dial-steps"></div>
        <div class="dial-controls">
          <button class="btn" data-turn="-1" aria-label="반시계로 돌리기">↺</button>
          <button class="btn" data-turn="1" aria-label="시계로 돌리기">↻</button>
          <button class="btn ghost" data-reset>지움</button>
        </div>
      </div>`, 'metal dial-sheet');
    document.querySelectorAll('.dial-num').forEach(b => b.onclick = () => {
      if (locked() || pending) return;
      const n = Number(b.dataset.n);
      if (n === cur) return;
      cur = n; snd.dial(); update();
    });
    document.querySelectorAll('[data-turn]').forEach(b => b.onclick = () => {
      if (locked() || pending) return;
      cur = (cur + Number(b.dataset.turn) + 10) % 10; snd.dial(); update();
    });
    const reset = document.querySelector('[data-reset]');
    if (reset) reset.onclick = () => { if (locked() || pending) return; entered = ''; snd.key(); update(); };
    const hub = document.querySelector('.dial-hub');
    if (hub) hub.onclick = () => {
      if (locked() || pending || entered.length >= st.codeLength) return;
      entered += String(cur);
      snd.tumbler();
      if (entered.length === st.codeLength) return void submit();
      cur = 0; update();
    };
    update();
  };
  lockRefresh = update;
  build();
}

/* 2단계 · 서랍 자물쇠: 숫자 휠 세 개를 돌려 당긴다 */
function openWheelLock(zi) {
  const st = stages()[zi];
  let digits = Array(st.codeLength).fill(0);
  let pending = false;
  const locked = () => !!(S && S.lockoutSec > 0);
  const subText = () => locked()
    ? `경보 작동 중 — ${S.lockoutSec}초간 입력할 수 없다`
    : `철제 휠 ${st.codeLength}개를 돌린다 · 시도 ${S.attempts[zi]}/${S.maxAttempts} · 오답 -30초`;
  const update = () => {
    if (!document.querySelector('.wheels')) return;
    document.querySelectorAll('[data-win]').forEach(el => {
      el.textContent = digits[Number(el.dataset.win)];
      el.classList.toggle('blank', false);
    });
    document.querySelectorAll('.wheels button, [data-pull]').forEach(b => { b.disabled = locked() || pending; });
    $('#sheetSub').textContent = subText();
  };
  const submit = async () => {
    pending = true; update();
    const r = await attemptCode(zi, digits.join(''));
    pending = false;
    handleAttempt(r, () => { update(); });
  };
  const build = () => {
    openSheet('🔒 서랍 자물쇠', subText(), `
      <div class="wheels">${digits.map((d, i) => `
        <div class="wheel">
          <button data-i="${i}" data-dir="1" aria-label="${i + 1}번째 휠 올리기">▲</button>
          <span class="win" data-win="${i}">${d}</span>
          <button data-i="${i}" data-dir="-1" aria-label="${i + 1}번째 휠 내리기">▼</button>
          <span class="wheel-label">${i + 1}번째</span>
        </div>`).join('')}</div>
      <div class="dial-controls" style="margin-top:18px">
        <button class="btn primary" data-pull>서랍 당기기</button>
      </div>
      <div class="drawer-plate">손잡이 옆 명판: "왼쪽부터 세 자리. 돌린 뒤 당겨라."</div>`, 'metal');
    document.querySelectorAll('.wheels button').forEach(b => b.onclick = () => {
      if (locked() || pending) return;
      const i = Number(b.dataset.i);
      digits[i] = (digits[i] + Number(b.dataset.dir) + 10) % 10;
      snd.wheel(); update();
    });
    const pull = document.querySelector('[data-pull]');
    if (pull) pull.onclick = () => { if (locked() || pending) return; submit(); };
    update();
  };
  lockRefresh = update;
  build();
}

/* 3·4단계 · 키패드(캐비닛 / 출구 도어락) */
function openKeypadLock(zi, variant) {
  const st = stages()[zi];
  let input = '', pending = false;
  const locked = () => !!(S && S.lockoutSec > 0);
  const subText = () => locked()
    ? `경보 작동 중 — ${S.lockoutSec}초간 입력할 수 없다`
    : `${st.codeLength}자리 입력 · 시도 ${S.attempts[zi]}/${S.maxAttempts} · 오답 -30초`;
  const update = () => {
    const disp = document.querySelector('.code-display');
    if (!disp) return;
    disp.textContent = input.padEnd(st.codeLength, '·');
    document.querySelectorAll('.keypad button').forEach(b => { b.disabled = locked() || pending; });
    $('#sheetSub').textContent = subText();
  };
  const submit = async () => {
    if (input.length < st.codeLength) { toast('자릿수가 모자라다.'); return; }
    pending = true; update();
    const r = await attemptCode(zi, input);
    pending = false;
    handleAttempt(r, () => { input = ''; update(); });
  };
  const build = () => {
    const header = variant === 'door'
      ? `<div class="door-handle"><span>누르고 당기면 열린다</span><span class="bar"></span></div>`
      : `<div class="cab-latch">진열 캐비닛 · 강철 잠금쇠</div>`;
    openSheet(variant === 'door' ? '🚪 출구 도어락' : '🔒 캐비닛 키패드', subText(),
      `${header}
       <div class="code-display">${'·'.repeat(st.codeLength)}</div>
       <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '지움', 0, '입력'].map(k =>
         `<button data-k="${k}">${k}</button>`).join('')}</div>`,
      `metal v-${variant}`);
    document.querySelectorAll('.keypad button').forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      if (locked() || pending) return;
      if (k === '지움') { input = input.slice(0, -1); snd.wheel(); }
      else if (k === '입력') { submit(); return; }
      else if (input.length < st.codeLength) { input += k; snd.key(); }
      update();
    });
    update();
  };
  lockRefresh = update;
  build();
}

/* ---------- 엔딩 (서버 판정 결과 표시) ---------- */
let endingShown = false;
function endGame() {
  if (endingShown || !S || !S.over) return;
  endingShown = true;
  $('#codeFab').classList.add('hidden');
  clearInterval(timerInt); clearInterval(heartInt); clearInterval(syncInt);
  closeSheet(); focusZone(-1); document.body.classList.remove('tension', 'equipped');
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
  const url = shareUrl();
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
    <div class="seed-box">
      <label>같은 판 공유 · 시드 ${esc(S.seed)}</label>
      <div class="seed-line">
        <input value="${esc(S.seed)}" readonly aria-label="시드">
        <button class="btn sm ghost" id="endCopy">링크 복사</button>
      </div>
      <p class="dim tiny">${esc(url)}</p>
    </div>
    <div class="diff">
      <button class="btn primary diff-btn" id="againSame">↺ 같은 시드로 다시</button>
      <button class="btn diff-btn" id="againNew">🎲 새 시드로 새 판</button>
    </div>
    <p class="dim tiny"><a href="index.html">기존 프로토타입(두산 편)</a></p>`;
  $('#ending').classList.remove('hidden');
  const copy = $('#endCopy');
  if (copy) copy.onclick = () => copyText(url, '같은 판 링크를 복사했습니다. 가족에게 붙여넣으세요.');
  $('#againSame').onclick = () => { location.href = url; };
  $('#againNew').onclick = () => { const u = new URL(location.href); u.search = ''; location.href = u.toString(); };
  if (win) snd.door(); else snd.alarm();
}

/* ---------- 메모장 ---------- */
function memoKey() { return 'kbo-escape-v2-memo-' + (S ? S.seed : 'preview'); }
function memoText() { try { return localStorage.getItem(memoKey()) || ''; } catch (e) { return ''; } }
function saveMemo(text) {
  try { localStorage.setItem(memoKey(), text); } catch (e) {}
  renderMemoPreview();
  const st = $('#memoState');
  if (st) st.textContent = '자동 저장 ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
}
function renderMemoPreview() {
  const t = memoText().trim();
  $('#memoPreview').textContent = t ? t.slice(0, 160) : '떠오른 숫자와 이름을 적어 두세요.';
  $('#memoSaved').textContent = t ? '저장됨' : '';
}
function openMemo() {
  const text = memoText();
  openSheet('📝 메모장', `이 판(시드 ${S ? S.seed : '—'}) 메모 · 이 브라우저에 자동 저장`,
    `<textarea class="memo-area" id="memoArea" spellcheck="false"
       placeholder="이름-숫자 후보, 계산 결과, 열어 본 코드를 적어 두세요.">${esc(text)}</textarea>
     <div class="memo-bar">
       <button class="memo-chip" data-ins="코드표 배치">📋 코드표</button>
       <button class="memo-chip" data-ins="자물쇠 열기">🔒 자물쇠</button>
       <button class="memo-chip" data-ins="확인된 자리">🔍 확인</button>
       <button class="btn sm ghost" id="memoClear">비우기</button>
       <button class="btn sm primary" id="memoDone">닫기</button>
     </div>
     <p class="memo-state" id="memoState">자동 저장</p>`, 'metal memo-sheet');
  const area = $('#memoArea');
  if (!area) return;
  area.focus();
  let t = null;
  area.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => saveMemo(area.value), 350);
  });
  document.querySelectorAll('.memo-chip[data-ins]').forEach(b => b.onclick = () => {
    const line = b.dataset.ins + ' — ';
    area.value += (area.value && !area.value.endsWith('\n') ? '\n' : '') + line;
    saveMemo(area.value);
    area.focus();
  });
  $('#memoClear').onclick = () => { area.value = ''; saveMemo(''); area.focus(); };
  $('#memoDone').onclick = () => { saveMemo(area.value); closeSheet(); };
}

/* ---------- 공용 ---------- */
let toastAt = 0;
function toast(msg, kind, ms, minGapMs) {
  const now = Date.now();
  if (minGapMs && now - toastAt < minGapMs) return; // 같은 안내 도배 방지
  toastAt = now;
  const box = $('#toasts');
  while (box.children.length >= 3) box.firstElementChild.remove();
  const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg;
  box.appendChild(t); setTimeout(() => t.remove(), ms || 3400);
}
async function copyText(text, okMsg) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
    else {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta);
      ta.select(); document.execCommand('copy'); ta.remove();
    }
    toast(okMsg || '복사했습니다.', 'good');
  } catch (e) { toast('복사할 수 없습니다. 주소를 직접 선택해 주세요.', 'bad'); }
}
$('#codeFab').onclick = () => $('#codeBtn').click();
document.querySelectorAll('.diff-btn[data-min]').forEach(b => b.onclick = () => newGame(+b.dataset.min));
$('#restartBtn').onclick = () => { const u = new URL(location.href); if (S) { u.searchParams.set('seed', S.seed); u.searchParams.set('min', String(Math.round(S.totalSec / 60))); } location.href = u.toString(); };
$('#newSeedBtn').onclick = () => { const u = new URL(location.href); u.search = ''; location.href = u.toString(); };
$('#wideBtn').onclick = () => focusZone(-1);
$('#soundBtn').onclick = e => { soundOn = !soundOn; e.target.textContent = soundOn ? '🔊' : '🔇'; e.target.setAttribute('aria-pressed', soundOn); };
$('#rotateOk').onclick = () => document.body.classList.add('portrait-ok');
$('#memoBtn').onclick = openMemo;
$('#memoOpen').onclick = openMemo;
$('#seedChip').onclick = () => copyText(shareUrl(), `시드 ${S ? S.seed : ''} 링크를 복사했습니다. 가족에게 보내면 같은 판이 열립니다.`);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncState(); });
try { const best = JSON.parse(localStorage.getItem('kbo-escape-v2-best') || 'null');
  if (best) $('#bestRecord').textContent = `최고 기록: 남은 시간 ${fmt(best.left)} · 힌트 ${best.hints}회 · 오답 ${best.wrong}회 (${best.date})`; } catch (e) {}

/* 해금 연출: 단계마다 빛·흔들림·소리가 다르다 */
function fxUnlock(zi) {
  const fx = ['fx-safe', 'fx-drawer', 'fx-cabinet', 'fx-door'][zi];
  const burst = $('#burst');
  burst.className = ['burst-gold', 'burst-wood', 'burst-gold', 'burst-cool'][zi];
  burst.style.left = LOCK_POS[zi][0] + '%'; burst.style.top = LOCK_POS[zi][1] + '%';
  void burst.offsetWidth; burst.classList.add('go');
  document.body.classList.remove('fx-safe', 'fx-drawer', 'fx-cabinet', 'fx-door');
  void document.body.offsetWidth;
  document.body.classList.add(fx);
  setTimeout(() => document.body.classList.remove(fx), 2300);
  const lockEl = document.querySelectorAll('.hot.lock')[zi];
  if (lockEl) { lockEl.classList.add('spin'); setTimeout(() => lockEl.classList.remove('spin'), 900); }
  const next = document.querySelector(`.zone-shade[data-zone="${Math.min(zi + 1, 3)}"]`);
  if (next) { next.classList.add('just-opened'); setTimeout(() => next.classList.remove('just-opened'), 1300); }
  (snd[['safe', 'drawer', 'cabinet', 'door'][zi]] || snd.safe)();
}
/* 손전등: 포인터를 따라다니는 빛 (터치 포함) */
const sceneEl = $('#scene');
sceneEl.addEventListener('pointermove', e => {
  const r = sceneEl.getBoundingClientRect();
  sceneEl.style.setProperty('--tx', ((e.clientX - r.left) / r.width * 100) + '%');
  sceneEl.style.setProperty('--ty', ((e.clientY - r.top) / r.height * 100) + '%');
});

/* ---------- 시작: 주소의 시드/난이도 반영 후 인트로 미리보기 ---------- */
(function initFromUrl() {
  const p = new URLSearchParams(location.search);
  const seed = (p.get('seed') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  if (seed) {
    $('#seedInput').value = seed;
    $('#seedHint').innerHTML = `주소의 시드 <b>${esc(seed)}</b> — 시작하면 같은 판이 열립니다.`;
  }
  const min = Number(p.get('min'));
  if ([25, 20, 15].includes(min))
    document.querySelectorAll('.diff-btn[data-min]').forEach(b => b.classList.toggle('primary', +b.dataset.min === min));
  $('#seedClear').onclick = () => { $('#seedInput').value = ''; $('#seedInput').focus(); };
})();
renderAll(); tickClock(); renderMemoPreview();
