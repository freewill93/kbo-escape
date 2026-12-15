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
const CODE_ALIGN_PENALTY_SEC = 15; // 코드판 배치 오답 페널티
const CODE_ALIGN_MAX_ATTEMPTS = 3; // 넘기면 코드판 30초 잠금 (무차별 제출 방지)
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 10000;

/* ---------- 퍼즐 생성 (서버 전용, 정답 포함) ----------
   난수는 시드로 재현 가능하다. 같은 시드 = 같은 판(코드표·퍼즐·숨은 단서 순서까지).
   세션마다 자기 난수기를 들고 있어, 여러 판이 동시에 돌아도 결과가 섞이지 않는다. */
let RNG = n => crypto.randomInt(n);
const rnd = n => RNG(n);
const SEED_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O/1/I 제외
function normalizeSeed(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length < 3 || s.length > 16) return null;
  return s;
}
function randomSeed() {
  let s = '';
  for (let i = 0; i < 6; i++) s += SEED_ALPHABET[crypto.randomInt(SEED_ALPHABET.length)];
  return s;
}
function seedToInt(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
/* mulberry32 — 시드 하나로 재현되는 난수기 */
function makeRng(seed) {
  let a = seedToInt(String(seed));
  return n => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const f = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return n > 0 ? Math.floor(f * n) : 0;
  };
}
function withRng(rngFn, fn) {
  const prev = RNG; RNG = rngFn;
  try { return fn(); } finally { RNG = prev; }
}
const pick = a => a[rnd(a.length)];
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const WINS = [
  { y: 1982, opp: '삼성', mvp: '김유동' }, { y: 1995, opp: '롯데', mvp: null }, { y: 2001, opp: '삼성', mvp: null },
  { y: 2015, opp: '삼성', mvp: '정수빈' }, { y: 2016, opp: 'NC', mvp: null }, { y: 2019, opp: '키움', mvp: '오재일' }];
const MVPS = WINS.filter(w => w.mvp);
const INITIALS = { '박철순': 'ㅂㅊㅅ', '김영신': 'ㄱㅇㅅ', '김유동': 'ㄱㅇㄷ', '정수빈': 'ㅈㅅㅂ', '오재일': 'ㅇㅈㅇ', '김동주': 'ㄱㄷㅈ' };
const ENTRIES = ['박철순', '김영신', '김유동', '정수빈', '오재일', '김동주', '삼성', '롯데', 'NC', '키움'];

/* ---------- 도구 아이템 & 숨은 상호작용 ----------
   소품을 처음 열면 도구를 얻는다. 도구를 장착하고 다른 소품이나 구역 벽에 쓰면
   숨은 글씨·메모가 드러나고, 그 자리의 코드 숫자 하나가 확인된다.
   획득·장착·사용 이력은 전부 서버 상태에 남아 클라이언트가 조작할 수 없다. */
const ITEMS = {
  magnifier: { icon: '🔍', name: '확대경', desc: '작은 글씨와 눌린 자국을 읽는다.' },
  uv: { icon: '🔦', name: 'UV 손전등', desc: '형광 잉크로 쓴 글씨를 드러낸다.' },
  driver: { icon: '🪛', name: '일자 드라이버', desc: '나사를 풀어 판을 열 수 있다.' },
};
/* prop key -> 그 소품을 처음 열 때 얻는 도구 */
const ITEM_SOURCES = { '0-0': 'magnifier', '1-2': 'uv', '2-1': 'driver' };
const USE_NOTHING = {
  magnifier: ['확대경을 대 봤지만 손자국과 흠집만 보인다.', '작은 글씨는 이곳에 없다. 렌즈에 먼지만 앉는다.'],
  uv: ['형광 글씨는 없다. 먼지 입자만 푸르스름하게 빛난다.', 'UV 빛 아래 아무것도 떠오르지 않는다.'],
  driver: ['나사 하나 없다. 드라이버가 헛돈다.', '판이 붙어 있어 틈이 없다.'],
};
/* 도구로 확인되는 자리의 서사. 정답 숫자는 게임이 만든 코드에서 가져온다. */
function buildHidden(game) {
  const d = (stage, slot) => game.stages[stage].code[slot];
  const lock = i => game.stages[i].lock;
  const nth = i => `${i + 1}번째 자리`;
  return {
    '0-2': { item: 'magnifier', title: '포스터 귀퉁이 잔글씨', style: 'poster', slot: 2,
      text: `확대경을 포스터 아래쪽에 댄다.\n인쇄된 굵은 글씨 밑에 연필로 눌러 쓴 흔적이 남아 있다.\n\n「 ${lock(0)} ${nth(2)} = ${d(0, 2)} — 확인함 」\n\n누가 풀다 만 흔적이다. 이 한 자리는 고민할 필요가 없다.` },
    'zone-1': { item: 'uv', title: '서랍 책상 벽면 형광 글씨', style: 'uv', slot: 1,
      text: `UV 빛을 벽에 훑자 푸른 글씨가 떠오른다.\n\n「 ${lock(1)} ${nth(1)} → ${d(1, 1)} 」\n\n형광 펜으로 급히 적은 듯 획이 삐뚤다. ${lock(1)} 한 자리가 확정됐다.` },
    'zone-2': { item: 'driver', title: '캐비닛 뒤 배전판 메모', style: 'note', slot: 2,
      text: `캐비닛을 조금 밀고 뒤판 나사 네 개를 푼다.\n배전판에 테이프로 붙은 메모 한 장.\n\n「 ${lock(2)} ${nth(2)}은 ${d(2, 2)}. 이번엔 안 틀린다. 」\n\n지난 판에 틀린 사람의 메모다. ${lock(2)} 한 자리가 확정됐다.` },
    'zone-3': { item: 'driver', title: '문틀 나사 밑 접힌 쪽지', style: 'envelope', slot: 3,
      text: `문틀 하단 나사를 풀자 접힌 쪽지가 떨어진다.\n\n「 도어락 ${nth(3)} = ${d(3, 3)}. 나머지는 네가 연 코드에서 가져와라. 」\n\n출구 네 자리 중 하나가 확정됐다.` },
  };
}
/* target 문자열 해석: '구역-소품' 또는 'zone-구역' */
function targetZone(target) {
  if (/^zone-[0-3]$/.test(target)) return Number(target.slice(5));
  if (/^[0-3]-[0-2]$/.test(target)) return Number(target[0]);
  return -1;
}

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
      s1a = { icon: '📰', title: '신문 스크랩 뭉치', type: '소거 추리', style: 'newspaper',
        body: `우승 연도 후보가 네 장 붙어 있다.\n\n${cands.map(w => `· ${w.y}년`).join('\n')}\n\n메모: “${clues.join(' ')}”\n\n조건에 맞는 해는 하나뿐이다. 그 해의 우승 상대를 코드표에서 찾아라. 그 숫자가 금고 첫째 자리다.`,
        digit: D(target.opp) };
  }
  const formulas = [['박철순의 24승에서 22연승을 빼면', 2], ['우승 6회에서 24승과 22연승의 차이를 빼면', 4],
    ['22연승에서 우승 6회를 두 번 빼면', 10], ['영구결번 54에서 22연승과 24승을 빼면', 8],
    ['24승에서 우승 6회를 빼고 22연승을 다시 빼면', -4]];
  const f = pick(formulas.filter(x => x[1] >= 1 && x[1] <= 10));
  const s1b = { icon: '🧾', title: '기록 계산 메모', type: '기록 셈', style: 'note',
    body: `“${f[0]} 몇이 되는가. 그 순서의 이름을 벽 명단에서 찾아라.”\n\n벽 명단:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}\n\n찾은 이름을 코드표에서 조회한 숫자가 금고 둘째 자리다.`,
    digit: D(roster[f[1] - 1]) };
  const iniName = pick(Object.keys(INITIALS));
  const s1c = { icon: '🪧', title: '초성 포스터', type: '초성 복원', style: 'poster',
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
  const s2a = { icon: '🎙️', title: '선수 증언 카드 3장', type: '거짓말쟁이 한 명', style: 'card',
    body: `한국시리즈 MVP 증언 카드 세 장 중 딱 한 장만 거짓말이다.\n\n${cards.map((c, i) => `카드 ${'ABC'[i]}: “${c.y}년 한국시리즈 MVP는 ${c.name}이다.”`).join('\n')}\n\n거짓 카드가 가리키는 해의 진짜 MVP를 코드표에서 조회하라. 서랍 첫째 자리다.\n(참고 명판: ${MVPS.map(m => `${m.y} ${m.mvp}`).join(' · ')})`,
    digit: D(falseYear.mvp) };
  const subset = shuffle(WINS).slice(0, 4).sort((a, b) => a.y - b.y);
  const nth = 1 + rnd(4);
  const s2b = { icon: '🏆', title: '트로피 선반 메모', type: '순서 논리', style: 'note',
    body: `트로피 네 개가 연도순이 아닌 순서로 놓여 있다: ${shuffle(subset).map(w => w.y + '년').join(', ')}.\n\n이 중 ${nth}번째로 이른 우승의 상대를 코드표에서 조회하라. 서랍 둘째 자리다.`,
    digit: D(subset[nth - 1].opp) };
  const rowYear = pick(MVPS);
  const s2c = { icon: '📊', title: '기록 좌표표', type: '좌표 읽기', style: 'table',
    body: `표에서 ${rowYear.y}년 행과 MVP 열이 만나는 칸의 이름을 코드표에서 조회하라. 서랍 셋째 자리다.\n\n연도 | 우승 상대 | MVP\n${MVPS.map(m => `${m.y} | ${m.opp} | ${m.mvp}`).join('\n')}`,
    digit: D(rowYear.mvp) };
  stages.push({ lock: '서랍', zone: '구역 2 · 서랍 책상', props: [s2a, s2b, s2c],
    hints: ['증언은 명판과 대조하면 거짓이 드러난다. 트로피는 연도순으로 다시 세워라.',
            '거짓 카드의 해를 먼저 찾고, 그 해의 진짜 MVP를 확인하라.',
            '표는 행과 열이 만나는 칸 하나만 읽으면 된다. 세 이름 모두 코드표로 바꿔라.'] });

  /* 3단계 캐비닛 */
  const contra = pick(WINS);
  const fakeOpp = pick(['삼성', '롯데', 'NC', '키움'].filter(o => o !== contra.opp));
  const s3a = { icon: '🗞️', title: '어긋나는 두 기록', type: '모순 찾기', style: 'newspaper',
    body: `신문 스크랩: “${contra.y}년 한국시리즈 상대는 ${fakeOpp}이었다.”\n명판: “${contra.y}년 우승, 상대 ${contra.opp}.”\n\n벽에 붙은 규칙: “신문과 명판이 어긋나면 명판이 맞다.”\n맞는 상대를 코드표에서 조회하라. 캐비닛 첫째 자리다.`,
    digit: D(contra.opp) };
  const flagCount = 3 + rnd(7);
  const s3b = { icon: '🚩', title: '응원 깃발 줄', type: '세기', style: 'board',
    body: `캐비닛 유리 너머로 응원 깃발이 줄지어 있다. 직접 세어라.\n\n${'🚩'.repeat(flagCount)}\n\n깃발 개수와 같은 순서의 이름을 벽 명단에서 찾아 코드표 숫자를 확인하라. 캐비닛 둘째 자리다.\n\n벽 명단:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
    digit: D(roster[flagCount - 1]) };
  const icons = ['⚾', '🧤', '🏏'];
  const iconNames = shuffle(['박철순', '김영신', '김동주']);
  const seq = shuffle([0, 1, 2]);
  const s3c = { icon: '🔤', title: '아이콘 치환표', type: '치환 암호', style: 'table',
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
  const s4a = { icon: '📜', title: '재배열 규칙 카드', type: '재배열 규칙', style: 'card',
    body: `“출구 도어락 네 자리는 새로 외울 게 아니다.\n첫째는 금고 코드의 첫째 자리,\n둘째는 캐비닛 코드의 셋째 자리,\n셋째는 방송 대본 사슬의 끝에서 코드표로 찾은 숫자,\n넷째는 서랍 코드의 둘째 자리다.”` };
  const s4b = { icon: '📻', title: '라디오 방송 대본', type: '연결 사슬', style: 'script',
    body: `“${chain.y}년 한국시리즈 MVP ${chain.mvp}의 그해 우승 상대는 누구였을까요?”\n\n사슬의 끝(우승 상대)을 코드표에서 조회한 숫자가 도어락 셋째 자리다.` };
  const s4c = { icon: '✉️', title: '마지막 봉투', type: '기록 확인', style: 'envelope',
    body: `봉투 안에 빈 기록지가 들어 있다.\n\n지금까지 연 자물쇠의 코드는 네가 직접 눌러 연 숫자 그대로다.\n규칙 카드 순서대로 네 자리를 조립하라.` };
  stages.push({ lock: '출구 도어락', zone: '구역 4 · 출구', props: [s4a, s4b, s4c], exitDigits,
    hints: ['새 숫자는 방송 사슬 하나뿐이다. 나머지는 이미 연 코드에서 가져온다.',
            '규칙 카드의 순서가 곧 조립 순서다. 네가 연 코드들을 옆에 둬라.',
            `${chain.y}년 MVP의 우승 상대를 코드표에서 찾고, 금고 첫째·캐비닛 셋째·그 숫자·서랍 둘째 순으로 눌러라.`] });

  stages.forEach(s => { s.code = s.exitDigits ? s.exitDigits.join('') : s.props.map(p => p.digit).join(''); });
  const game = { codeTable, roster, stages };
  game.hidden = buildHidden(game); // 시드가 같으면 숨은 단서의 숫자도 같다
  return game;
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

/* ---------- 코드판 드래그 배치 논리 퍼즐 ----------
   코드표는 그냥 읽는 표가 아니다. 이름 10개 옆 빈 칸에 숫자 타일 0~9를
   드래그해 배치하는 논리 퍼즐이며, 클루 카드 6~8장을 전부 조합하면
   배치가 정확히 하나로 정해진다(생성 시 해를 세어 유일할 때만 채택).
   진짜 이름-숫자 매핑은 서버에만 있고, 제출 판정은 서버가 한다.
   자물쇠가 열릴 때마다 타일이 다시 흩어지고 새 클루로 다시 맞춰야 한다. */
const hasBatchim = w => {
  if (w === 'NC') return false; // '엔씨'로 읽는다
  const c = w.charCodeAt(w.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
};
const eunNeun = w => w + (hasBatchim(w) ? '은' : '는');
const iGa = w => w + (hasBatchim(w) ? '이' : '가');
const waGwa = w => w + (hasBatchim(w) ? '과' : '와');
const TEAM_SET = new Set(['삼성', '롯데', 'NC', '키움']);
const ENTRY_INDEX = {}; ENTRIES.forEach((e, i) => ENTRY_INDEX[e] = i);

/* 클루 내부 표현(숫자 배열): [종류, ...인자]
   0 홀짝(a,v) · 1 범위(a,lo,hi) · 2 대소(a>b) · 3 이웃(|a-b|=1)
   4 차이(a-b=v) · 5 합(a+b=v) · 6 순서(a<b<c) · 7 세 합(a+b+c=v)
   8 숫자 주인 분류(숫자 v는 팀/선수) · 9 홀짝 같음(a,b,v) · 10 3의 배수(a,v)
   11 셋 중 최대(a) · 12 셋 중 최소(a) */
function clueVars(c) {
  if (c[0] === 0 || c[0] === 1 || c[0] === 10) return [c[1]];
  if (c[0] === 8) return [];
  if (c[0] === 6 || c[0] === 7 || c[0] === 11 || c[0] === 12) return [c[1], c[2], c[3]];
  return [c[1], c[2]];
}
/* 클루 집합의 해(0~9 순열 배치) 개수를 cap까지 센다. 유일해 검증용. */
function countClueSolutions(clues, cap) {
  const val = new Int8Array(10).fill(-1);
  const owner = new Int8Array(10).fill(-1);
  let usedMask = 0, count = 0;
  const domains = new Array(10).fill(0x3ff);
  for (const c of clues) {
    if (c[0] === 0) { let m = 0; for (let d = 0; d < 10; d++) if (d % 2 === c[2]) m |= 1 << d; domains[c[1]] &= m; }
    if (c[0] === 1) { let m = 0; for (let d = c[2]; d <= c[3]; d++) m |= 1 << d; domains[c[1]] &= m; }
    if (c[0] === 10) { let m = 0; for (let d = 0; d < 10; d++) if ((d % 3 === 0) === !!c[2]) m |= 1 << d; domains[c[1]] &= m; }
    if (c[0] === 8) for (let i = 0; i < 10; i++)
      if (TEAM_SET.has(ENTRIES[i]) !== !!c[2]) domains[i] &= ~(1 << c[1]);
  }
  const byVar = Array.from({ length: 10 }, () => []);
  const catClues = [];
  for (const c of clues) {
    if (c[0] === 8) { catClues.push(c); continue; }
    for (const v of new Set(clueVars(c))) byVar[v].push(c);
  }
  function ok(c) {
    const A = val[c[1]], B = val[c[2]], C = val[c[3]];
    switch (c[0]) {
      case 0: case 1: case 10: return true; // 도메인으로 강제됨
      case 2: return A < 0 || B < 0 || A > B;
      case 3: return A < 0 || B < 0 || Math.abs(A - B) === 1;
      case 4: return A < 0 || B < 0 || A - B === c[3];
      case 5: return A < 0 || B < 0 || A + B === c[3];
      case 6: return A < 0 || B < 0 || C < 0 || (A < B && B < C);
      case 7: return A < 0 || B < 0 || C < 0 || A + B + C === c[4];
      case 9: return A < 0 || B < 0 || (A % 2 === B % 2) === !!c[3];
      case 11: return A < 0 || B < 0 || C < 0 || (A > B && A > C);
      case 12: return A < 0 || B < 0 || C < 0 || (A < B && A < C);
    }
    return true;
  }
  const order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].sort((x, y) => byVar[y].length - byVar[x].length);
  function bt(pos) {
    if (count >= cap) return;
    if (pos === 10) { count++; return; }
    const i = order[pos];
    let avail = domains[i] & ~usedMask;
    while (avail) {
      const bit = avail & -avail; avail ^= bit;
      const d = 31 - Math.clz32(bit);
      val[i] = d; owner[d] = i; usedMask |= bit;
      let good = true;
      for (const c of byVar[i]) if (!ok(c)) { good = false; break; }
      if (good) for (const c of catClues) {
        const o = owner[c[1]];
        if (o >= 0 && TEAM_SET.has(ENTRIES[o]) !== !!c[2]) { good = false; break; }
      }
      if (good) bt(pos + 1);
      val[i] = -1; owner[d] = -1; usedMask ^= bit;
      if (count >= cap) return;
    }
  }
  bt(0);
  return count;
}
/* 정답 배치(sol: 이름 인덱스 -> 숫자)에 대해 참인 클루 후보 풀을 만든다.
   어느 클루도 이름 하나의 숫자를 직접 말하지 않는다. */
function genCluePool(sol) {
  const pool = [];
  for (let i = 0; i < 10; i++) {
    pool.push([0, i, sol[i] % 2]);
    const d = sol[i];
    pool.push([1, i, d <= 2 ? 0 : d >= 7 ? 7 : 3, d <= 2 ? 2 : d >= 7 ? 9 : 6]);
    pool.push([10, i, sol[i] % 3 === 0 ? 1 : 0]);
  }
  const pairs = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    .flatMap(a => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(b => b !== a).map(b => [a, b])));
  const seen = {};
  const add = (key, clue, limit) => { seen[key] = (seen[key] || 0) + 1; if (seen[key] <= limit) pool.push(clue); };
  for (const [a, b] of pairs) {
    const d = sol[a] - sol[b];
    if (d > 0) add('cmp', [2, a, b], 30);
    if (Math.abs(d) === 1) add('adj', [3, a, b], 18);
    if (d >= 2 && d <= 6) add('diff', [4, a, b, d], 30);
    add('sum', [5, a, b, sol[a] + sol[b]], 30);
    add('sp', [9, a, b, sol[a] % 2 === sol[b] % 2 ? 1 : 0], 16);
  }
  for (let t = 0; t < 60; t++) {
    const [a, b, c] = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).slice(0, 3).sort((x, y) => sol[x] - sol[y]);
    pool.push([6, a, b, c]);
    pool.push([7, a, b, c, sol[a] + sol[b] + sol[c]]);
    pool.push([11, c, a, b]);
    pool.push([12, a, b, c]);
  }
  for (let d = 0; d < 10; d++) pool.push([8, d, TEAM_SET.has(ENTRIES[sol.indexOf(d)]) ? 1 : 0]);
  return pool;
}
const CLUE_KIND_CAP = { 0: 2, 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 1, 8: 2, 9: 1, 10: 1, 11: 1, 12: 1 };
/* 해를 가장 많이 줄이는 클루를 종류 균형을 지키며 탐욕 선택한다. */
function pickCluesGreedy(pool) {
  const chosen = [], kindCount = {};
  let cur = 3628800;
  while (chosen.length < 8) {
    const byKind = {};
    for (const c of pool) {
      if (chosen.includes(c) || (kindCount[c[0]] || 0) >= CLUE_KIND_CAP[c[0]]) continue;
      (byKind[c[0]] = byKind[c[0]] || []);
      if (byKind[c[0]].length < 6) byKind[c[0]].push(c);
    }
    let best = null, bestScore = Infinity, bestCnt = Infinity;
    for (const c of Object.values(byKind).flat()) {
      const cnt = countClueSolutions([...chosen, c], Math.min(cur, 30000));
      const score = Math.log2(cnt + 1) + (kindCount[c[0]] || 0) * 1.2;
      if (score < bestScore) { bestScore = score; best = c; bestCnt = cnt; }
    }
    if (!best) break;
    chosen.push(best);
    kindCount[best[0]] = (kindCount[best[0]] || 0) + 1;
    cur = bestCnt;
    if (cur === 1 && chosen.length >= 6) break;
  }
  return chosen;
}
/* 종류 상한을 풀고 강한 클루 위주로 무작위 조합해 유일해를 찾는 예비 경로. */
function pickCluesRandom(pool) {
  const weight = { 0: 2, 1: 2, 2: 3, 3: 4, 4: 6, 5: 6, 6: 5, 7: 6, 8: 3, 9: 2, 10: 1, 11: 3, 12: 3 };
  const bag = [];
  pool.forEach(c => { for (let i = 0; i < weight[c[0]]; i++) bag.push(c); });
  for (let t = 0; t < 3000; t++) {
    const k = 7 + (t % 2);
    const chosen = [], seenKeys = new Set();
    while (chosen.length < k) {
      const c = bag[rnd(bag.length)], key = c.join(',');
      if (seenKeys.has(key)) continue;
      seenKeys.add(key); chosen.push(c);
    }
    if (countClueSolutions(chosen, 2) === 1) return chosen;
  }
  return null;
}
const CLUE_KIND_NAME = ['parity', 'range', 'compare', 'adjacent', 'diff', 'sum', 'order3', 'sum3',
  'catDigit', 'sameParity', 'mult3', 'maxOf3', 'minOf3'];
/* 클루 문장. 한두 장은 넌센스 포장을 씌우되 숫자 관계는 분명하게 적는다. */
function clueText(c, nonsense) {
  const N = i => ENTRIES[i];
  const a = N(c[1]), b = N(c[2]), d = N(c[3]);
  switch (c[0]) {
    case 0: return nonsense
      ? `관리인이 속삭인다. ${a}의 타일은 ${c[2] ? '홀수' : '짝수'} 자리에서만 반짝인다.`
      : `${a}의 숫자는 ${c[2] ? '홀수' : '짝수'}다.`;
    case 1: return `${a}의 숫자는 ${c[2]}~${c[3]} 사이다.`;
    case 2: return nonsense
      ? `응원석에서 보면 ${iGa(a)} ${b}보다 한 칸이라도 앞에 서 있다. (${a}의 숫자 > ${b}의 숫자)`
      : `${a}의 숫자는 ${b}의 숫자보다 크다.`;
    case 3: return `${waGwa(a)} ${b}의 숫자는 이웃해 있다. (차이가 1)`;
    case 4: return nonsense
      ? `${eunNeun(a)} ${b}보다 ${c[3]}만큼 더 으스댄다. (${a}의 숫자 = ${b}의 숫자 + ${c[3]})`
      : `${a}의 숫자는 ${b}의 숫자보다 ${c[3]} 크다.`;
    case 5: return `${waGwa(a)} ${b}의 숫자를 더하면 ${c[3]}이다.`;
    case 6: return `작은 숫자부터 ${a}, ${b}, ${d} 순서다.`;
    case 7: return `${a}, ${b}, ${d} 세 숫자의 합은 ${c[4]}이다.`;
    case 8: return `숫자 ${c[1]} 타일은 ${c[2] ? '팀 이름' : '선수 이름'} 옆에 있다.`;
    case 9: return `${waGwa(a)} ${b}의 숫자는 ${c[3] ? '둘 다 홀수이거나 둘 다 짝수다' : '하나는 홀수, 하나는 짝수다'}.`;
    case 10: return `${a}의 숫자는 3의 배수${c[2] ? '다' : '가 아니다'}.`;
    case 11: return `${a}, ${b}, ${d} 중 가장 큰 숫자는 ${a}의 것이다.`;
    case 12: return `${a}, ${b}, ${d} 중 가장 작은 숫자는 ${a}의 것이다.`;
  }
  return '';
}
/* 클라이언트용 클루 객체. 이름과 관계만 담고 정답 배치는 담지 않는다. */
function publicClue(c, nonsense) {
  const clue = { kind: CLUE_KIND_NAME[c[0]], text: clueText(c, nonsense) };
  if (c[0] === 8) { clue.digit = c[1]; clue.cat = c[2] ? 'team' : 'player'; return clue; }
  clue.a = ENTRIES[c[1]];
  if ([2, 3, 4, 5, 9].includes(c[0])) clue.b = ENTRIES[c[2]];
  if ([6, 7, 11, 12].includes(c[0])) { clue.b = ENTRIES[c[2]]; clue.c = ENTRIES[c[3]]; }
  if (c[0] === 0 || c[0] === 10) clue.v = c[2];
  if (c[0] === 1) { clue.lo = c[2]; clue.hi = c[3]; }
  if (c[0] === 4 || c[0] === 5 || c[0] === 9) clue.v = c[3];
  if (c[0] === 7) clue.v = c[4];
  return clue;
}
function genCodeBoard(game) {
  const sol = ENTRIES.map(e => game.codeTable[e]);
  for (let attempt = 0; attempt < 16; attempt++) {
    const pool = shuffle(genCluePool(sol));
    const clues = attempt < 12 ? pickCluesGreedy(pool) : pickCluesRandom(pool);
    if (!clues || clues.length < 6 || clues.length > 8) continue;
    if (countClueSolutions(clues, 2) !== 1) continue; // 유일해일 때만 채택
    const nonsenseIdx = new Set(shuffle(clues.map((_, i) => i)).slice(0, 2));
    return { clues: clues.map((c, i) => publicClue(c, nonsenseIdx.has(i))) };
  }
  /* 여기까지 오면 생성 실패다. 유일해가 보장되지 않은 판을 내보내지 않는다. */
  throw new Error('코드판 클루 생성 실패');
}

/* ---------- 세션 (서버 메모리) ---------- */
const sessions = new Map();

function createSession(minutes, seedRaw) {
  if (sessions.size >= MAX_SESSIONS) {
    const now = Date.now();
    for (const [id, s] of sessions) if (now - s.createdAt > SESSION_TTL_MS) sessions.delete(id);
    if (sessions.size >= MAX_SESSIONS) return null;
  }
  const id = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  /* 시드: 넘어온 값이 정상이면 그대로, 아니면 새로 만든다. 같은 시드 = 같은 판. */
  const seed = normalizeSeed(seedRaw) || randomSeed();
  const rng = makeRng(seed);
  const session = {
    id,
    seed,
    rng,
    game: null,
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
    items: [],
    equipped: null,
    takenSources: new Set(),
    revealed: new Set(),
    createdAt: now,
  };
  withRng(rng, () => {
    session.game = genGame();
    session.codeBoard = genCodeBoard(session.game);
  });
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
  const reveals = [...s.revealed].map(target => {
    const h = s.game.hidden[target];
    const stage = targetZone(target);
    return { target, title: h.title, style: h.style, item: h.item, text: h.text,
      stage, slot: h.slot, digit: s.game.stages[stage].code[h.slot] };
  });
  const state = {
    seed: s.seed,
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
    inventory: s.items.map(code => ({ code, ...ITEMS[code] })),
    equipped: s.equipped,
    reveals,
    confirmed: reveals.map(r => ({ stage: r.stage, slot: r.slot, digit: r.digit })),
    stages: s.game.stages.map(st => ({
      lock: st.lock,
      zone: st.zone,
      codeLength: st.code.length,
      props: st.props.map(p => ({ icon: p.icon, title: p.title, type: p.type, style: p.style || 'paper' })),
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
    if (body.seed !== undefined && body.seed !== null && typeof body.seed !== 'string')
      return sendJson(res, 400, { error: '시드는 문자열이어야 합니다.' });
    const askedSeed = normalizeSeed(body.seed);
    if (body.seed && !askedSeed)
      return sendJson(res, 400, { error: '시드는 영문·숫자 3~16자로 입력하세요.' });
    const s = createSession(body.minutes, askedSeed);
    if (!s) return sendJson(res, 503, { error: '세션이 가득 찼습니다. 잠시 후 다시 시도하세요.' });
    return sendJson(res, 201, { sessionId: s.id, seed: s.seed, state: publicState(s) });
  }

  if (parts[1] === 'session' && parts[2]) {
    const s = sessions.get(parts[2]);
    if (!s) return sendJson(res, 404, { error: '세션을 찾을 수 없습니다. 서버가 재시작됐으면 새 판을 시작하세요.' });
    const action = parts[3];

    if (req.method === 'GET' && action === 'state') {
      return sendJson(res, 200, { state: publicState(s) });
    }

    /* 코드판: 배치 전에는 이름 목록과 클루 카드만 내려간다.
       진짜 이름-숫자 매핑은 배치에 성공한 뒤에만 조회할 수 있다. */
    if (req.method === 'GET' && action === 'codetable') {
      checkExpiry(s);
      if (s.codeAligned)
        return sendJson(res, 200, { aligned: true, codeTable: s.game.codeTable, roster: s.game.roster });
      return sendJson(res, 200, {
        aligned: false,
        names: s.game.roster,
        clues: s.codeBoard.clues,
        attempts: s.codeAttempts,
        maxAttempts: CODE_ALIGN_MAX_ATTEMPTS,
        lockoutSec: Math.max(0, Math.ceil((s.codeLockoutUntil - Date.now()) / 1000)),
      });
    }

    /* 코드판 배치 판정: 제출한 이름-숫자 배치가 정답과 같은지 서버가 본다.
       부분 정답 개수는 알려주지 않는다. */
    if (req.method === 'POST' && action === 'codeboard') {
      const body = await readJsonBody(req).catch(() => null);
      checkExpiry(s);
      if (s.over) return sendJson(res, 409, { error: '이미 끝난 게임입니다.', state: publicState(s) });
      if (s.codeAligned) return sendJson(res, 200, { correct: true, state: publicState(s) });
      if (Date.now() < s.codeLockoutUntil)
        return sendJson(res, 429, { error: '코드판이 잠겼습니다. 잠시 뒤에 다시 배치하세요.', state: publicState(s) });
      const placement = body && body.placement && typeof body.placement === 'object' ? body.placement : null;
      const digits = placement ? ENTRIES.map(e => placement[e]) : [];
      const isPermutation = digits.length === 10 &&
        digits.every(d => Number.isInteger(d) && d >= 0 && d <= 9) &&
        new Set(digits).size === 10;
      if (!isPermutation)
        return sendJson(res, 400, { error: '숫자 타일 0~9를 이름마다 하나씩 배치하세요.', state: publicState(s) });
      if (ENTRIES.every(e => placement[e] === s.game.codeTable[e])) {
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

    /* 단서 본문은 이미 열린 구역(현재 단계 이하)만 내려준다.
       소품을 처음 열면 그 안에 들어 있던 도구가 인벤토리에 들어온다. */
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
      const key = `${stage}-${index}`;
      let foundItem = null;
      const src = ITEM_SOURCES[key];
      if (src && !s.takenSources.has(key)) {
        s.takenSources.add(key);
        if (!s.items.includes(src)) s.items.push(src);
        foundItem = { code: src, ...ITEMS[src] };
      }
      return sendJson(res, 200, { icon: p.icon, title: p.title, type: p.type, style: p.style || 'paper',
        body: p.body, foundItem, state: publicState(s) });
    }

    /* 도구 장착. 장착한 도구가 있어야 소품·구역 벽에 쓸 수 있다. */
    if (req.method === 'POST' && action === 'equip') {
      const body = await readJsonBody(req).catch(() => null);
      checkExpiry(s);
      if (s.over) return sendJson(res, 409, { error: '이미 끝난 게임입니다.', state: publicState(s) });
      if (!body || !('item' in body)) return sendJson(res, 400, { error: '장착할 도구를 지정하세요.' });
      const item = body.item;
      if (item !== null && (typeof item !== 'string' || !ITEMS[item]))
        return sendJson(res, 400, { error: '없는 도구입니다.' });
      if (item !== null && !s.items.includes(item))
        return sendJson(res, 403, { error: '아직 얻지 못한 도구입니다.', state: publicState(s) });
      s.equipped = item;
      return sendJson(res, 200, { equipped: item, state: publicState(s) });
    }

    /* 도구 사용: target은 '구역-소품'(예: 1-2) 또는 'zone-2'(구역 벽).
       숨은 내용물이 있고 장착한 도구가 맞을 때만 드러난다. 판정은 서버가 한다. */
    if (req.method === 'POST' && action === 'use') {
      const body = await readJsonBody(req).catch(() => null);
      checkExpiry(s);
      if (s.over) return sendJson(res, 409, { error: '이미 끝난 게임입니다.', state: publicState(s) });
      const target = body && typeof body.target === 'string' ? body.target : '';
      const zone = targetZone(target);
      if (zone < 0) return sendJson(res, 400, { error: '잘못된 사용 위치입니다.' });
      if (zone > s.stage) return sendJson(res, 403, { error: '아직 열리지 않은 구역입니다.', state: publicState(s) });
      if (!s.equipped) return sendJson(res, 409, { error: '사용할 도구를 먼저 고르세요.', state: publicState(s) });
      const hidden = s.game.hidden[target];
      if (!hidden || hidden.item !== s.equipped) {
        const lines = USE_NOTHING[s.equipped] || ['아무 일도 일어나지 않는다.'];
        return sendJson(res, 200, { result: 'nothing', line: pick(lines), item: s.equipped, state: publicState(s) });
      }
      if (s.revealed.has(target)) {
        return sendJson(res, 200, { result: 'already', item: s.equipped,
          reveal: { target, title: hidden.title, style: hidden.style, text: hidden.text,
            stage: zone, slot: hidden.slot, digit: s.game.stages[zone].code[hidden.slot] },
          state: publicState(s) });
      }
      s.revealed.add(target);
      return sendJson(res, 200, { result: 'reveal', item: s.equipped,
        reveal: { target, title: hidden.title, style: hidden.style, text: hidden.text,
          stage: zone, slot: hidden.slot, digit: s.game.stages[zone].code[hidden.slot] },
        state: publicState(s) });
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
        else { // 자물쇠가 열리는 충격으로 타일이 다시 흩어진다
          s.codeAligned = false;
          withRng(s.rng, () => { s.codeBoard = genCodeBoard(s.game); }); // 같은 시드면 같은 순서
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
    /* 호스팅(Render) 헬스체크: 상태 확인용으로 가장 가벼운 응답만 돌려준다. */
    if (url.pathname === '/healthz') {
      if (req.method !== 'GET' && req.method !== 'HEAD')
        return sendJson(res, 405, { error: '허용되지 않은 메서드입니다.' });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true }));
    }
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

module.exports = { server, sessions, genGame, genCodeBoard, countClueSolutions, createSession, publicState,
  ENTRIES, ITEMS, ITEM_SOURCES, normalizeSeed, makeRng, randomSeed, seedToInt, targetZone };
