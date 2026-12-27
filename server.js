'use strict';
/* KBO 방탈출 v2 — 두산 베어스 편, 서버 권위 구조.
   퍼즐 생성, 정답 코드 보관, 자물쇠 판정, 시도 제한, 오답/힌트 시간 페널티,
   힌트 단계 공개, 제한시간 만료 판정은 전부 이 서버가 한다.
   실제 선수·구단 이름과 두산 우승/MVP 기록을 쓰는 팬 메이드 게임이다.
   로고·유니폼·선수 얼굴 이미지는 쓰지 않는다.
   시드(seed)를 공유하면 같은 코드표·퍼즐·코드판 클루·숨은 단서·보상이 재현된다.
   코드표는 게임당 한 번만 조합하면 확정되어 이후 단계에서는 조회만 한다.
   각 자물쇠를 열면 안에서 다음 단계에 쓸 아이템·클루(보상)가 나온다.
   클라이언트에는 단서 본문(열린 구역만), 코드표(방 안 단서로 의도된 표시),
   진행 상태만 내려간다. 정답 코드는 게임 종료 후에만 공개된다.
   npm start로 실행. Atlas 모드에서는 게임 진행도 데이터베이스에 남는다. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const CodeBoard = require('./js/codeboard-core.js');
const { createGoogleLogin } = require('./server/google-login.cjs');
const { openRoomStore } = require('./server/room-store.cjs');
const { createMemoryRuntime } = require('./server/runtime-store.cjs');
const { createAuth } = require('./server/auth.cjs');
const { createRooms } = require('./server/rooms.cjs');
const { createRosters } = require('./server/rosters.cjs');
const RosterCore = require('./js/roster-core.js');
const ROSTER_SEED = RosterCore.validate(require('./assets/data/kbo-rosters.json'));
const { TEAM_STORIES, historyEntries } = require('./server/team-stories.cjs');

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

/* ---------- 퍼즐 생성 (서버 전용, 정답 포함) ---------- */
/* 시드: 영숫자·하이픈·밑줄 4~24자. 같은 시드는 같은 판을 재현한다. */
const SEED_RE = /^[A-Za-z0-9_-]{4,24}$/;
const isValidSeed = seed => typeof seed === 'string' && SEED_RE.test(seed);
function generateSeed() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let seed = '';
  for (let i = 0; i < 10; i++) seed += alphabet[crypto.randomInt(alphabet.length)];
  return seed;
}
/* 문자열 시드 -> 결정적 난수 생성기. 반환 함수는 0 이상 n 미만 정수를 준다. */
function createSeededRng(seed) {
  let h = (1779033703 ^ seed.length) | 0;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h | 0;
  return n => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
/* 생성 구간 동안만 결정적 RNG를 켠다. 생성은 전부 동기라 경합이 없다.
   인자가 함수면 그 RNG를, 유효한 시드 문자열이면 그 시드의 RNG를 쓰고,
   없으면 암호학적 난수(crypto)로 떨어진다. */
let activeRng = null;
const rnd = n => (activeRng ? activeRng(n) : crypto.randomInt(n));
const pick = a => a[rnd(a.length)];
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function withRng(seedOrRng, fn) {
  const rng = typeof seedOrRng === 'function' ? seedOrRng
    : typeof seedOrRng === 'string' && seedOrRng ? createSeededRng(seedOrRng) : null;
  const prev = activeRng;
  activeRng = rng;
  try { return fn(); } finally { activeRng = prev; }
}

/* 두산 베어스 한국시리즈 우승 기록과 코드판 이름 10개. */
const TEAMS = ['삼성', '롯데', 'NC', '키움'];
const PLAYERS = ['박철순', '김영신', '김유동', '정수빈', '오재일', '김동주'];
const WINS = [
  { y: 1982, opp: '삼성', mvp: '김유동' }, { y: 1995, opp: '롯데', mvp: null }, { y: 2001, opp: '삼성', mvp: null },
  { y: 2015, opp: '삼성', mvp: '정수빈' }, { y: 2016, opp: 'NC', mvp: null }, { y: 2019, opp: '키움', mvp: '오재일' }];
const MVPS = WINS.filter(w => w.mvp);
const INITIALS = { '박철순': 'ㅂㅊㅅ', '김영신': 'ㄱㅇㅅ', '김유동': 'ㄱㅇㄷ', '정수빈': 'ㅈㅅㅂ', '오재일': 'ㅇㅈㅇ', '김동주': 'ㄱㄷㅈ' };
const ENTRIES = [...PLAYERS, ...TEAMS];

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
        body: `두산 우승 연도 후보가 네 장 붙어 있다.\n\n${cands.map(w => `· ${w.y}년`).join('\n')}\n\n메모: “${clues.join(' ')}”\n\n조건에 맞는 해는 하나뿐이다. 그 해의 우승 상대를 코드표에서 찾아라. 그 숫자가 금고 첫째 자리다.`,
        digit: D(target.opp), name: target.opp };
  }
  const formulas = [['박철순의 24승에서 22연승을 빼면', 2], ['우승 6회에서 24승과 22연승의 차이를 빼면', 4],
    ['22연승에서 우승 6회를 두 번 빼면', 10], ['영구결번 54에서 22연승과 24승을 빼면', 8],
    ['24승에서 우승 6회를 빼고 22연승을 다시 빼면', -4]];
  const f = pick(formulas.filter(x => x[1] >= 1 && x[1] <= 10));
  const s1b = { icon: '🧾', title: '기록 계산 메모', type: '기록 셈',
    body: `“${f[0]} 몇이 되는가. 그 순서의 항목을 벽 기록판에서 찾아라.”\n\n벽 기록판:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}\n\n찾은 항목을 코드표에서 조회한 숫자가 금고 둘째 자리다.`,
    digit: D(roster[f[1] - 1]), name: roster[f[1] - 1] };
  const iniName = pick(Object.keys(INITIALS));
  const s1c = { icon: '🪧', title: '초성 포스터', type: '초성 복원',
    body: `포스터에 초성만 적혀 있다.\n\n「 ${INITIALS[iniName]} 」\n\n벽 기록판에서 이 초성의 이름을 찾아 코드표 숫자를 확인하라. 금고 셋째 자리다.\n\n벽 기록판:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
    digit: D(iniName), name: iniName };
  stages.push({ lock: '금고', zone: '구역 1 · 원년 우승의 금고', props: [s1a, s1b, s1c],
    hints: ['세 단서는 각각 한 자리씩을 정한다. 신문은 소거, 메모는 계산, 포스터는 초성이다.',
            '숫자는 기록 자체가 아니라 코드표에서 나온다. 이름을 먼저 확정하고 표를 봐라.',
            '신문 조건으로 연도를 하나로 좁히고, 계산 결과 순서의 이름과 초성의 이름을 각각 코드표에서 조회하라.'] });

  /* 2단계 서랍 */
  const falseYear = pick(MVPS);
  const wrongName = pick(MVPS.filter(m => m !== falseYear)).mvp;
  const cards = shuffle(MVPS.map(m => ({ y: m.y, name: m === falseYear ? wrongName : m.mvp, lie: m === falseYear })));
  const s2a = { icon: '🎙️', title: '선수 증언 카드 3장', type: '거짓말쟁이 한 명',
    body: `한국시리즈 MVP 증언 카드 세 장 중 딱 한 장만 거짓말이다.\n\n${cards.map((c, i) => `카드 ${'ABC'[i]}: “${c.y}년 한국시리즈 MVP는 ${c.name}이다.”`).join('\n')}\n\n거짓 카드가 가리키는 해의 진짜 MVP를 코드표에서 조회하라. 서랍 첫째 자리다.\n(참고 명판: ${MVPS.map(m => `${m.y} ${m.mvp}`).join(' · ')})`,
    digit: D(falseYear.mvp), name: falseYear.mvp };
  const subset = shuffle(WINS).slice(0, 4).sort((a, b) => a.y - b.y);
  const nth = 1 + rnd(4);
  const s2b = { icon: '🏆', title: '트로피 선반 메모', type: '순서 논리',
    body: `트로피 네 개가 연도순이 아닌 순서로 놓여 있다: ${shuffle(subset).map(w => w.y + '년').join(', ')}.\n\n이 중 ${nth}번째로 이른 우승의 상대를 코드표에서 조회하라. 서랍 둘째 자리다.`,
    digit: D(subset[nth - 1].opp), name: subset[nth - 1].opp };
  const rowYear = pick(MVPS);
  const s2c = { icon: '📊', title: '기록 좌표표', type: '좌표 읽기',
    body: `표에서 ${rowYear.y}년 행과 MVP 열이 만나는 칸의 이름을 코드표에서 조회하라. 서랍 셋째 자리다.\n\n연도 | 우승 상대 | MVP\n${MVPS.map(m => `${m.y} | ${m.opp} | ${m.mvp}`).join('\n')}`,
    digit: D(rowYear.mvp), name: rowYear.mvp };
  stages.push({ lock: '서랍', zone: '구역 2 · 잠실야구장 서랍', props: [s2a, s2b, s2c],
    hints: ['증언은 명판과 대조하면 거짓이 드러난다. 트로피는 연도순으로 다시 세워라.',
            '거짓 카드의 해를 먼저 찾고, 그 해의 진짜 MVP를 확인하라.',
            '표는 행과 열이 만나는 칸 하나만 읽으면 된다. 세 이름 모두 코드표로 바꿔라.'] });

  /* 3단계 캐비닛 */
  const contra = pick(WINS);
  const fakeOpp = pick(TEAMS.filter(o => o !== contra.opp));
  const s3a = { icon: '🗞️', title: '어긋나는 두 기록', type: '모순 찾기',
    body: `신문 스크랩: “${contra.y}년 한국시리즈 상대는 ${fakeOpp}이었다.”\n명판: “${contra.y}년 우승, 상대 ${contra.opp}.”\n\n벽에 붙은 규칙: “신문과 명판이 어긋나면 명판이 맞다.”\n맞는 상대를 코드표에서 조회하라. 캐비닛 첫째 자리다.`,
    digit: D(contra.opp), name: contra.opp };
  const flagCount = 3 + rnd(7);
  const s3b = { icon: '🚩', title: '응원 깃발 줄', type: '세기',
    body: `캐비닛 유리 너머로 응원 깃발이 줄지어 있다. 직접 세어라.\n\n${'🚩'.repeat(flagCount)}\n\n깃발 개수와 같은 순서의 항목을 벽 기록판에서 찾아 코드표 숫자를 확인하라. 캐비닛 둘째 자리다.\n\n벽 기록판:\n${roster.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
    digit: D(roster[flagCount - 1]), name: roster[flagCount - 1] };
  const icons = ['⚾', '🧤', '🏏'];
  const iconNames = shuffle(['박철순', '김영신', '김동주']);
  const seq = shuffle([0, 1, 2]);
  const s3c = { icon: '🔤', title: '아이콘 치환표', type: '치환 암호',
    body: `치환표:\n${icons.map((ic, i) => `${ic} = ${iconNames[i]}`).join('\n')}\n\n봉투에 적힌 순서: ${seq.map(i => icons[i]).join(' ')}\n\n가운데 아이콘이 가리키는 이름을 코드표에서 조회하라. 캐비닛 셋째 자리다.`,
    digit: D(iconNames[seq[1]]), name: iconNames[seq[1]] };
  stages.push({ lock: '캐비닛', zone: '구역 3 · 곰 깃발 캐비닛', props: [s3a, s3b, s3c],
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
  stages.push({ lock: '출구 도어락', zone: '구역 4 · 화수분 야구 출구', props: [s4a, s4b, s4c], exitDigits, chainOpp: chain.opp,
    hints: ['새 숫자는 방송 사슬 하나뿐이다. 나머지는 이미 연 코드에서 가져온다.',
            '규칙 카드의 순서가 곧 조립 순서다. 네가 연 코드들을 옆에 둬라.',
            `${chain.y}년 MVP의 우승 상대를 코드표에서 찾고, 금고 첫째·캐비닛 셋째·그 숫자·서랍 둘째 순으로 눌러라.`] });

  stages.forEach(s => { s.code = s.exitDigits ? s.exitDigits.join('') : s.props.map(p => p.digit).join(''); });
  return { codeTable, roster, stages, hidden: genHidden(stages), rewards: genRewards(stages) };
}

/* 두산 외 구단: 실제 명단 선수 6명과 구단 역사 항목 4개(창단·홈구장·상징·최근 우승)를
   섞은 코드표로 같은 구조의 퍼즐을 만든다. 구단 기록을 지어내지 않고,
   벽 기록판 순서·초성·가나다순처럼 방 안에서 확인 가능한 정보만 단서로 쓴다. */
const TEAM_OPTIONS = Object.entries(RosterCore.TEAMS).map(([id, name]) => ({ id, name }));
const TEAM_IDS = new Set(TEAM_OPTIONS.map(t => t.id));
const CHOSEONG = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const initialsOf = name => [...name].map(ch => {
  const c = ch.charCodeAt(0);
  return c >= 0xac00 && c <= 0xd7a3 ? CHOSEONG[Math.floor((c - 0xac00) / 588)] : ch;
}).join('');
function genTeamGameOnce(teamId) {
  const label = RosterCore.TEAMS[teamId];
  const story = TEAM_STORIES[teamId];
  const pool = ROSTER_SEED.teams.find(t => t.id === teamId).names;
  const players = shuffle(pool).slice(0, 6);
  const history = historyEntries(story);
  const entries = shuffle([...players, ...history]);
  const categories = entries.map(e => history.includes(e) ? 'history' : 'player');
  const digits = shuffle([0,1,2,3,4,5,6,7,8,9]);
  const codeTable = {}; entries.forEach((e,i)=>codeTable[e]=digits[i]);
  const roster = shuffle(entries);
  const D = e => codeTable[e];
  const wall = roster.map((n,i)=>`${i+1}. ${n}`).join('\n');
  const byPos = pos => roster[((pos - 1) % 10 + 10) % 10];
  const stages = [];
  /* 우승(키움은 준우승) 연표에서 연도 하나를 소거로 확정하고,
     그 연도의 끝자리+1 순서의 벽 기록판 이름이 금고 첫째 자리가 된다. */
  const recordYears = story.titleYears.length ? story.titleYears : story.runnerUpYears;
  const recordWord = story.titleYears.length ? '우승' : '준우승';
  let yearProp = null;
  for (let t = 0; t < 200 && !yearProp; t++) {
    const target = pick(recordYears);
    const others = shuffle([1982, 1984, 1986, 1990, 1992, 1994, 1995, 1999, 2001, 2002, 2005, 2007, 2009, 2010, 2011, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]
      .filter(y => y !== target)).slice(0, 3);
    const cands = shuffle([target, ...others]);
    const clues = [
      target >= 2000 ? '기록 연도는 2000년 이후다.' : '기록 연도는 2000년 이전이다.',
      target % 2 === 0 ? '기록 연도는 짝수 해다.' : '기록 연도는 홀수 해다.',
      recordYears.includes(target) ? `그 해는 ${label}의 ${recordWord} 연도다.` : '',
    ];
    const left = cands.filter(y =>
      (target >= 2000 ? y >= 2000 : y < 2000) && y % 2 === target % 2 && recordYears.includes(y));
    if (left.length === 1 && left[0] === target) {
      const pos = target % 10 + 1;
      yearProp = { icon:'📰', title:`${recordWord} 연표 스크랩`, type:'역사 소거 추리', digit:D(byPos(pos)), name:byPos(pos),
        body:`${story.chapters[0].body}\n\n${label} ${recordWord} 연도 후보가 네 장 붙어 있다.\n\n${cands.map(y => `· ${y}년`).join('\n')}\n\n메모: “${clues.join(' ')}”\n\n조건에 맞는 해는 하나뿐이다. 그 연도의 끝자리에 1을 더한 순서의 항목을 벽 기록판에서 찾아 코드표 숫자를 확인하라. 금고 첫째 자리다.\n\n벽 기록판:\n${wall}` };
    }
  }
  const foundedSum = String(story.founded).split('').reduce((a, c) => a + Number(c), 0);
  const foundedPos = foundedSum % 10 + 1;
  const iniCands = players.filter(n => players.filter(m => initialsOf(m) === initialsOf(n)).length === 1);
  const iniName = iniCands.length ? pick(iniCands) : players[0];
  stages.push({ lock:'금고', zone:`구역 1 · ${story.chapters[0].title}`, props:[
    yearProp,
    { icon:'🧾', title:'창단 기록 메모', type:'역사 기록 셈', digit:D(byPos(foundedPos)), name:byPos(foundedPos),
      body:`${label}은 ${story.origin}.\n\n“창단 연도 ${story.founded}의 네 자리 숫자를 모두 더하고, 그 합의 끝자리에 1을 더한 순서의 항목을 벽 기록판에서 찾아라.”\n\n찾은 항목을 코드표에서 조회한 숫자가 금고 둘째 자리다.\n\n벽 기록판:\n${wall}` },
    { icon:'🪧', title:`${story.symbol} 초성 포스터`, type:'초성 복원', digit:D(iniName), name:iniName,
      body:`${story.symbol} 그림 아래 초성만 적혀 있다.\n\n「 ${initialsOf(iniName)} 」\n\n벽 기록판에서 이 초성의 이름을 찾아 코드표 숫자를 확인하라. 금고 셋째 자리다.\n\n벽 기록판:\n${wall}` },
  ], hints:[`${story.chapters[0].title} — 연표 소거, 창단 연도 셈, 초성 복원이 각각 한 자리씩을 정한다.`,
    '연도는 기록 연도 목록과 대조하고, 창단 연도는 자리수 합을 구하라.',
    '이름을 먼저 확정하고 코드표 숫자를 조회하라.'] });
  const sorted = [...entries].sort((a,b)=>a.localeCompare(b,'ko'));
  const sortPos = 2 + rnd(8);
  const titleCount = story.titles || story.runnerUpYears.length;
  const stadiumPos = (titleCount + story.stadiumYear % 10) % 10 + 1;
  const midCands = players.filter(n => n.length >= 2 && players.filter(m => m[1] === n[1]).length === 1);
  const midName = midCands.length ? pick(midCands) : players[1];
  stages.push({ lock:'서랍', zone:`구역 2 · ${story.chapters[1].title}`, props:[
    { icon:'🏟️', title:'홈구장 명판 계산', type:'구장 기록 셈', digit:D(byPos(stadiumPos)), name:byPos(stadiumPos),
      body:`${story.chapters[1].body}\n\n명판: “${story.stadium} · ${story.stadiumYear}년”\n기록: “${label} ${recordWord} ${titleCount}회”\n\n${recordWord} 횟수와 홈구장 연도의 끝자리를 더하고, 그 합의 끝자리에 1을 더한 순서의 항목을 벽 기록판에서 찾아 코드표 숫자를 확인하라. 서랍 첫째 자리다.\n\n벽 기록판:\n${wall}` },
    { icon:'🔤', title:'가나다순 명단 카드', type:'정렬 논리', digit:D(sorted[sortPos-1]), name:sorted[sortPos-1],
      body:`${story.stadium} 전광판에 항목이 가나다순으로 뜬다.\n\n벽 기록판 항목 10개를 가나다순으로 세웠을 때 ${sortPos}번째 항목을 찾아 코드표 숫자를 확인하라. 서랍 둘째 자리다.\n\n벽 기록판:\n${wall}` },
    { icon:'🎙️', title:'가운데 글자 메모', type:'글자 찾기', digit:D(midName), name:midName,
      body:`메모: “가운데 글자가 ‘${midName[1]}’인 이름은 벽 기록판에 하나뿐이다.”\n\n그 이름을 찾아 코드표 숫자를 확인하라. 서랍 셋째 자리다.\n\n벽 기록판:\n${wall}` },
  ], hints:[`${story.chapters[1].title} — 홈구장 명판 셈, 가나다순 정렬, 가운데 글자가 단서다.`,
    '우승(준우승) 횟수와 구장 연도 끝자리를 더하라.',
    '이름을 확정하고 코드표 숫자를 조회하라.'] });
  const fakeYear = pick([1982, 1990, 1999, 2007, 2014, 2019, 2021, 2024].filter(y => y !== story.founded));
  const contraPos = story.founded % 10 + 1;
  const flagCount = 3 + rnd(7);
  const icons = ['⚾','🧤','🏏'];
  const iconNames = shuffle(entries).slice(0,3);
  const seq = shuffle([0,1,2]);
  stages.push({ lock:'캐비닛', zone:`구역 3 · ${story.chapters[2].title}`, props:[
    { icon:'🗞️', title:'어긋나는 두 기록', type:'역사 모순 찾기', digit:D(byPos(contraPos)), name:byPos(contraPos),
      body:`신문 스크랩: “${label}의 창단은 ${fakeYear}년이다.”\n명판: “${label}은 ${story.origin}.”\n\n벽에 붙은 규칙: “신문과 명판이 어긋나면 명판이 맞다.”\n맞는 창단 연도의 끝자리에 1을 더한 순서의 항목을 벽 기록판에서 찾아 코드표 숫자를 확인하라. 캐비닛 첫째 자리다.\n\n벽 기록판:\n${wall}` },
    { icon:'🚩', title:`${story.symbol} 응원 깃발 줄`, type:'세기', digit:D(byPos(flagCount)), name:byPos(flagCount),
      body:`${story.chapters[2].body}\n\n캐비닛 유리 너머로 응원 깃발이 줄지어 있다. 직접 세어라.\n\n${'🚩'.repeat(flagCount)}\n\n깃발 개수와 같은 순서의 항목을 벽 기록판에서 찾아 코드표 숫자를 확인하라. 캐비닛 둘째 자리다.\n\n벽 기록판:\n${wall}` },
    { icon:'🔤', title:'아이콘 치환표', type:'치환 암호', digit:D(iconNames[seq[1]]), name:iconNames[seq[1]],
      body:`치환표:\n${icons.map((ic,i)=>`${ic} = ${iconNames[i]}`).join('\n')}\n\n봉투에 적힌 순서: ${seq.map(i=>icons[i]).join(' ')}\n\n가운데 아이콘이 가리키는 이름을 코드표에서 조회하라. 캐비닛 셋째 자리다.` },
  ], hints:[`${story.chapters[2].title} — 모순은 명판이 판정하고, 깃발은 눈으로 세라.`,
    '창단 연도는 명판 기록이 맞다. 치환표는 가운데 아이콘만 보면 된다.',
    '세 이름 모두 코드표 숫자로 바꿔라.'] });
  const lastYear = recordYears[recordYears.length - 1];
  const chainPos = lastYear % 10 + 1;
  const chainName = byPos(chainPos);
  const prevCodes = stages.map(st => st.props.map(pr=>pr.digit).join(''));
  const exitDigits = [prevCodes[0][0], prevCodes[2][2], String(D(chainName)), prevCodes[1][1]];
  stages.push({ lock:'출구 도어락', zone:`구역 4 · ${story.chapters[3].title}`, exitDigits, chainOpp: chainName, props:[
    { icon:'📜', title:'재배열 규칙 카드', type:'재배열 규칙',
      body:`“출구 도어락 네 자리는 새로 외울 게 아니다.\n첫째는 금고 코드의 첫째 자리,\n둘째는 캐비닛 코드의 셋째 자리,\n셋째는 방송 대본 사슬의 끝에서 코드표로 찾은 숫자,\n넷째는 서랍 코드의 둘째 자리다.”` },
    { icon:'📻', title:'라디오 방송 대본', type:'역사 연결 사슬',
      body:`${story.chapters[3].body}\n\n“${label}의 가장 최근 ${recordWord} 연도(${lastYear}년) 끝자리에 1을 더한 순서, 벽 기록판 ${chainPos}번째 항목의 코드표 숫자는 무엇일까요?”\n\n사슬의 끝 항목을 코드표에서 조회한 숫자가 도어락 셋째 자리다.\n\n벽 기록판:\n${wall}` },
    { icon:'✉️', title:'마지막 봉투', type:'기록 확인',
      body:`봉투 안에 ${story.stamps[3]}가 들어 있다.\n\n지금까지 연 자물쇠의 코드는 네가 직접 눌러 연 숫자 그대로다.\n규칙 카드 순서대로 네 자리를 조립하라.` },
  ], hints:['새 숫자는 방송 사슬 하나뿐이다.','규칙 카드 순서가 곧 조립 순서다.',
    `가장 최근 ${recordWord} 연도의 끝자리로 벽 기록판 순서를 찾고, 금고 첫째·캐비닛 셋째·사슬 숫자·서랍 둘째 순으로 눌러라.`] });
  stages.forEach(st => { st.code = st.exitDigits ? st.exitDigits.join('') : st.props.map(pr=>pr.digit).join(''); });
  return { teamId, teamName: label, story, entries, categories, codeTable, roster, stages,
    hidden: genHidden(stages), rewards: genRewards(stages) };
}

/* ---------- 도구와 숨은 단서 ----------
   단계마다 숨은 단서 1개, 맞는 도구는 magnifier/uv/driver 중 하나다.
   배치는 시드 기반이며 네 단계에 세 도구가 모두 등장한다(하나만 두 번).
   본문은 한 자리가 어느 이름의 숫자인지 알려 추리를 돕지만,
   정답 코드 자체는 담지 않는다(genGame 재생성 검사가 함께 본다). */
const TOOLS = ['magnifier', 'uv', 'driver'];
const TOOL_TITLES = { magnifier: '확대해 본 각인', uv: '자외선으로 드러난 메모', driver: '패널 뒤의 메모' };
const TOOL_MISS = {
  magnifier: '돋보기로 훑어봐도 드러나는 게 없다. 다른 도구를 써 보라.',
  uv: '자외선을 비춰도 반응하는 자국이 없다. 다른 도구를 써 보라.',
  driver: '열어 볼 만한 패널이 보이지 않는다. 다른 도구를 써 보라.',
};
function genHidden(stages) {
  const tools = shuffle([...TOOLS, pick(TOOLS)]);
  return stages.map((st, i) => {
    const tool = tools[i];
    let body;
    if (i < 3) {
      const pos = rnd(3);
      body = `숨은 메모: ${st.lock} 코드의 ${['첫째', '둘째', '셋째'][pos]} 자리는 코드표에서 ‘${st.props[pos].name}’의 숫자다. ` +
        '이름이 확정됐으니, 코드판에서 그 이름의 타일만 확인하면 된다.';
    } else {
      body = `숨은 메모: 도어락 셋째 자리는 코드표에서 ‘${st.chainOpp}’의 숫자다. ` +
        '나머지 세 자리는 이미 연 자물쇠 코드에서 규칙 카드 순서대로 가져온다.';
    }
    return { tool, title: TOOL_TITLES[tool], body };
  });
}

/* ---------- 단계 보상 연쇄 ----------
   자물쇠를 열면 안에서 다음 단계에 실제로 쓸 아이템·클루가 나온다.
   보상은 다음 단계 한 자리가 어느 이름의 숫자인지 알려주므로,
   앞 단계를 연 것이 다음 단계 추리를 직접 줄여준다. 정답 코드 자체는 담지 않는다. */
function genRewards(stages) {
  const posWord = ['첫째', '둘째', '셋째'];
  return [
    { icon: '🗝️', title: '황동 열쇠와 접힌 메모',
      body: `금고 안쪽에 작은 황동 열쇠와 접힌 메모가 들어 있다. 열쇠는 서랍 책상 자물쇠에 맞는다.\n\n메모: “서랍 코드의 첫째 자리는 코드표에서 ‘${stages[1].props[0].name}’의 숫자다. 증언 카드에서 그 이름을 먼저 확인하라.”`,
      helps: '서랍 단계 — 황동 열쇠로 서랍을 열고, 메모로 첫째 자리 이름을 확정할 수 있다.' },
    { icon: '🔦', title: 'UV 잉크 펜과 캐비닛 메모',
      body: `서랍 바닥에 UV 잉크 펜과 메모가 붙어 있다. 펜으로 캐비닛 유리를 비추면 글씨가 드러난다.\n\n메모: “캐비닛 코드의 둘째 자리는 코드표에서 ‘${stages[2].props[1].name}’의 숫자다. 깃발을 세기 전에 이 이름부터 대조하라.”`,
      helps: '캐비닛 단계 — UV 잉크 펜과 메모로 둘째 자리 이름을 확정할 수 있다.' },
    { icon: '🧩', title: '출구 규칙 카드 조각',
      body: `캐비닛 선반 뒤에서 규칙 카드 조각이 떨어진다.\n\n조각: “도어락 셋째 자리는 코드표에서 ‘${stages[3].chainOpp}’의 숫자다. 나머지 자리는 이미 연 금고·캐비닛·서랍 코드에서 규칙 카드 순서대로 가져온다.”`,
      helps: '출구 단계 — 방송 대본 사슬의 끝 항목을 바로 확정할 수 있다.' },
    { icon: '🏆', title: '우승 기념 배지',
      body: '도어락이 열리고 복도 불빛이 쏟아진다. 문 옆 선반에 우승 기념 배지가 놓여 있다.',
      helps: '탈출 완료 — 기념 배지를 챙겼다.' },
  ];
}

/* 단서 본문·힌트에 정답 코드 문자열이 우연히라도(연도 숫자 등) 들어가지 않게 재생성한다. */
function genGame(seed, teamId = 'doosan') {
  if (!TEAM_IDS.has(teamId)) throw new RangeError('team은 10개 구단 중 하나여야 합니다.');
  return withRng(teamId === 'doosan' ? seed : `${seed}:${teamId}`, () => {
    for (let t = 0; t < 100; t++) {
      const g = teamId === 'doosan'
        ? { teamId, teamName: RosterCore.TEAMS.doosan, story: TEAM_STORIES.doosan, entries: ENTRIES, categories: BOARD_CATEGORIES, ...genGameOnce() }
        : genTeamGameOnce(teamId);
      const texts = [...g.stages.flatMap(s => [...s.props.map(p => p.body), ...s.hints]),
        ...g.hidden.map(h => h.body), ...g.rewards.map(r => r.body)];
      if (!g.stages.some(s => texts.some(text => text.includes(s.code)))) return g;
    }
    return teamId === 'doosan'
      ? { teamId, teamName: RosterCore.TEAMS.doosan, story: TEAM_STORIES.doosan, entries: ENTRIES, categories: BOARD_CATEGORIES, ...genGameOnce() }
      : genTeamGameOnce(teamId);
  });
}

/* ---------- 코드판 드래그 배치 논리 퍼즐 ----------
   이름 10개 옆 빈 칸에 숫자 타일 0~9를 드래그해 배치하는 논리 퍼즐이며,
   클루 카드 6~8장을 전부 조합하면 배치가 정확히 하나로 정해진다.
   생성·유일해 검증 로직은 빌더와 공유하는 js/codeboard-core.js에 있고,
   여기서는 본 게임 이름/분류와 시드 난수를 주입한다.
   진짜 이름-숫자 매핑은 서버에만 있고, 제출 판정은 서버가 한다.
   게임당 한 번만 맞추면 코드표가 확정되어 이후 단계에서는 조회만 한다. */
const TEAM_SET = new Set(TEAMS);
const BOARD_CATEGORIES = ENTRIES.map(e => TEAM_SET.has(e) ? 'team' : 'player');
function countClueSolutions(clues, cap) {
  return CodeBoard.countSolutions(clues, cap, BOARD_CATEGORIES);
}
function genCodeBoard(game, seed) {
  return withRng(seed, () => {
    const names = game.entries || ENTRIES;
    const sol = names.map(e => game.codeTable[e]);
    const board = CodeBoard.generateBoard({
      names, solution: sol, categories: game.categories || undefined, rng: rnd,
    });
    return { clues: board.clues };
  });
}
/* 같은 시드의 코드판은 게임당 하나뿐이며 언제나 같으므로 캐시한다. */
const codeBoardCache = new Map();
const CODE_BOARD_CACHE_MAX = 256;
function genCodeBoardForSeed(seed, stage, game) {
  const key = `${seed}:${game.teamId || 'doosan'}:board`;
  const hit = codeBoardCache.get(key);
  if (hit) return { clues: hit.map(c => ({ ...c })) };
  const board = genCodeBoard(game, `${seed}:board:0`);
  if (codeBoardCache.size >= CODE_BOARD_CACHE_MAX)
    codeBoardCache.delete(codeBoardCache.keys().next().value);
  codeBoardCache.set(key, board.clues.map(c => ({ ...c })));
  return board;
}

/* ---------- 세션 ---------- */
const sessions = new Map();
const defaultRuntime = createMemoryRuntime(sessions);

function newSession(minutes, seed, teamId = 'doosan') {
  if (seed !== undefined && seed !== null && !isValidSeed(seed))
    throw new RangeError('seed는 영숫자, -, _ 로 4~24자여야 합니다.');
  const finalSeed = seed ?? generateSeed();
  const id = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const game = genGame(finalSeed, teamId);
  const session = {
    id,
    seed: finalSeed,
    game,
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
    hiddenFound: [false, false, false, false],
    inventory: [], // 연 자물쇠에서 얻은 보상 인덱스
    codeAligned: false,
    codeBoard: genCodeBoardForSeed(finalSeed, 0, game),
    codeAttempts: 0,
    codeLockoutUntil: 0,
    createdAt: now,
  };
  return session;
}
function createSession(minutes, seed, teamId) {
  if (defaultRuntime.countGames('builtin', Date.now()) >= MAX_SESSIONS) return null;
  const s = newSession(minutes, seed, teamId);
  defaultRuntime.addGame('builtin', s.id, s, s.createdAt + SESSION_TTL_MS);
  return sessions.get(s.id);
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
    seed: s.seed,
    team: { id: s.game.teamId || 'doosan', name: s.game.teamName || RosterCore.TEAMS.doosan },
    story: (() => { const st = s.game.story || TEAM_STORIES.doosan; return { headline: st.headline, archive: st.archive, symbol: st.symbol, origin: st.origin, stadium: st.stadium, chapters: st.chapters }; })(),
    stage: s.stage,
    totalSec: s.totalSec,
    remainingSec: remainingSec(s),
    hintsUsed: s.hintsUsed,
    hintLevel: [...s.hintLevel],
    wrong: s.wrong,
    attempts: [...s.attempts],
    maxAttempts: MAX_ATTEMPTS,
    lockoutSec: Math.max(0, Math.ceil((s.lockoutUntil - Date.now()) / 1000)),
    hiddenFound: [...s.hiddenFound],
    inventory: s.inventory.map(i => ({ stage: i, ...s.game.rewards[i] })),
    tools: [...TOOLS],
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

function readJsonBody(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); return; }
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

async function handleApi(req, res, url, runtime) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  if (req.method === 'POST' && url.pathname === '/api/session') {
    const body = await readJsonBody(req).catch(() => null);
    if (!body || !DIFFICULTIES.includes(body.minutes))
      return sendJson(res, 400, { error: 'minutes는 25, 20, 15 중 하나여야 합니다.' });
    if (body.seed !== undefined && body.seed !== null && !isValidSeed(body.seed))
      return sendJson(res, 400, { error: 'seed는 영숫자, -, _ 로 4~24자여야 합니다.' });
    const teamId = body.team === undefined || body.team === null ? 'doosan' : body.team;
    if (!TEAM_IDS.has(teamId))
      return sendJson(res, 400, { error: 'team은 10개 구단 중 하나여야 합니다.' });
    if (await runtime.countGames('builtin', Date.now()) >= MAX_SESSIONS) return sendJson(res, 503, { error: '세션이 가득 찼습니다. 잠시 후 다시 시도하세요.' });
    const s = newSession(body.minutes, body.seed ?? undefined, teamId);
    await runtime.addGame('builtin', s.id, s, s.createdAt + SESSION_TTL_MS);
    return sendJson(res, 201, { sessionId: s.id, state: publicState(s) });
  }

  if (parts[1] === 'session' && parts[2]) {
    const record = /^[A-Za-z0-9_-]{43}$/.test(parts[2]) && await runtime.getGame('builtin', parts[2], Date.now());
    if (!record) return sendJson(res, 404, { error: '세션을 찾을 수 없습니다. 새 판을 시작하세요.' });
    const s = record.state;
    const commit = async extra => {
      const state = publicState(s);
      if (!(await runtime.updateGame('builtin', parts[2], record.revision, s, Date.now()))) {
        return sendJson(res, 409, { error: '게임 상태가 바뀌었습니다. 잠시 뒤 다시 시도하세요.' });
      }
      return sendJson(res, 200, { ...extra, state });
    };
    const action = parts[3];

    if (req.method === 'GET' && action === 'state') {
      return sendJson(res, 200, { state: publicState(s) });
    }

    /* 코드판: 배치 전에는 이름 목록과 클루 카드만 내려간다.
       진짜 이름-숫자 매핑은 배치에 성공한 뒤에만 조회할 수 있다. */
    if (req.method === 'GET' && action === 'codetable') {
      checkExpiry(s);
      const kindOf = name => {
        const i = (s.game.entries || ENTRIES).indexOf(name);
        return (s.game.categories || BOARD_CATEGORIES)[i] || 'player';
      };
      if (s.codeAligned) {
        const st = s.game.story || TEAM_STORIES.doosan;
        return sendJson(res, 200, { aligned: true, codeTable: s.game.codeTable, roster: s.game.roster,
          kinds: s.game.roster.map(kindOf),
          story: { headline: st.headline, archive: st.archive, stadium: st.stadium, symbol: st.symbol } });
      }
      const story = s.game.story || TEAM_STORIES.doosan;
      const recordCount = story.titles || (story.runnerUpYears || []).length;
      const recordWord = story.titles ? '우승' : '준우승';
      const keyPos = recordCount % 10 + 1;
      const keyName = s.game.roster[keyPos - 1];
      const storyClue = { kind: 'story', a: keyName, v: s.game.codeTable[keyName] % 2,
        text: `기록실 열쇠: ${s.game.teamName} ${recordWord} ${recordCount}회의 끝자리에 1을 더한 순서, 벽 기록판 ${keyPos}번째 항목 ‘${keyName}’의 숫자는 ${s.game.codeTable[keyName] % 2 ? '홀수' : '짝수'}다. (${story.stamps[0]})` };
      return sendJson(res, 200, {
        aligned: false,
        names: s.game.roster,
        kinds: s.game.roster.map(kindOf),
        story: { headline: story.headline, archive: story.archive, stadium: story.stadium, symbol: story.symbol },
        clues: [storyClue, ...s.codeBoard.clues.map((c, i) => ({ ...CodeBoard.clarifyClue(c), stamp: story.stamps[i % story.stamps.length] }))],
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
      const entries = s.game.entries || ENTRIES;
      const digits = placement ? entries.map(e => placement[e]) : [];
      const isPermutation = digits.length === 10 &&
        digits.every(d => Number.isInteger(d) && d >= 0 && d <= 9) &&
        new Set(digits).size === 10;
      if (!isPermutation)
        return sendJson(res, 400, { error: '숫자 타일 0~9를 항목마다 하나씩 배치하세요.', state: publicState(s) });
      if (entries.every(e => placement[e] === s.game.codeTable[e])) {
        s.codeAligned = true;
        s.codeAttempts = 0;
        return commit({ correct: true });
      }
      s.codeAttempts++;
      let lockout = false;
      if (s.codeAttempts >= CODE_ALIGN_MAX_ATTEMPTS) {
        s.codeAttempts = 0;
        s.codeLockoutUntil = Date.now() + LOCKOUT_SEC * 1000;
        lockout = true;
      }
      penalize(s, CODE_ALIGN_PENALTY_SEC);
      return commit({ correct: false, lockout, penaltySec: CODE_ALIGN_PENALTY_SEC });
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

    /* 도구 사용: 현재 단계까지 열린 구역에서만, 페널티 없음.
       맞는 도구면 숨은 단서를 공개하고, 틀리면 안내만 돌려준다. */
    if (req.method === 'POST' && action === 'tool') {
      const body = await readJsonBody(req).catch(() => null);
      checkExpiry(s);
      if (s.over) return sendJson(res, 409, { error: '이미 끝난 게임입니다.', state: publicState(s) });
      const stage = body ? body.stage : undefined;
      const tool = body ? body.tool : undefined;
      if (!Number.isInteger(stage) || stage < 0 || stage > 3 || !TOOLS.includes(tool))
        return sendJson(res, 400, { error: 'stage는 0~3, tool은 magnifier/uv/driver 중 하나여야 합니다.', state: publicState(s) });
      if (stage > s.stage)
        return sendJson(res, 403, { error: '아직 열리지 않은 구역입니다.', state: publicState(s) });
      const hidden = s.game.hidden[stage];
      if (s.hiddenFound[stage] || tool === hidden.tool) {
        s.hiddenFound[stage] = true;
        return commit({ found: true, hidden: { title: hidden.title, body: hidden.body, tool: hidden.tool } });
      }
      return sendJson(res, 200, { found: false, message: TOOL_MISS[tool], state: publicState(s) });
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
        const openedStage = s.stage;
        if (!s.inventory.includes(openedStage)) s.inventory.push(openedStage);
        s.stage++;
        if (s.stage >= 4) { s.over = true; s.win = true; }
        /* 코드표는 한 번 확정하면 끝까지 유지된다. 단계마다 다시 조합하지 않는다. */
        return commit({ correct: true, reward: { stage: openedStage, ...s.game.rewards[openedStage] } });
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
      return commit({ correct: false, lockout, penaltySec: WRONG_PENALTY_SEC });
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
      return commit({ hint, level: lv + 1, penaltySec: HINT_PENALTY_SEC });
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
const WEB_PAGES = new Set(['v2.html', 'builder.html', 'play.html', 'privacy.html', 'roster-admin.html', 'index.html', 'og-image.jpg']);
function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch (_) { return sendJson(res, 400, { error: '잘못된 경로입니다.' }); }
  if (rel === '/') rel = '/v2.html';
  const filePath = path.normalize(path.join(ROOT, rel));
  if (!filePath.startsWith(ROOT + path.sep)) return sendJson(res, 403, { error: '접근할 수 없습니다.' });
  const relative = path.relative(ROOT, filePath);
  const pieces = relative.split(path.sep);
  if (!WEB_PAGES.has(relative) && (pieces.length < 2 || !['assets', 'css', 'js', 'teams'].includes(pieces[0]) || pieces.some(p => p.startsWith('.'))))
    return sendJson(res, 404, { error: '없는 파일입니다.' });
  const type = MIME[path.extname(filePath).toLowerCase()];
  if (!type) return sendJson(res, 404, { error: '없는 파일입니다.' });
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: '없는 파일입니다.' });
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

function createApp({ origin = `http://localhost:${PORT}`, store, runtime = createMemoryRuntime(), provider = null, adminEmail, now = Date.now } = {}) {
  const db = store || openRoomStore(':memory:');
  const auth = createAuth({ store: db, runtime, provider, origin, adminEmail, now });
  const rosters = createRosters({ store: db, auth, now });
  const rooms = createRooms({ store: db, runtime, auth, now });
  const app = http.createServer({ requestTimeout: 20000, headersTimeout: 12000, maxHeaderSize: 8192 }, async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://ads-partners.coupang.com 'sha256-5GdTo/uI0JkPhfR+MCzjldVt/V5OS132PBDtCoyTEoM='; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.coupangcdn.com https://*.coupang.com; connect-src 'self' https://ads-partners.coupang.com https://*.coupang.com; frame-src https://ads-partners.coupang.com https://*.coupang.com; font-src 'self'; base-uri 'none'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'; object-src 'none'");
    try {
      const url = new URL(req.url, origin);
      if (url.origin !== origin || !req.url.startsWith('/') || req.url.startsWith('//')) return sendJson(res, 400, { error: '잘못된 요청입니다.' });
      if (url.pathname === '/healthz') {
        if (req.method !== 'GET') return sendJson(res, 405, { error: '허용되지 않은 메서드입니다.' });
        if (db.ping) {
          try { await db.ping(); } catch { return sendJson(res, 503, { ok: false, service: 'archive-escape' }); }
        }
        return sendJson(res, 200, { ok: true, service: 'archive-escape' });
      }
      if (url.pathname === '/api/roster-admin/account') return await auth.handle(req, res, url, sendJson);
      if (url.pathname === '/api/rosters' || url.pathname === '/api/roster-admin/snapshot') {
        return await rosters(req, res, url, sendJson, request => readJsonBody(request, 131072));
      }
      if (url.pathname.startsWith('/account/') || url.pathname === '/api/account' || url.pathname.startsWith('/api/account/')) {
        return await auth.handle(req, res, url, sendJson);
      }
      if (url.pathname.startsWith('/api/maker/') || url.pathname.startsWith('/api/community/')) {
        if (req.method === 'POST' && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: 'JSON 요청이 필요합니다.' });
        }
        const limit = url.pathname === '/api/maker/rooms' ? 49152 : 4096;
        return await rooms.handle(req, res, url, sendJson, request => readJsonBody(request, limit));
      }
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url, runtime);
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: '허용되지 않은 메서드입니다.' });
      return serveStatic(req, res, url);
    } catch (e) {
      if (!res.headersSent) return sendJson(res, 500, { error: '서버 오류가 발생했습니다.' });
      res.end();
    }
  });
  if (!store) app.once('close', () => db.close());
  return app;
}

async function deployment(env) {
  const origin = env.APP_ORIGIN || `http://localhost:${PORT}`;
  const parsed = new URL(origin);
  if (origin !== parsed.origin || !['http:', 'https:'].includes(parsed.protocol)) throw Error('APP_ORIGIN must be an origin, with no path or trailing slash');
  const production = env.NODE_ENV === 'production';
  if (production && (parsed.protocol !== 'https:' || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET ||
      (!env.MONGODB_URI && (!env.KBO_DB_PATH || !path.isAbsolute(env.KBO_DB_PATH))))) {
    throw Error('Production needs a public HTTPS origin, Google OAuth and MONGODB_URI or an absolute KBO_DB_PATH');
  }
  if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) throw Error('Both Google OAuth credentials are required');
  if (env.GOOGLE_CLIENT_ID && parsed.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(parsed.hostname)) throw Error('Google OAuth requires HTTPS outside localhost');
  let storage;
  if (env.MONGODB_URI) {
    try {
      const { openMongoStore } = require('./server/mongo-store.cjs');
      storage = await openMongoStore(env.MONGODB_URI, env.MONGODB_DB || 'kbo_escape');
    } catch (_) { throw Error('MongoDB initialization failed; check MONGODB_URI, MONGODB_DB, network access and database permissions'); }
  } else {
    storage = { store: openRoomStore(env.KBO_DB_PATH || path.join(ROOT, '.data', 'kbo.sqlite')), runtime: createMemoryRuntime() };
  }
  return { ...storage, origin,
    provider: createGoogleLogin({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, origin }),
    adminEmail: env.KBO_ROSTER_ADMIN_EMAIL,
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'), mongo: Boolean(env.MONGODB_URI) };
}
const server = require.main === module ? null : createApp({ runtime: defaultRuntime });

async function start() {
  const config = await deployment(process.env);
  const app = createApp(config);
  app.once('close', () => Promise.resolve(config.store.close()).catch(() => { process.exitCode = 1; }));
  app.once('error', () => { console.error('KBO server could not listen on the configured host and port.'); process.exitCode = 1; app.close(); });
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.close());
  app.listen(PORT, config.host, () => {
    console.log(`KBO server running on port ${PORT} (${config.mongo ? 'MongoDB' : 'SQLite'} storage).`);
  });
}
if (require.main === module) start().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { server, createApp, deployment, sessions, genGame, genCodeBoard, countClueSolutions, createSession, publicState, ENTRIES, TEAMS, PLAYERS, TOOLS, TEAM_OPTIONS, isValidSeed, generateSeed, createSeededRng };
