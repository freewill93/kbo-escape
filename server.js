'use strict';
/* KBO 방탈출 v2 — 서버 권위 구조.
   퍼즐 생성, 정답 코드 보관, 자물쇠 판정, 시도 제한, 오답/힌트 시간 페널티,
   힌트 단계 공개, 제한시간 만료 판정은 전부 이 서버가 한다.
   클라이언트에는 단서 본문(열린 구역만), 코드표(방 안 단서로 의도된 표시),
   진행 상태만 내려간다. 정답 코드는 게임 종료 후에만 공개된다.
   의존성 없음: node server.js 로 실행. 세션은 서버 메모리에만 있어
   서버를 재시작하면 진행 중인 게임은 초기화된다. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DIFFICULTIES = [25, 20, 15]; // 분
const WRONG_PENALTY_SEC = 30;
const HINT_PENALTY_SEC = 60;
const MAX_ATTEMPTS = 5;
const LOCKOUT_SEC = 30;
const CODE_ALIGN_PENALTY_SEC = 15; // 코드판 정렬 오답 페널티
const CODE_ALIGN_MAX_ATTEMPTS = 3; // 넘기면 코드판 30초 잠금 (무차별 회전 방지)
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 10000;

/* ---------- 퍼즐 생성 (서버 전용, 정답 포함) ---------- */
const rnd = n => crypto.randomInt(n);
const pick = a => a[rnd(a.length)];
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const WINS = [
  { y: 1982, opp: '삼성', mvp: '김유동' }, { y: 1995, opp: '롯데', mvp: null }, { y: 2001, opp: '삼성', mvp: null },
  { y: 2015, opp: '삼성', mvp: '정수빈' }, { y: 2016, opp: 'NC', mvp: null }, { y: 2019, opp: '키움', mvp: '오재일' }];
const MVPS = WINS.filter(w => w.mvp);
const INITIALS = { '박철순': 'ㅂㅊㅅ', '김영신': 'ㄱㅇㅅ', '김유동': 'ㄱㅇㄷ', '정수빈': 'ㅈㅅㅂ', '오재일': 'ㅇㅈㅇ', '김동주': 'ㄱㄷㅈ' };
const ENTRIES = ['박철순', '김영신', '김유동', '정수빈', '오재일', '김동주', '삼성', '롯데', 'NC', '키움'];

function genGameOnce() {
  const digits = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const codeTable = {}; ENTRIES.forEach((e, i) => codeTable[e] = digits[i]);
  const roster = shuffle(ENTRIES);
  const D = e => codeTable[e];
  const stages = [];

  /* 1단계 금고 */
  let s1a;
  for (let t = 0; t < 200 && !s1a; t++) {
    const target = pick(WINS);
    const cands = shuffle([target, ...shuffle(WINS.filter(w => w !== target)).slice(0, 3)]);
    const clues = [];
    clues.push(target.opp === '삼성' ? '우승 상대는 삼성이다.' : '우승 상대는 삼성이 아니다.');
    clues.push(target.y >= 2000 ? '우승 연도는 2000년 이후다.' : '우승 연도는 2000년 이전이다.');
    clues.push(target.y % 2 === 0 ? '우승 연도는 짝수 해다.' : '우승 연도는 홀수 해다.');
    const left = cands.filter(w =>
      (target.opp === '삼성' ? w.opp === '삼성' : w.opp !== '삼성') &&
      (target.y >= 2000 ? w.y >= 2000 : w.y < 2000) &&
      (w.y % 2 === target.y % 2));
    if (left.length === 1 && left[0] === target)
      s1a = { icon: '📰', title: '신문 스크랩 뭉치', type: '소거 추리',
        body: `우승 연도 후보가 네 장 붙어 있다.\n\n${cands.map(w => `· ${w.y}년`).join('\n')}\n\n메모: “${clues.join(' ')}”\n\n조건에 맞는 해는 하나뿐이다. 그 해의 우승 상대를 코드표에서 찾아라. 그 숫자가 금고 첫째 자리다.`,
        digit: D(target.opp) };
  }
  const formulas = [['박철순의 24승에서 22연승을 빼면', 2], ['우승 6회에서 24승과 22연승의 차이를 빼면', 4],
    ['22연승에서 우승 6회를 두 번 빼면', 10], ['영구결번 54에서 21을 빼고, 다시 22연승을 빼면', 11 - 1],
    ['24승에서 우승 6회를 빼고 22연승을 다시 빼면', -4]];
  const f = pick(formulas.filter(x => x[1] >= 1 && x[1] <= 10));
  const s1b = { icon: '🧾', title: '기록 계산 메모', type: '기록 셈',
    body: `“${f[0]} 몇이 되는가. 그 순서의 이름을 벽 명단에서 찾아라.”\n\n벽 명단:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}\n\n찾은 이름을 코드표에서 조회한 숫자가 금고 둘째 자리다.`,
    digit: D(roster[f[1] - 1]) };
  const iniName = pick(Object.keys(INITIALS));
  const s1c = { icon: '🪧', title: '초성 포스터', type: '초성 복원',
    body: `포스터에 초성만 적혀 있다.\n\n「 ${INITIALS[iniName]} 」\n\n벽 명단에서 이 초성의 이름을 찾아 코드표 숫자를 확인하라. 금고 셋째 자리다.\n\n벽 명단:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
    digit: D(iniName) };
  stages.push({ lock: '금고', zone: '구역 1 · 금고', props: [s1a, s1b, s1c],
    hints: ['세 단서는 각각 한 자리씩을 정한다. 신문은 소거, 메모는 계산, 포스터는 초성이다.',
            '숫자는 기록 자체가 아니라 코드표에서 나온다. 이름을 먼저 확정하고 표를 봐라.',
            '신문 조건으로 연도를 하나로 좁히고, 계산 결과 순서의 이름과 초성의 이름을 각각 코드표에서 조회하라.'] });

  /* 2단계 서랍 */
  const falseYear = pick(MVPS);
  const wrongName = pick(MVPS.filter(m => m !== falseYear)).mvp;
  const cards = shuffle(MVPS.map(m => ({ y: m.y, name: m === falseYear ? wrongName : m.mvp, lie: m === falseYear })));
  const s2a = { icon: '🎙️', title: '선수 증언 카드 3장', type: '거짓말쟁이 한 명',
    body: `한국시리즈 MVP 증언 카드 세 장 중 딱 한 장만 거짓말이다.\n\n${cards.map((c, i) => `카드 ${'ABC'[i]}: “${c.y}년 한국시리즈 MVP는 ${c.name}이다.”`).join('\n')}\n\n거짓 카드가 가리키는 해의 진짜 MVP를 코드표에서 조회하라. 서랍 첫째 자리다.\n(참고 명판: ${MVPS.map(m => `${m.y} ${m.mvp}`).join(' · ')})`,
    digit: D(falseYear.mvp) };
  const subset = shuffle(WINS).slice(0, 4).sort((a, b) => a.y - b.y);
  const nth = 1 + rnd(4);
  const s2b = { icon: '🏆', title: '트로피 선반 메모', type: '순서 논리',
    body: `트로피 네 개가 연도순이 아닌 순서로 놓여 있다: ${shuffle(subset).map(w => w.y + '년').join(', ')}.\n\n이 중 ${nth}번째로 이른 우승의 상대를 코드표에서 조회하라. 서랍 둘째 자리다.`,
    digit: D(subset[nth - 1].opp) };
  const rowYear = pick(MVPS);
  const s2c = { icon: '📊', title: '기록 좌표표', type: '좌표 읽기',
    body: `표에서 ${rowYear.y}년 행과 MVP 열이 만나는 칸의 이름을 코드표에서 조회하라. 서랍 셋째 자리다.\n\n연도 | 우승 상대 | MVP\n${MVPS.map(m => `${m.y} | ${m.opp} | ${m.mvp}`).join('\n')}`,
    digit: D(rowYear.mvp) };
  stages.push({ lock: '서랍', zone: '구역 2 · 서랍 책상', props: [s2a, s2b, s2c],
    hints: ['증언은 명판과 대조하면 거짓이 드러난다. 트로피는 연도순으로 다시 세워라.',
            '거짓 카드의 해를 먼저 찾고, 그 해의 진짜 MVP를 확인하라.',
            '표는 행과 열이 만나는 칸 하나만 읽으면 된다. 세 이름 모두 코드표로 바꿔라.'] });

  /* 3단계 캐비닛 */
  const contra = pick(WINS);
  const fakeOpp = pick(['삼성', '롯데', 'NC', '키움'].filter(o => o !== contra.opp));
  const s3a = { icon: '🗞️', title: '어긋나는 두 기록', type: '모순 찾기',
    body: `신문 스크랩: “${contra.y}년 한국시리즈 상대는 ${fakeOpp}이었다.”\n명판: “${contra.y}년 우승, 상대 ${contra.opp}.”\n\n벽에 붙은 규칙: “신문과 명판이 어긋나면 명판이 맞다.”\n맞는 상대를 코드표에서 조회하라. 캐비닛 첫째 자리다.`,
    digit: D(contra.opp) };
  const flagCount = 3 + rnd(7);
  const s3b = { icon: '🚩', title: '응원 깃발 줄', type: '세기',
    body: `캐비닛 유리 너머로 응원 깃발이 줄지어 있다. 직접 세어라.\n\n${'🚩'.repeat(flagCount)}\n\n깃발 개수와 같은 순서의 이름을 벽 명단에서 찾아 코드표 숫자를 확인하라. 캐비닛 둘째 자리다.\n\n벽 명단:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
    digit: D(roster[flagCount - 1]) };
  const icons = ['⚾', '🧤', '🏏'];
  const iconNames = shuffle(['박철순', '김영신', '김동주']);
  const seq = shuffle([0, 1, 2]);
  const s3c = { icon: '🔤', title: '아이콘 치환표', type: '치환 암호',
    body: `치환표:\n${icons.map((ic, i) => `${ic} = ${iconNames[i]}`).join('\n')}\n\n봉투에 적힌 순서: ${seq.map(i => icons[i]).join(' ')}\n\n가운데 아이콘이 가리키는 이름을 코드표에서 조회하라. 캐비닛 셋째 자리다.`,
    digit: D(iconNames[seq[1]]) };
  stages.push({ lock: '캐비닛', zone: '구역 3 · 진열 캐비닛', props: [s3a, s3b, s3c],
    hints: ['모순은 규칙 카드가 판정한다. 깃발은 눈으로 세는 게 전부다.',
            '명판이 맞는 기록이다. 치환표는 가운데 아이콘만 보면 된다.',
            '세 단서 모두 이름 하나로 좁혀지고, 숫자는 코드표에서 나온다.'] });

  /* 4단계 출구 — 앞 자물쇠와 연결 사슬 */
  const chain = pick(MVPS);
  const prevCodes = stages.map(s => s.props.map(p => p.digit).join(''));
  const exitDigits = [prevCodes[0][0], prevCodes[2][2], String(D(chain.opp)), prevCodes[1][1]];
  const s4a = { icon: '📜', title: '재배열 규칙 카드', type: '재배열 규칙',
    body: `“출구 도어락 네 자리는 새로 외울 게 아니다.\n첫째는 금고 코드의 첫째 자리,\n둘째는 캐비닛 코드의 셋째 자리,\n셋째는 방송 대본 사슬의 끝에서 코드표로 찾은 숫자,\n넷째는 서랍 코드의 둘째 자리다.”` };
  const s4b = { icon: '📻', title: '라디오 방송 대본', type: '연결 사슬',
    body: `“${chain.y}년 한국시리즈 MVP ${chain.mvp}의 그해 우승 상대는 누구였을까요?”\n\n사슬의 끝(우승 상대)을 코드표에서 조회한 숫자가 도어락 셋째 자리다.` };
  const s4c = { icon: '✉️', title: '마지막 봉투', type: '기록 확인',
    body: `봉투 안에 빈 기록지가 들어 있다.\n\n지금까지 연 자물쇠의 코드는 네가 직접 눌러 연 숫자 그대로다.\n규칙 카드 순서대로 네 자리를 조립하라.` };
  stages.push({ lock: '출구 도어락', zone: '구역 4 · 출구', props: [s4a, s4b, s4c], exitDigits,
    hints: ['새 숫자는 방송 사슬 하나뿐이다. 나머지는 이미 연 코드에서 가져온다.',
            '규칙 카드의 순서가 곧 조립 순서다. 네가 연 코드들을 옆에 둬라.',
            `${chain.y}년 MVP의 우승 상대를 코드표에서 찾고, 금고 첫째·캐비닛 셋째·그 숫자·서랍 둘째 순으로 눌러라.`] });

  stages.forEach(s => { s.code = s.exitDigits ? s.exitDigits.join('') : s.props.map(p => p.digit).join(''); });
  return { codeTable, roster, stages };
}

/* 단서 본문·힌트에 정답 코드 문자열이 우연히라도(연도 숫자 등) 들어가지 않게 재생성한다. */
function genGame() {
  for (let t = 0; t < 100; t++) {
    const g = genGameOnce();
    const texts = g.stages.flatMap(s => [...s.props.map(p => p.body), ...s.hints]);
    if (!g.stages.some(s => texts.some(text => text.includes(s.code)))) return g;
  }
  return genGameOnce();
}

/* ---------- 코드판 조작 장치 ----------
   코드표는 그냥 읽는 표가 아니다. 이름 행은 고정, 숫자 타일 열이 통째로
   어긋나(회전해) 붙어 있다. 플레이어는 관리인의 넌센스 메모(숫자 관계)를
   근거로 타일 열을 돌려 맞춘 뒤에야 진짜 매핑을 조회할 수 있다.
   정답 회전값과 진짜 매핑은 서버에만 있고, 판정은 서버가 한다.
   자물쇠가 열릴 때마다 충격으로 코드판이 다시 어긋난다. */
/* 넌센스 맛은 유지하되, 괄호 안에 숫자 관계를 그대로 풀어 쓴다.
   모든 문장은 "a의 숫자 = b의 숫자 + d (9 다음은 0)"라는 뜻이다. */
const hasBatchim = w => { const c = w.charCodeAt(w.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0; };
const eunNeun = w => w + (hasBatchim(w) ? '은' : '는');
const iGa = w => w + (hasBatchim(w) ? '이' : '가');
const CODE_MEMO_TEMPLATES = [
  (a, b, d) => `${eunNeun(a)} ${b}보다 ${d}만큼 더 으스댄다. (${a}의 숫자 = ${b}의 숫자 + ${d})`,
  (a, b, d) => `${iGa(b)} ${a}를 쫓아가려면 ${d}칸을 더 가야 한다. (${a}의 숫자 = ${b}의 숫자 + ${d})`,
  (a, b, d) => `응원석에서 보면 ${iGa(a)} ${b}보다 ${d}칸 앞에 서 있다. (${a}의 숫자 = ${b}의 숫자 + ${d})`,
  (a, b, d) => `${a}의 타일은 ${b}의 타일보다 ${d}만큼 무겁다. (${a}의 숫자 = ${b}의 숫자 + ${d})`,
];
function scrambleCodeBoard(game) {
  const shift = 1 + rnd(9); // 0이면 이미 맞은 상태라 제외
  const names = game.roster;
  const tiles = names.map((_, i) => game.codeTable[names[(i + shift) % names.length]]);
  // 메모 관계만으로 정답 회전이 하나로 정해질 때까지 관계를 모은다.
  const relations = [];
  const pairs = shuffle(ENTRIES.flatMap(a => ENTRIES.filter(b => b !== a).map(b => [a, b])));
  const solutions = rels => {
    let count = 0;
    for (let r = 0; r < 10; r++) {
      const cand = {};
      names.forEach((n, i) => { cand[n] = tiles[(i - r + 10) % 10]; });
      if (rels.every(([a, b, d]) => (cand[a] - cand[b] + 10) % 10 === d)) count++;
    }
    return count;
  };
  for (const [a, b] of pairs) {
    if (relations.length >= 2 && solutions(relations) === 1) break;
    const d = (game.codeTable[a] - game.codeTable[b] + 10) % 10;
    if (relations.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) continue;
    relations.push([a, b, d]);
    if (relations.length >= 3) break;
  }
  return {
    shift,
    tiles,
    /* a·b·d는 메모 문장에 이미 적힌 관계라 그대로 내려줘도 정답 회전값은
       드러나지 않는다. 클라이언트가 현재 정렬에서 조건 성립 개수를 보여주는 데 쓴다. */
    relations: relations.map(([a, b, d], i) => ({
      a, b, d, text: CODE_MEMO_TEMPLATES[i % CODE_MEMO_TEMPLATES.length](a, b, d),
    })),
  };
}

/* ---------- 세션 (서버 메모리) ---------- */
const sessions = new Map();

function createSession(minutes) {
  if (sessions.size >= MAX_SESSIONS) {
    const now = Date.now();
    for (const [id, s] of sessions) if (now - s.createdAt > SESSION_TTL_MS) sessions.delete(id);
    if (sessions.size >= MAX_SESSIONS) return null;
  }
  const id = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const session = {
    id,
    game: genGame(),
    stage: 0,
    totalSec: minutes * 60,
    endsAt: now + minutes * 60 * 1000,
    hintsUsed: 0,
    hintLevel: [0, 0, 0, 0],
    wrong: 0,
    attempts: [0, 0, 0, 0],
    lockoutUntil: 0,
    over: false,
    win: false,
    codeAligned: false,
    codeBoard: null,
    codeAttempts: 0,
    codeLockoutUntil: 0,
    createdAt: now,
  };
  session.codeBoard = scrambleCodeBoard(session.game);
  sessions.set(id, session);
  return session;
}

function remainingSec(s) {
  return Math.max(0, Math.ceil((s.endsAt - Date.now()) / 1000));
}

/* 제한시간 만료 판정은 서버가 한다. 모든 요청에서 먼저 확인한다. */
function checkExpiry(s) {
  if (!s.over && Date.now() >= s.endsAt) { s.over = true; s.win = false; }
  return s.over;
}

function penalize(s, sec) {
  s.endsAt -= sec * 1000;
  checkExpiry(s);
}

/* 클라이언트로 나가는 상태. 정답 코드는 게임이 끝난 뒤에만 포함된다. */
function publicState(s) {
  checkExpiry(s);
  const state = {
    stage: s.stage,
    totalSec: s.totalSec,
    remainingSec: remainingSec(s),
    hintsUsed: s.hintsUsed,
    hintLevel: [...s.hintLevel],
    wrong: s.wrong,
    attempts: [...s.attempts],
    maxAttempts: MAX_ATTEMPTS,
    lockoutSec: Math.max(0, Math.ceil((s.lockoutUntil - Date.now()) / 1000)),
    codeAligned: s.codeAligned,
    codeLockoutSec: Math.max(0, Math.ceil((s.codeLockoutUntil - Date.now()) / 1000)),
    over: s.over,
    win: s.win,
    stages: s.game.stages.map(st => ({
      lock: st.lock,
      zone: st.zone,
      codeLength: st.code.length,
      props: st.props.map(p => ({ icon: p.icon, title: p.title, type: p.type })),
    })),
  };
  if (s.over) state.codes = s.game.stages.map(st => ({ lock: st.lock, code: st.code }));
  return state;
}

/* ---------- HTTP ---------- */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 16384) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  if (req.method === 'POST' && url.pathname === '/api/session') {
    const body = await readJsonBody(req).catch(() => null);
    if (!body || !DIFFICULTIES.includes(body.minutes))
      return sendJson(res, 400, { error: 'minutes는 25, 20, 15 중 하나여야 합니다.' });
    const s = createSession(body.minutes);
    if (!s) return sendJson(res, 503, { error: '세션이 가득 찼습니다. 잠시 후 다시 시도하세요.' });
    return sendJson(res, 201, { sessionId: s.id, state: publicState(s) });
  }

  if (parts[1] === 'session' && parts[2]) {
    const s = sessions.get(parts[2]);
    if (!s) return sendJson(res, 404, { error: '세션을 찾을 수 없습니다. 서버가 재시작됐으면 새 판을 시작하세요.' });
    const action = parts[3];

    if (req.method === 'GET' && action === 'state') {
      return sendJson(res, 200, { state: publicState(s) });
    }

    /* 코드판: 정렬 전에는 어긋난 타일과 넌센스 메모만 내려간다.
       진짜 이름-숫자 매핑은 정렬에 성공한 뒤에만 조회할 수 있다. */
    if (req.method === 'GET' && action === 'codetable') {
      checkExpiry(s);
      if (s.codeAligned)
        return sendJson(res, 200, { aligned: true, codeTable: s.game.codeTable, roster: s.game.roster });
      return sendJson(res, 200, {
        aligned: false,
        names: s.game.roster,
        tiles: s.codeBoard.tiles,
        relations: s.codeBoard.relations,
        attempts: s.codeAttempts,
        maxAttempts: CODE_ALIGN_MAX_ATTEMPTS,
        lockoutSec: Math.max(0, Math.ceil((s.codeLockoutUntil - Date.now()) / 1000)),
      });
    }

    /* 코드판 정렬 판정: 플레이어가 돌린 회전값이 정답과 같은지 서버가 본다. */
    if (req.method === 'POST' && action === 'codealign') {
      const body = await readJsonBody(req).catch(() => null);
      checkExpiry(s);
      if (s.over) return sendJson(res, 409, { error: '이미 끝난 게임입니다.', state: publicState(s) });
      if (s.codeAligned) return sendJson(res, 200, { correct: true, state: publicState(s) });
      if (Date.now() < s.codeLockoutUntil)
        return sendJson(res, 429, { error: '코드판이 잠겼습니다. 잠시 뒤에 다시 돌리세요.', state: publicState(s) });
      const rotation = body && Number.isInteger(body.rotation) ? ((body.rotation % 10) + 10) % 10 : null;
      if (rotation === null)
        return sendJson(res, 400, { error: '회전값이 필요합니다.', state: publicState(s) });
      if (rotation === s.codeBoard.shift) {
        s.codeAligned = true;
        s.codeAttempts = 0;
        return sendJson(res, 200, { correct: true, state: publicState(s) });
      }
      s.codeAttempts++;
      let lockout = false;
      if (s.codeAttempts >= CODE_ALIGN_MAX_ATTEMPTS) {
        s.codeAttempts = 0;
        s.codeLockoutUntil = Date.now() + LOCKOUT_SEC * 1000;
        lockout = true;
      }
      penalize(s, CODE_ALIGN_PENALTY_SEC);
      return sendJson(res, 200, { correct: false, lockout, penaltySec: CODE_ALIGN_PENALTY_SEC, state: publicState(s) });
    }

    /* 단서 본문은 이미 열린 구역(현재 단계 이하)만 내려준다. */
    if (req.method === 'GET' && action === 'prop') {
      checkExpiry(s);
      const stage = Number(url.searchParams.get('stage'));
      const index = Number(url.searchParams.get('index'));
      if (!Number.isInteger(stage) || !Number.isInteger(index) ||
          stage < 0 || stage > 3 || index < 0 || index > 2)
        return sendJson(res, 400, { error: '잘못된 단서 위치입니다.' });
      if (stage > s.stage && !s.over)
        return sendJson(res, 403, { error: '아직 열리지 않은 구역의 단서입니다.' });
      const p = s.game.stages[stage].props[index];
      return sendJson(res, 200, { icon: p.icon, title: p.title, type: p.type, body: p.body });
    }

    if (req.method === 'POST' && action === 'attempt') {
      const body = await readJsonBody(req).catch(() => null);
      checkExpiry(s);
      if (s.over) return sendJson(res, 409, { error: '이미 끝난 게임입니다.', state: publicState(s) });
      if (Date.now() < s.lockoutUntil)
        return sendJson(res, 429, { error: '경보 작동 중입니다.', state: publicState(s) });
      const st = s.game.stages[s.stage];
      const code = body && typeof body.code === 'string' ? body.code : '';
      if (!/^\d+$/.test(code) || code.length !== st.code.length)
        return sendJson(res, 400, { error: `${st.code.length}자리 숫자를 입력하세요.`, state: publicState(s) });

      if (code === st.code) {
        s.stage++;
        if (s.stage >= 4) { s.over = true; s.win = true; }
        else { // 자물쇠가 열리는 충격으로 코드판이 다시 어긋난다
          s.codeAligned = false;
          s.codeBoard = scrambleCodeBoard(s.game);
          s.codeAttempts = 0;
          s.codeLockoutUntil = 0;
        }
        return sendJson(res, 200, { correct: true, state: publicState(s) });
      }
      s.wrong++;
      s.attempts[s.stage]++;
      let lockout = false;
      if (s.attempts[s.stage] >= MAX_ATTEMPTS) {
        s.attempts[s.stage] = 0;
        s.lockoutUntil = Date.now() + LOCKOUT_SEC * 1000;
        lockout = true;
      }
      penalize(s, WRONG_PENALTY_SEC);
      return sendJson(res, 200, { correct: false, lockout, penaltySec: WRONG_PENALTY_SEC, state: publicState(s) });
    }

    if (req.method === 'POST' && action === 'hint') {
      checkExpiry(s);
      if (s.over) return sendJson(res, 409, { error: '이미 끝난 게임입니다.', state: publicState(s) });
      const lv = s.hintLevel[s.stage];
      if (lv >= 3) return sendJson(res, 409, { error: '이 단계 힌트는 다 썼습니다.', state: publicState(s) });
      s.hintLevel[s.stage]++;
      s.hintsUsed++;
      const hint = s.game.stages[s.stage].hints[lv];
      penalize(s, HINT_PENALTY_SEC);
      return sendJson(res, 200, { hint, level: lv + 1, penaltySec: HINT_PENALTY_SEC, state: publicState(s) });
    }
  }

  return sendJson(res, 404, { error: '없는 API입니다.' });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2',
};
/* 서버 소스와 설정 파일은 정적 서빙에서 제외한다. */
const BLOCKED = new Set(['server.js', 'package.json', 'package-lock.json']);

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/v2.html';
  const filePath = path.normalize(path.join(ROOT, rel));
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT)
    return sendJson(res, 403, { error: '접근할 수 없습니다.' });
  const base = path.basename(filePath);
  if (BLOCKED.has(base) || base.startsWith('.'))
    return sendJson(res, 404, { error: '없는 파일입니다.' });
  const type = MIME[path.extname(filePath).toLowerCase()];
  if (!type) return sendJson(res, 404, { error: '없는 파일입니다.' });
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: '없는 파일입니다.' });
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return sendJson(res, 405, { error: '허용되지 않은 메서드입니다.' });
    return serveStatic(req, res, url);
  } catch (e) {
    return sendJson(res, 500, { error: '서버 오류가 발생했습니다.' });
  }
});

/* 만료된 세션 정리 */
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.createdAt > SESSION_TTL_MS) sessions.delete(id);
}, 10 * 60 * 1000).unref();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`KBO 방탈출 v2 서버 실행 중: http://localhost:${PORT}/v2.html`);
    console.log('세션은 서버 메모리에만 있습니다. 재시작하면 진행 중인 게임이 초기화됩니다.');
  });
}

module.exports = { server, sessions, genGame, createSession, publicState };
