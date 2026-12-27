'use strict';
/* 야구장 방탈출 클라이언트 — 정답 판정은 서버(server.js)가 한다.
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
  { lock: '금고 다이얼', zone: '구역 1 · 금고 사무실', codeLength: 3, props: [] },
  { lock: '서랍 키패드', zone: '구역 2 · 기록실', codeLength: 3, props: [] },
  { lock: '캐비닛 다이얼', zone: '구역 3 · 장비 보관실', codeLength: 3, props: [] },
  { lock: '출구 도어락', zone: '구역 4 · 복도 출구', codeLength: 4, props: [] },
];
const TOOLS = {
  magnifier: { icon: '🔎', name: '확대경' },
  uv: { icon: '🔦', name: 'UV 손전등' },
  driver: { icon: '🪛', name: '드라이버' },
};
let sessionId = null;
let codeClueDeck = window.KboClueDeck.create();
let S = null;              // 서버가 내려준 상태
let displayLeft = 1200;    // 화면 표시용 남은 시간(초)
let seen = new Set();      // 열어본 단서 (표시용)
let propCache = new Map(); // 단서 본문 캐시
let codeTableCache = null;
let selectedTool = null;   // 'magnifier' | 'uv' | 'driver' | null
let hiddenCache = [null, null, null, null]; // 단계별 숨은 단서 {title,body,tool}
let triedSpots = new Set(); // '단계-지점-도구' — 이미 살펴본 조합 (표시용)
let toolPending = false;
let endingShown = false;
let timerInt = null, heartInt = null, syncInt = null;
const TEAM_OPTIONS = [
  ['kia','KIA 타이거즈'],['kt','KT 위즈'],['lg','LG 트윈스'],['nc','NC 다이노스'],['ssg','SSG 랜더스'],
  ['doosan','두산 베어스'],['lotte','롯데 자이언츠'],['samsung','삼성 라이온즈'],['kiwoom','키움 히어로즈'],['hanwha','한화 이글스'],
];
const TEAM_HEADLINES = {
  kia: '한국시리즈에 오르면 반드시 우승했던 호랑이의 기록실 · 광주-기아 챔피언스 필드',
  kt: '창단 8년 만에 통합우승을 이룬 마법사의 기록실 · 수원 케이티 위즈 파크',
  lg: '29년의 기다림을 끝낸 쌍둥이의 잠실 기록실 · 서울 잠실야구장',
  nc: '창원에서 공룡이 정상에 오른 2020년의 기록실 · 창원 NC 파크',
  ssg: '와이어투와이어 우승까지, 인천 상륙의 기록실 · 인천 SSG 랜더스필드',
  doosan: '원년 우승부터 화수분 야구까지, 곰의 잠실 기록실 · 서울 잠실야구장',
  lotte: '최동원의 4승과 사직의 함성, 갈매기의 기록실 · 부산 사직야구장',
  samsung: '4년 연속 우승의 왕조, 사자의 대구 기록실 · 대구 삼성 라이온즈 파크',
  kiwoom: '아직 오지 않은 첫 우승을 기다리는 영웅의 기록실 · 서울 고척 스카이돔',
  hanwha: '1999년의 우승과 새 둥지, 독수리의 대전 기록실 · 대전 한화생명 볼파크',
};
let selectedTeam = 'doosan';
function teamName(id) { const t = TEAM_OPTIONS.find(x => x[0] === id); return t ? t[1] : '두산 베어스'; }
function renderTeamGrid() {
  const grid = $('#teamGrid'); if (!grid) return;
  grid.innerHTML = TEAM_OPTIONS.map(([id, name]) =>
    `<button type="button" class="team-btn${id === selectedTeam ? ' sel' : ''}" role="radio" aria-checked="${id === selectedTeam}" data-team="${id}">${name}</button>`).join('');
  grid.querySelectorAll('.team-btn').forEach(b => b.onclick = () => { selectedTeam = b.dataset.team; renderTeamGrid(); });
  const brand = $('#brandTeam'); if (brand) brand.textContent = `${teamName(selectedTeam)} 기록 보관실 · 4개의 자물쇠`;
  const storyEl = $('#teamStory'); if (storyEl) storyEl.textContent = TEAM_HEADLINES[selectedTeam] || '';
}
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

async function newGame(minutes, seed, team) {
  const cleanSeed = typeof seed === 'string' ? seed.trim() : '';
  let result;
  try {
    const payload = { minutes, team: team || selectedTeam };
    if (cleanSeed) payload.seed = cleanSeed;
    result = await api('/api/session', { method: 'POST', body: JSON.stringify(payload) });
  } catch (e) {
    toast('서버에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.', 'bad');
    return;
  }
  if (result.status !== 201) {
    toast(result.data.error || '게임을 시작할 수 없습니다.', 'bad');
    return;
  }
  sessionId = result.data.sessionId;
  codeClueDeck = window.KboClueDeck.create();
  seen = new Set(); propCache = new Map(); codeTableCache = null;
  selectedTool = null; hiddenCache = [null, null, null, null];
  triedSpots = new Set(); toolPending = false; endingShown = false;
  document.body.classList.remove('win', 'lose');
  $('#intro').classList.add('hidden'); $('#ending').classList.add('hidden');
  document.body.classList.remove('tension');
  applyState(result.data.state);
  startTimer();
  toast('🧩 코드판은 한 번만 맞추면 확정됩니다. 아래 코드판 버튼을 눌러 클루를 보고 숫자 타일을 배치하세요.', 'good', 5200);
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
/* 단계 배경(금고 사무실/기록실/장비 보관실/복도) 위 좌표(%).
   배경 이미지가 바뀌면 이 좌표만 고치면 된다. */
const LOCK_POS = [[13, 38], [86, 58], [55, 38], [83, 47]];
const PROP_POS = [
  [[76, 20], [56, 57], [88, 50]],   // 트로피 진열장 · 책상 서류 · 책장
  [[28, 30], [68, 38], [90, 78]],   // 창가 · 액자 · 서류 상자
  [[10, 32], [36, 45], [68, 48]],   // 헬멧 선반 · 글러브 선반 · 상자 더미
  [[32, 48], [18, 72], [58, 42]],   // 액자 · 벤치 헬멧 · 벽등
];
/* 도구로 살펴볼 수 있는 탐색 지점 (단계별 3곳) */
const SEARCH_POS = [
  [[24, 72], [47, 66], [84, 34]],   // 금고 아래 · 책상 서랍 · 진열장 선반
  [[18, 70], [55, 70], [80, 28]],   // 캐비닛 아래 · 바닥 · 파일 선반
  [[18, 72], [48, 64], [84, 56]],   // 공 바구니 · 배트 묶음 · 창가 상자
  [[45, 78], [70, 62], [95, 35]],   // 복도 바닥 · 문 옆 벽 · 큰 액자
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
  /* 단계마다 배경이 바뀌므로 확대하지 않고 방 전체를 보여준다 */
  $('#room').style.transform = 'scale(1)';
}
function hiddenFoundArr() {
  return (S && Array.isArray(S.hiddenFound)) ? S.hiddenFound : [false, false, false, false];
}
function seedText() { return (S && S.seed !== undefined && S.seed !== null) ? String(S.seed) : ''; }
function gameMinutes() { return S && S.totalSec ? Math.round(S.totalSec / 60) : 20; }
function shareLink() {
  const seed = seedText();
  if (!seed) return '';
  const team = (S && S.team && S.team.id) || selectedTeam;
  return `${location.origin}${location.pathname}?seed=${encodeURIComponent(seed)}&min=${gameMinutes()}&team=${encodeURIComponent(team)}`;
}
async function copyShareLink() {
  const link = shareLink();
  if (!link) { toast('아직 시드가 없습니다. 게임을 시작하면 표시됩니다.'); return; }
  try { await navigator.clipboard.writeText(link); toast('🔗 같은 판 링크를 복사했습니다.', 'good'); return; }
  catch (e) { /* 아래 폴백 */ }
  const ta = document.createElement('textarea');
  ta.value = link; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) {}
  ta.remove();
  toast(ok ? '🔗 같은 판 링크를 복사했습니다.' : '복사에 실패했습니다. 시드 ' + seedText() + ' 를 직접 알려주세요.', ok ? 'good' : 'bad', 4600);
}
function renderAll() {
  const st = stages(), cur = curStage();
  $('#ribbon').innerHTML = st.map((s, i) =>
    `<li class="${i < cur ? 'done' : i === cur ? 'now' : ''}">${i < cur ? '🔓' : '🔒'} ${esc(s.lock)}</li>`).join('');
  /* 배경이 단계마다 바뀌므로 구역 덮개는 현재 구역 이름표만 남긴다 */
  document.querySelectorAll('.zone-shade').forEach((el, i) => {
    el.style.display = i === Math.min(cur, 3) ? '' : 'none';
    el.className = 'zone-shade now';
    const plate = el.querySelector('.zone-plate');
    if (plate && st[Math.min(cur, 3)]) plate.textContent = st[Math.min(cur, 3)].zone;
  });
  document.body.classList.toggle('lockout', !!(S && !S.over && S.lockoutSec > 0));
  $('#stageBadge').textContent = `${Math.min(cur + 1, 4)} / 4`;
  $('#seedText').textContent = seedText() || '—';
  const foundCount = hiddenFoundArr().filter(Boolean).length;
  $('#toolStatus').textContent = `숨은 단서 ${foundCount}/4`;
  document.querySelectorAll('.tool-btn').forEach(b => {
    const on = b.dataset.tool === selectedTool;
    b.classList.toggle('sel', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  $('#toolBar').classList.toggle('hidden', !S || S.over);
  if (S && cur < 4) {
    const s = st[cur];
    $('#objTitle').textContent = `${s.zone} — ${s.lock} 열기 (${s.codeLength}자리)`;
    const inv = Array.isArray(S.inventory) ? S.inventory : [];
    const lastReward = inv.length ? inv[inv.length - 1] : null;
    const chapter = S.story && S.story.chapters && S.story.chapters[cur];
    $('#objDesc').textContent = !S.codeAligned
      ? `${S.story ? S.story.archive + ' ' : ''}먼저 코드판 버튼을 눌러 기록실 열쇠와 클루 카드를 보고 숫자 타일을 이름 옆에 배치하세요.`
      : (chapter ? chapter.body + ' ' : '') + (lastReward && cur > 0
        ? `보유 아이템: ${lastReward.icon} ${lastReward.title} — ${lastReward.helps}`
        : '단서 소품 3개를 모아 이름을 확정하고 코드표에서 숫자를 조회하세요.');
    $('#codeBtn').textContent = S.codeAligned ? '📋 확정 코드표' : '🧩 코드판 배치!';
    $('#codeBtn').classList.toggle('alert', !S.codeAligned);
    const fab = $('#codeFab');
    fab.classList.toggle('hidden', S.over);
    fab.classList.toggle('alert', !S.codeAligned);
    fab.textContent = S.codeAligned ? '📋 확정된 코드표 보기' : '🧩 코드판부터 풀기 (한 번만)';
    $('#attempts').textContent = `시도 ${S.attempts[cur]} / ${S.maxAttempts}회 · 힌트 ${S.hintLevel[cur]} / 3단 사용`
      + (hiddenFoundArr()[cur] ? ' · 숨은 단서 찾음 ✓' : ' · 숨은 단서 미발견');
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
  if (cur >= 4) return;
  const st = stages()[cur];
  /* 자물쇠 (현재 단계 배경 위) */
  const lock = document.createElement('button');
  lock.className = 'hot lock' + (LOCK_POS[cur][0] > 90 ? ' edge' : '');
  lock.style.left = LOCK_POS[cur][0] + '%'; lock.style.top = LOCK_POS[cur][1] + '%';
  lock.setAttribute('aria-label', st.lock + ' 자물쇠');
  lock.innerHTML = `🔒<span class="tag">${esc(st.lock)}</span>`;
  lock.disabled = !S || S.over;
  lock.onclick = () => openLock(cur);
  box.appendChild(lock);
  /* 단서 소품 */
  st.props.forEach((p, pi) => {
    const b = document.createElement('button');
    const id = cur + '-' + pi;
    const pos = PROP_POS[cur][pi] || [50, 30 + pi * 14];
    b.className = 'hot' + (seen.has(id) ? ' seen' : '') + (pos[0] > 90 ? ' edge' : '');
    b.style.left = pos[0] + '%'; b.style.top = pos[1] + '%';
    b.setAttribute('aria-label', p.title);
    b.innerHTML = `${p.icon}<span class="tag">${esc(p.title)}</span>`;
    b.disabled = !S || S.over;
    b.onclick = () => openProp(cur, pi);
    box.appendChild(b);
  });
  /* 도구 탐색 지점 */
  const found = !!hiddenFoundArr()[cur];
  SEARCH_POS[cur].forEach((pos, si) => {
    const b = document.createElement('button');
    const tried = selectedTool && triedSpots.has(`${cur}-${si}-${selectedTool}`);
    b.className = 'hot search' + (found ? ' found' : '') + (selectedTool && !found ? ' armed' : '')
      + (tried ? ' tried' : '') + (pos[0] > 90 ? ' edge' : '');
    b.style.left = pos[0] + '%'; b.style.top = pos[1] + '%';
    b.setAttribute('aria-label', found ? '숨은 단서를 찾은 지점' : '탐색 지점');
    b.innerHTML = `${found ? '✓' : selectedTool ? TOOLS[selectedTool].icon : '？'}<span class="tag">${found ? '숨은 단서 찾음' : '탐색 지점'}</span>`;
    b.disabled = !S || S.over || toolPending;
    b.onclick = () => useToolAt(cur, si);
    box.appendChild(b);
  });
}
function renderClues() {
  const list = [...seen].map(id => { const [z, p] = id.split('-').map(Number);
    const prop = stages()[z] && stages()[z].props[p];
    return { label: prop ? `${prop.icon} ${prop.title}` : id, kind: 'prop', z, p }; });
  hiddenCache.forEach((h, z) => {
    if (h) list.push({ label: `${(TOOLS[h.tool] || {}).icon || '🔎'} ${h.title} (숨은 단서)`, kind: 'hidden', z });
  });
  ((S && S.inventory) || []).forEach(r => {
    list.push({ label: `${r.icon} ${r.title} (보유 아이템)`, kind: 'reward', reward: r });
  });
  $('#clueCount').textContent = list.length + '개';
  $('#clueList').innerHTML = list.length ? '' : '<p class="dim">아직 없습니다. 소품을 눌러보세요.</p>';
  list.forEach(c => { const b = document.createElement('button');
    b.className = 'clue' + (c.kind === 'hidden' ? ' hidden-clue' : ''); b.textContent = c.label;
    b.onclick = () => c.kind === 'hidden' ? openHidden(c.z) : c.kind === 'reward' ? openReward(c.reward) : openProp(c.z, c.p);
    $('#clueList').appendChild(b); });
}
function openHidden(z) {
  const h = hiddenCache[z];
  if (!h) { toast('이미 찾은 숨은 단서입니다.'); return; }
  const t = TOOLS[h.tool] || {};
  openSheet(`${t.icon || '🔎'} ${h.title}`, `숨은 단서 · ${t.name || h.tool || ''}로 발견`, esc(h.body));
}
function openReward(r) {
  if (!r) return;
  openSheet(`${r.icon} ${r.title}`, '자물쇠 안에서 얻은 아이템', `${esc(r.body)}\n\n▶ ${esc(r.helps)}`);
}
/* 도구 사용: 선택한 도구로 탐색 지점을 살펴본다. 판정은 서버가 한다. */
async function useToolAt(stage, spot) {
  if (!S || S.over || toolPending) return;
  if (hiddenFoundArr()[stage]) { openHidden(stage); return; }
  if (!selectedTool) {
    toast('먼저 아래 도구 바에서 확대경·UV 손전등·드라이버 중 하나를 고르세요.', '', 4200);
    const bar = $('#toolBar');
    bar.classList.remove('nudge'); void bar.offsetWidth; bar.classList.add('nudge');
    return;
  }
  const tool = selectedTool;
  toolPending = true; renderHotspots();
  let result;
  try {
    result = await api(`/api/session/${sessionId}/tool`,
      { method: 'POST', body: JSON.stringify({ stage, tool }) });
  } catch (e) {
    toolPending = false; renderHotspots();
    toast('서버에 연결할 수 없습니다.', 'bad'); return;
  }
  toolPending = false;
  const { status, data } = result;
  if (status !== 200) {
    if (data.state) applyState(data.state); else renderHotspots();
    toast(data.message || data.error || '지금은 살펴볼 수 없습니다.', 'bad');
    return;
  }
  if (data.found && data.hidden) {
    hiddenCache[stage] = data.hidden;
    snd.ok();
    if (data.state) applyState(data.state); else renderAll();
    toast(data.message || '숨은 단서를 찾았다!', 'good');
    openHidden(stage);
  } else {
    triedSpots.add(`${stage}-${spot}-${tool}`);
    snd.key();
    if (data.state) applyState(data.state); else renderHotspots();
    toast(data.message || `${TOOLS[tool].name}로는 아무것도 보이지 않는다. 다른 도구로 살펴보자.`, '', 4200);
  }
}

/* ---------- 모달 ---------- */
let sheetTrigger = null;
function openSheet(title, sub, bodyHTML, kind) {
  $('#sheetTitle').textContent = title; $('#sheetSub').textContent = sub || '';
  $('#sheetBody').innerHTML = bodyHTML;
  document.querySelector('.sheet').className = 'sheet ' + (kind || 'paper');
  const m = $('#modal');
  if (!m.classList.contains('open')) sheetTrigger = document.activeElement;
  m.classList.remove('open'); void m.offsetWidth; // 팝업 애니메이션 재시작
  m.classList.add('open');
  m.removeAttribute('aria-hidden');
}
function closeSheet() {
  const modal = $('#modal');
  if (modal.contains(document.activeElement)) sheetTrigger?.focus({ preventScroll: true });
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  sheetTrigger = null;
}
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
let boardKinds = {}; // 항목 -> 'player'|'team'|'history' (서버가 내려준다)
const KIND_LABEL = { player: '선수', team: '상대 팀', history: '구단 역사' };
/* 현재 배치에서 클루가 성립하는지. 관련된 이름이 다 놓였을 때만 판정한다. */
function clueSatisfied(clue, placement) {
  const A = placement[clue.a], B = placement[clue.b], C = placement[clue.c];
  const has = x => x !== undefined && x !== null;
  switch (clue.kind) {
    case 'parity': case 'story': return has(A) && A % 2 === clue.v;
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
      if (!owner) return false;
      const kind = boardKinds[owner] || (TEAM_NAMES.has(owner) ? 'team' : 'player');
      return kind === clue.cat;
    }
  }
  return false;
}
/* 코드판 화면 자체에 구단 서사를 보여주는 기록 명판 */
function storyPlaque(story) {
  if (!story) return '';
  const chips = [story.symbol && `상징 ${story.symbol}`, story.stadium]
    .filter(Boolean).map(c => `<span class="plaque-chip">${esc(c)}</span>`).join('');
  return `<div class="story-plaque">
    <div class="plaque-head"><span class="plaque-badge">${esc(story.symbol || '기록')}</span>
      <b>${esc(story.headline || '')}</b></div>
    ${story.archive ? `<p class="plaque-archive">${esc(story.archive)}</p>` : ''}
    ${chips ? `<div class="plaque-chips">${chips}</div>` : ''}
  </div>`;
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
    const kindByName = {};
    (data.roster || []).forEach((n, i) => kindByName[n] = (data.kinds || [])[i] || 'player');
    const rows = Object.entries(data.codeTable)
      .map(([n, d]) => `<tr class="${kindByName[n] === 'player' ? '' : 'history-row'}"><td>${esc(n)} <small>${KIND_LABEL[kindByName[n]] || ''}</small></td><td><b>${d}</b></td></tr>`).join('');
    openSheet('📋 코드표 확정 — 이후 단계는 조회만!', '실제 기록과 무관 · 판마다 새로 생성 · 다시 조합하지 않음',
      `${storyPlaque(data.story)}<table><tr><th>항목</th><th>숫자</th></tr>${rows}</table>\n벽 기록판 순서: ${data.roster.map(esc).join(' · ')}`);
    return;
  }
  const placement = {};           // 항목 -> 숫자 타일 (없으면 null)
  boardKinds = {};
  data.names.forEach((n, i) => { placement[n] = null; boardKinds[n] = (data.kinds || [])[i] || 'player'; });
  let selected = null;            // 선택된 타일 숫자 (탭 배치용)
  let pending = false;
  const trayDigits = () => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    .filter(d => !Object.values(placement).includes(d));
  const placedCount = () => Object.values(placement).filter(v => v !== null).length;

  const draw = () => {
    const sheetEl = document.querySelector('.code-sheet .sheet-b');
    const prevScroll = sheetEl ? sheetEl.scrollTop : 0;
    const locked = data.lockoutSec > 0;
    const clueOk = data.clues.map(c => clueSatisfied(c, placement));
    const allPlaced = placedCount() === 10;
    openSheet('🧩 코드판 타일이 흩어졌다!', data.story ? `${data.story.headline} · 기록실 열쇠부터 보세요` : '클루를 보고 숫자 타일을 이름 옆에 배치하세요',
      `${storyPlaque(data.story)}<div class="code-layout">
         <div class="code-side" id="codeClueDeck"></div>
         <div class="code-main">
           <div class="code-board" id="codeBoard">${data.names.map((n, i) =>
             `<div class="code-row ${boardKinds[n] === 'player' ? '' : 'history-row'}"><span class="code-name"><small>벽 기록판 ${i + 1}번째 · ${KIND_LABEL[boardKinds[n]] || '선수'}</small>${esc(n)}</span>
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
    window.KboClueDeck.render($('#codeClueDeck'), codeClueDeck, data.clues, clueOk);
    document.querySelector('.sheet-b').scrollTop = prevScroll;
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
      toast('🧩 코드표 확정! 이제 모든 단계에서 조회만 하면 됩니다.', 'good');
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

/* ---------- 자물쇠 조작 ----------
   1단계 금고 다이얼 휠 / 2단계 서랍 키패드 / 3단계 캐비닛 다이얼 / 4단계 도어락 키패드.
   입력 방식만 다르고 판정은 기존 attempt API가 한다. */
function openLock(zi) {
  const st = stages()[zi];
  const kind = zi === 0 ? 'dial' : zi === 1 ? 'keypad' : zi === 2 ? 'dial' : 'doorlock';
  let digits = Array(st.codeLength).fill(0);   // 다이얼용
  let input = '';                              // 키패드용
  let pending = false;
  const code = () => kind === 'dial' ? digits.join('') : input;

  const draw = () => {
    const locked = S && S.lockoutSec > 0;
    const sub = locked ? `경보 작동 중 — ${S.lockoutSec}초간 입력할 수 없다`
      : `${st.codeLength}자리 입력 · 시도 ${S.attempts[zi]}/${S.maxAttempts} · 오답 -30초`;
    let body = '';
    if (kind === 'dial') {
      body = `<div class="dial-row" role="group" aria-label="다이얼">
        ${digits.map((d, i) => `<div class="dial-wheel">
          <button type="button" class="dial-btn" data-i="${i}" data-dir="1" aria-label="${i + 1}번째 숫자 올리기" ${locked || pending ? 'disabled' : ''}>▲</button>
          <div class="dial-digit" data-i="${i}" title="눌러도 올라갑니다">${d}</div>
          <button type="button" class="dial-btn" data-i="${i}" data-dir="-1" aria-label="${i + 1}번째 숫자 내리기" ${locked || pending ? 'disabled' : ''}>▼</button>
        </div>`).join('')}
      </div>
      <p class="lock-note">▲▼ 로 숫자를 맞추세요 (휠을 굴려도 됩니다)</p>
      <button type="button" class="btn primary wide lock-submit" ${locked || pending ? 'disabled' : ''}>${zi === 0 ? '금고 열기' : '캐비닛 열기'}</button>`;
    } else {
      const keys = kind === 'doorlock'
        ? [1, 2, 3, 4, 5, 6, 7, 8, 9, '지움', 0, '입력']
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, '지움', 0, '입력'];
      body = `<div class="code-display ${kind}">${(input ? '●'.repeat(input.length) : '').padEnd(st.codeLength, '·')}</div>
       <div class="keypad ${kind}">${keys.map(k =>
         `<button type="button" data-k="${k}" ${locked || pending ? 'disabled' : ''}>${k}</button>`).join('')}</div>
       ${kind === 'doorlock' ? '<p class="lock-note">도어락 — 입력 버튼을 눌러야 판정합니다</p>' : ''}`;
    }
    openSheet(`🔒 ${st.lock}`, sub, body, 'metal lock-sheet');
    if (kind === 'dial') {
      const turn = (i, dir) => { digits[i] = (digits[i] + dir + 10) % 10; snd.key(); draw(); };
      document.querySelectorAll('.dial-btn').forEach(b =>
        b.onclick = () => turn(+b.dataset.i, +b.dataset.dir));
      document.querySelectorAll('.dial-digit').forEach(el => {
        el.onclick = () => turn(+el.dataset.i, 1);
        el.onwheel = e => { e.preventDefault(); turn(+el.dataset.i, e.deltaY < 0 ? 1 : -1); };
      });
      const submitBtn = document.querySelector('.lock-submit');
      if (submitBtn) submitBtn.onclick = submit;
    } else {
      document.querySelectorAll('.keypad button').forEach(b => b.onclick = () => {
        const k = b.dataset.k; snd.key();
        if (k === '지움') input = input.slice(0, -1);
        else if (k === '입력') { submit(); return; }
        else if (input.length < st.codeLength) input += k;
        draw();
      });
    }
  };

  const submit = async () => {
    if (pending) return;
    if (code().length < st.codeLength) { toast('자릿수가 모자라다.'); return; }
    pending = true; draw();
    let result;
    try {
      result = await api(`/api/session/${sessionId}/attempt`,
        { method: 'POST', body: JSON.stringify({ code: code() }) });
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
      if (!data.state.over && data.reward) {
        toast(`🔓 ${stages()[wasStage].lock} 열림! 안에서 아이템을 찾았다.`, 'good', 4200);
        setTimeout(() => openReward(data.reward), 450);
      }
    } else {
      snd.bad(); input = ''; digits = Array(st.codeLength).fill(0);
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

/* ---------- 메모장 (localStorage 자동저장, 시드별) ---------- */
function memoKey() { return 'baseball-escape-memo:' + (seedText() || sessionId || 'preview'); }
function collectedTitles() {
  const titles = [];
  [...seen].forEach(id => { const [z, p] = id.split('-').map(Number);
    const prop = stages()[z] && stages()[z].props[p];
    if (prop) titles.push(`${prop.icon} ${prop.title}`); });
  hiddenCache.forEach(h => { if (h) titles.push(`${(TOOLS[h.tool] || {}).icon || '🔎'} ${h.title} (숨은 단서)`); });
  ((S && S.inventory) || []).forEach(r => titles.push(`${r.icon} ${r.title} (보유 아이템)`));
  return titles;
}
function openMemo() {
  const key = memoKey();
  let saved = '';
  try { saved = localStorage.getItem(key) || ''; } catch (e) {}
  const titles = collectedTitles();
  openSheet('📝 메모장', seedText() ? `시드 ${seedText()} 판 메모 · 자동저장` : '자동저장',
    `<textarea id="memoText" class="memo-text" rows="9" placeholder="숫자 후보, 단서 연결을 적어두세요…"></textarea>
     <div class="memo-actions">
       <span class="memo-saved" id="memoSaved">${saved ? '저장된 메모를 불러왔습니다' : ''}</span>
       <button type="button" class="btn sm ghost" id="memoClear">메모 지우기</button>
     </div>
     <p class="memo-insert-label">수집한 단서 제목 삽입</p>
     <div class="memo-insert">${titles.length
       ? titles.map((t, i) => `<button type="button" class="btn sm ghost" data-title="${esc(t)}">${esc(t)}</button>`).join('')
       : '<span class="dim">아직 수집한 단서가 없습니다.</span>'}</div>`,
    'paper memo-sheet');
  const ta = $('#memoText');
  ta.value = saved;
  const persist = () => {
    try { localStorage.setItem(key, ta.value); $('#memoSaved').textContent = '자동저장됨 ✓'; }
    catch (e) { $('#memoSaved').textContent = '저장할 수 없습니다'; }
  };
  ta.addEventListener('input', persist);
  $('#memoClear').onclick = () => { ta.value = ''; persist(); ta.focus(); };
  document.querySelectorAll('.memo-insert [data-title]').forEach(b => b.onclick = () => {
    const line = '- ' + b.dataset.title + ': ';
    ta.value += (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + line;
    persist(); ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  });
  ta.focus();
}

/* ---------- 엔딩 (서버 판정 결과 표시) ---------- */
function endGame() {
  if (endingShown || !S || !S.over) return;
  endingShown = true;
  $('#codeFab').classList.add('hidden');
  $('#toolBar').classList.add('hidden');
  clearInterval(timerInt); clearInterval(heartInt); clearInterval(syncInt);
  closeSheet(); focusZone(-1); document.body.classList.remove('tension');
  const win = S.win;
  document.body.classList.add(win ? 'win' : 'lose');
  document.body.classList.remove('lockout');
  const used = S.totalSec - S.remainingSec;
  let best = null;
  try { best = JSON.parse(localStorage.getItem('baseball-escape-best') || 'null');
    if (win && (!best || S.remainingSec > best.left)) {
      best = { left: S.remainingSec, hints: S.hintsUsed, wrong: S.wrong, date: new Date().toISOString().slice(0, 10) };
      localStorage.setItem('baseball-escape-best', JSON.stringify(best));
    } } catch (e) {}
  $('#endingCard').innerHTML = `
    <p class="kicker">${win ? 'ESCAPED · 4 / 4' : 'TIME UP'}</p>
    <h1>${win ? '탈출 성공! 🎉' : '기록 보관실에 갇혔다…'}</h1>
    <p class="lead">${win ? '도어락이 풀리고 복도 불빛이 쏟아진다. 오늘 경기의 진짜 하이라이트는 이거였다.'
      : '제한시간이 끝났다. 경비원이 문을 열 때까지, 코드표만 벽에서 빛난다.'}</p>
    ${seedText() ? `<p class="seed-row center"><span>이 판의 시드</span><code>${esc(seedText())}</code></p>` : ''}
    <div class="stats">
      <div><b>${fmt(used)}</b>사용 시간</div>
      <div><b>${fmt(S.remainingSec)}</b>남은 시간</div>
      <div><b>${S.hintsUsed}회</b>힌트 사용</div>
      <div><b>${S.wrong}회</b>오답</div>
      <div><b>${hiddenFoundArr().filter(Boolean).length} / 4</b>숨은 단서</div>
    </div>
    ${S.codes ? `<p class="dim">자물쇠 코드: ${S.codes.map(c => esc(c.lock) + ' ' + esc(c.code)).join(' · ')}</p>` : ''}
    ${best ? `<p class="dim">최고 기록: 남은 시간 ${fmt(best.left)} · 힌트 ${best.hints}회 (${best.date})</p>` : ''}
    <div class="diff">
      <button class="btn primary diff-btn" id="endCopyBtn" type="button">🔗 같은 판 링크 복사</button>
      <button class="btn diff-btn" id="endRetryBtn" type="button">같은 판 다시 시작</button>
      <button class="btn diff-btn" id="endNewBtn" type="button">새 판 (무작위)</button>
    </div>
    `;
  const endCopy = $('#endCopyBtn'); if (endCopy) endCopy.onclick = copyShareLink;
  const endRetry = $('#endRetryBtn');
  if (endRetry) endRetry.onclick = () => newGame(gameMinutes(), seedText(), S && S.team && S.team.id);
  const endNew = $('#endNewBtn');
  if (endNew) endNew.onclick = () => { location.href = location.pathname; };
  $('#ending').classList.remove('hidden');
  if (win) snd.ok(); else snd.alarm();
}

/* ---------- 기타 ---------- */
function toast(msg, kind, ms) {
  const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), ms || 3400);
}
$('#codeFab').onclick = () => $('#codeBtn').click();
let selectedMinutes = 20;
function selectDifficulty(minutes) {
  selectedMinutes = [15, 20, 25].includes(minutes) ? minutes : 20;
  document.querySelectorAll('.diff-btn[data-min]').forEach(b => {
    const on = +b.dataset.min === selectedMinutes;
    b.classList.toggle('primary', on);
    b.setAttribute('aria-pressed', String(on));
  });
}
document.querySelectorAll('.diff-btn[data-min]').forEach(b => b.onclick =
  () => selectDifficulty(+b.dataset.min));
$('#startBtn').onclick = () => newGame(selectedMinutes, '', selectedTeam);
$('#restartBtn').onclick = () => { location.href = location.pathname; };
$('#memoBtn').onclick = () => { if (!S) { toast('게임을 먼저 시작하세요.'); return; } openMemo(); };
$('#copySeedBtn').onclick = copyShareLink;
document.querySelectorAll('.tool-btn').forEach(b => b.onclick = () => {
  selectedTool = selectedTool === b.dataset.tool ? null : b.dataset.tool;
  snd.key();
  if (selectedTool) toast(`${TOOLS[selectedTool].icon} ${TOOLS[selectedTool].name} 선택 — 방 안 탐색 지점을 눌러보세요.`, '', 3000);
  renderAll();
});
$('#wideBtn').onclick = () => focusZone(-1);
$('#soundBtn').onclick = e => { soundOn = !soundOn; e.target.textContent = soundOn ? '🔊' : '🔇'; e.target.setAttribute('aria-pressed', soundOn); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncState(); });
try { const best = JSON.parse(localStorage.getItem('baseball-escape-best') || 'null');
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
renderTeamGrid(); renderAll(); tickClock();
/* 시드 공유 링크 (?seed=...&min=20) 로 열면 같은 판을 자동 시작한다 */
(function initFromUrl() {
  const params = new URLSearchParams(location.search);
  const seed = (params.get('seed') || '').trim();
  const minRaw = parseInt(params.get('min') || '', 10);
  const minutes = [15, 20, 25].includes(minRaw) ? minRaw : 20;
  const team = (params.get('team') || '').trim();
  if (TEAM_OPTIONS.some(t => t[0] === team)) { selectedTeam = team; renderTeamGrid(); }
  selectDifficulty(minutes);
  if (seed) newGame(minutes, seed, selectedTeam);
})();
