'use strict';
/**
 * generator.cjs — KBO 방탈출 v2 · 1단계 "생성기 v1": 방 시드 생성기 + 검증기 + CLI.
 *
 * 설계 요약
 * - 한 방 = 4단계 자물쇠(unlock: safe → drawer → cabinet → exit).
 *   단계 N의 정답 재료는 구역 1~N에만 있고, 정답 결정 정보는 자물쇠 N-1을 연 뒤
 *   드러나는 구역 N 소품에만 둔다. 구역 1만 처음부터 보인다.
 * - 이 단계에서 구현한 유형은 10종: 1(거짓말쟁이 한 명), 2(소거 추리), 3(순서 논리), 4(모순 찾기),
 *   5(기록 셈), 6(조건 표 맞추기), 7(초성 복원), 9(첫소리 모으기), 10(한자 숫자 읽기), 12(코드표 조회).
 *   한 방의 4단계는 이 유형들 중 4종을 각각 정확히 한 번씩 배정한다(시드 기반 순열).
 * - 방마다 "이 방만의 코드표"(항목 이름 → 3자리 숫자)를 매 판 새로 만든다.
 *   코드표 값은 사실 DB의 자연 수치(연도·순위·기록 값·연도 끝자리 등)와 겹치지 않는다.
 *   모든 단계의 정답은 코드표 조회 결과(항목 코드)이므로 실제 등번호·연도가 곧 정답이 되지 않는다.
 * - 유형 12는 코드표 조회 그 자체가 퍼즐이고, 유형 2·3·5는 추리/정렬/셈의 결과로
 *   항목 하나가 결정되면 그 항목의 코드표 값을 조회한다.
 * - 각 유형은 (a) 사실 주입 → 문제 생성, (b) 정답 계산, (c) 힌트 3단,
 *   (d) 유일성 점검기(열거형 솔버)를 갖는다. 검증기는 이 솔버로
 *   (1) 단계별 정답 유일성, (2) 순차 의존(구역 1..N-1만으로는 미확정, 구역 N 필요),
 *   (3) 힌트 정확히 3단, (4) 유형 11 미사용, (5) 코드표 경유를 검사하고,
 *   통과한 방만 seed로 저장한다.
 *
 * 비고: 유형 11(말규칙 뒤집기)은 핵심 자물쇠 금지(seasoning 전용)라 생성기가 배정하지 않는다.
 * 유형 19(소리 조작)는 실제 오디오 없이 텍스트 심(녹음기 박자열 + 재생 규칙 카드)으로 구현했다(사용자 결정, 실제 오디오는 추후).
 */

const fs = require('node:fs');
const path = require('node:path');

const CATALOG = require('./puzzle-types.json');
const {
  createFactPool,
  DEFAULT_FACTS_DIR,
  VERIFICATION_GRADES,
} = require('./factpool.cjs');

// ── 상수 ────────────────────────────────────────────────────────────────────

const ROOM_VERSION = 2;
const STAGE_COUNT = 4;
const UNLOCKS = ['safe', 'drawer', 'cabinet', 'exit'];
const STAGE_TITLES = { safe: '잠금 금고', drawer: '잠긴 서랍', cabinet: '진열 캐비닛', exit: '출구 도어락' };
const IMPLEMENTED_TYPES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const CORE_BANNED_TYPES = [11]; // 유형 11(말규칙 뒤집기)은 핵심 자물쇠 금지
const FORMAT_BY_TYPE = {
  1: 'liar', 2: 'elimination', 3: 'ordering', 4: 'contradiction', 5: 'counting', 6: 'gridmatch',
  7: 'choseong', 8: 'doubleread', 9: 'firstsounds', 10: 'hanja', 12: 'lookup', 13: 'substitution', 14: 'coordinate',
  15: 'rearrange', 16: 'mirror', 17: 'mismatch', 18: 'counttags', 19: 'soundops', 20: 'chain',
};
const CODE_LENGTH = 3; // 모든 자물쇠 답은 3자리 코드
const ITEM_COUNT = 6;  // 방 코드표 항목 수
const MAX_BUILD_ATTEMPTS = 25; // 사실 부족 등 일시적 빌드 실패 재시도 상한
const RETRY_SEED_STRIDE = 1000003; // 재시도 시 유효 시드를 크게 벌려 놓는 간격

// 카탈로그(puzzle-types.json)와의 정합성 확인: 구현 유형은 핵심 자물쇠 허용이어야 하고,
// 유형 11은 coreEligible=false여야 한다.
for (const id of IMPLEMENTED_TYPES) {
  const entry = CATALOG.find((t) => t.id === id);
  if (!entry || entry.coreEligible !== true) {
    throw new Error(`카탈로그 불일치: 유형 ${id}가 없거나 coreEligible이 true가 아니다`);
  }
}
const type11Entry = CATALOG.find((t) => t.id === 11);
if (!type11Entry || type11Entry.coreEligible !== false) {
  throw new Error('카탈로그 불일치: 유형 11은 coreEligible=false여야 한다');
}

const TEAM_NAMES = {
  doosan: '두산 베어스', hanwha: '한화 이글스', kia: 'KIA 타이거즈', kiwoom: '키움 히어로즈',
  kt: 'kt 위즈', lg: 'LG 트윈스', lotte: '롯데 자이언츠', nc: 'NC 다이노스',
  samsung: '삼성 라이온즈', ssg: 'SSG 랜더스',
};

const ITEM_MODIFIERS = ['금색', '은색', '녹슨', '오래된', '작은', '빛바랜', '찢어진', '닳은', '각진', '손글씨', '번호표 달린', '밀봉된'];
const ITEM_NOUNS = ['나무상자', '유리병', '브래체트', '케이스', '헬멧', '글러브', '트로피', '카세트', '포스터', '모자', '스카프', '다이어리', '배지', '깃발', '사진첩', '티켓'];

class BuildError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BuildError';
    this.validation = null; // 검증 실패로 빌드가 중단된 경우 검증 리포트 첨부
  }
}

// ── 시드 난수 ───────────────────────────────────────────────────────────────

/** 같은 시드면 같은 방. 재시도(attempt) 시 유효 시드를 크게 벌린다. */
function effectiveSeed(baseSeed, attempt) {
  return baseSeed + attempt * RETRY_SEED_STRIDE;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rngInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function shuffle(rng, arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sample(rng, arr, k) {
  return shuffle(rng, arr).slice(0, Math.max(0, Math.min(k, arr.length)));
}

// ── 표기 헬퍼 ───────────────────────────────────────────────────────────────

function hasFinalConsonant(word) {
  const code = word.charCodeAt(word.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

/** 조사 고르기: josa('트로피', '이', '가') → '트로피가' */
function josa(word, withBatchim, withoutBatchim) {
  return word + (hasFinalConsonant(word) ? withBatchim : withoutBatchim);
}

/** 사실을 사람이 읽는 소품 문장으로. hideSeason이면 연도를 숨긴다(순서 논리용). */
function describeFact(fact, { hideSeason = false } = {}) {
  const year = !hideSeason && Number.isInteger(fact.season) ? `${fact.season} ` : '';
  const team = fact.team ? `${TEAM_NAMES[fact.team] ?? fact.team} ` : '';
  switch (fact.kind) {
    case 'standing':
      return `${year}${team}정규시즌 ${fact.value}위`;
    case 'title':
      return `${year}${fact.label} ${fact.value}${fact.person ? ` · ${fact.person}` : ''}`;
    case 'monthly_mvp':
      return `${year}월간 MVP${fact.extra?.월 ? `(${fact.extra.월})` : ''} ${fact.value}${fact.extra?.포지션 ? ` · ${fact.extra.포지션}` : ''}`;
    case 'fa_move':
      return `${year}FA 이적 ${fact.value} · ${fact.person ?? ''}`;
    case 'slogan':
      return `${year}${team}슬로건 "${fact.value}"`;
    case 'season_info':
      return `${year}${fact.label} · ${fact.value}`;
    case 'team_profile':
      return `${fact.label} ${fact.value}`;
    default:
      return `${year}${fact.label} ${fact.value}`;
  }
}

// ── 방 코드표 ───────────────────────────────────────────────────────────────

function makeItemNames(rng, count) {
  const combos = [];
  for (const mod of ITEM_MODIFIERS) {
    for (const noun of ITEM_NOUNS) combos.push(`${mod} ${noun}`);
  }
  const picked = sample(rng, combos, count);
  if (picked.length < count) throw new BuildError('방 항목 이름 후보가 부족하다');
  return picked; // 조합 풀에서 중복 없이 추출
}

/** 코드표 값: 3자리 숫자. 사실의 자연 수치(금지 집합)와 겹치지 않게 뽑는다. */
function pickCodes(rng, pool, count) {
  const forbidden = pool.forbiddenNumbers();
  const candidates = [];
  for (let n = 100; n <= 999; n++) {
    if (!forbidden.has(n)) candidates.push(String(n));
  }
  if (candidates.length < count) throw new BuildError('사용 가능한 코드 값이 부족하다');
  return sample(rng, candidates, count);
}

// ── 공통 빌드 유틸 ──────────────────────────────────────────────────────────

/**
 * 제약 목록을 구역에 배분한다: 앞쪽 제약들은 이전 구역(stageN-1)에 두되,
 * "이전 구역 정보만으로 후보가 2개 미만으로 줄어드는" 순간부터는 전부 구역 N에 둔다.
 * → 구역 1..N-1 만으로는 정답 미확정(순차 의존 보장) + 구역 N이 반드시 필요.
 * @returns {number[]} 제약별 배정 구역
 */
function distributeZones(constraints, survivorCountOf, stageN) {
  const zones = constraints.map(() => stageN);
  if (stageN <= 1) return zones; // 1단계는 전부 구역 1
  const earlierZone = stageN - 1;
  for (let j = 0; j < constraints.length; j++) {
    const prefix = constraints.slice(0, j + 1);
    if (survivorCountOf(prefix) >= 2) zones[j] = earlierZone;
    else break; // 이 제약부터는 구역 N의 결정 정보
  }
  return zones;
}

function* permutations(arr) {
  if (arr.length <= 1) { yield arr.slice(); return; }
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) yield [arr[i], ...p];
  }
}

// ── 유형 빌더: 2 소거 추리 ──────────────────────────────────────────────────
// 사실 주입: 후보 항목마다 실제 시즌의 기록 카드를 하나씩 배정(구역 1 목록).
// 결정 정보: "열쇠 카드는 {시즌}년 것이 아니다" 메모들로 후보를 차례로 제거.

function buildElimination(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const seasons = pool.seasons();
  if (seasons.length < 4) throw new BuildError('소거 추리: 시즌별 사실이 4종 미만이다');
  const size = Math.min(5, seasons.length, items.length);
  const chosenSeasons = sample(rng, seasons, size);
  const candidates = sample(rng, items, size);

  const rows = [];
  const attributes = {};
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => f.season === chosenSeasons[i]);
    if (!fact) throw new BuildError(`소거 추리: ${chosenSeasons[i]} 시즌 사실이 없다`);
    rows.push({ item: candidates[i], season: chosenSeasons[i], fact });
    attributes[candidates[i]] = { season: chosenSeasons[i] };
  }
  // 열쇠 항목: 한 방에서 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshRows = rows.filter((r) => !ctx.usedKeyItems.has(r.item));
  const keyPool = freshRows.length ? freshRows : rows;
  const keyRow = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  // 열쇠 시즌을 제외한 각 시즌에 "아니다" 메모 하나 → 모두 적용하면 열쇠 항목만 남는다.
  const negatives = shuffle(
    rng,
    rows.filter((r) => r.item !== keyRow.item).map((r) => ({ kind: 'attrNot', attr: 'season', value: r.season }))
  );
  const survivorsOf = (cs) =>
    rows.filter((r) => cs.every((c) => !(c.kind === 'attrNot' && c.attr === 'season' && c.value === r.season))).length;
  const zones = distributeZones(negatives, survivorsOf, stageN);

  const props = [{
    id: `p${stageN}-roster`, kind: 'list', zone: 1,
    title: '전시 항목 카드 목록',
    content: '전시 항목마다 기록 카드가 한 장씩 보관되어 있다.\n' +
      rows.map((r) => `· ${r.item} — ${describeFact(r.fact)}`).join('\n'),
  }];
  const constraints = [];
  negatives.forEach((c, i) => {
    const id = `p${stageN}-memo${i + 1}`;
    props.push({
      id, kind: 'note', zone: zones[i],
      title: `안내 메모 ${i + 1}`,
      content: `열쇠 항목의 카드가 ${c.value}년 것은 아니다.`,
    });
    constraints.push({ prop: id, kind: 'attrNot', attr: 'season', value: c.value });
  });

  const puzzle = {
    typeId: 2,
    format: 'elimination',
    question: '안내 메모의 조건을 모두 통과하는 항목 하나를 남기고, 그 항목의 코드표 숫자를 입력하라.',
    candidates,
    attributes,
    constraints,
    resolve: { kind: 'codetable', via: 'elimination', keyItem: keyRow.item },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyRow.item),
    hints: [
      { tier: 1, text: '코드표의 항목 이름을 그대로 입력하면 안 된다. 어떤 항목 하나만 조건을 통과하는지 좁혀 보자.' },
      { tier: 2, text: '전시 항목 카드 목록에서 항목별 카드(연도)를 확인하고, 안내 메모들의 조건으로 후보를 하나씩 지워 나가자.' },
      { tier: 3, text: `조건을 모두 적용하면 '${keyRow.item}'만 남는다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 3 순서 논리 ──────────────────────────────────────────────────
// 사실 주입: 항목마다 서로 다른 시즌의 기록 카드(연도는 화면에 숨김)를 배정하고,
// 실제 연도순이 곧 참 순서. 결정 정보: 참 순서를 유일하게 만드는 관계 메모(구역 N).

function buildOrdering(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const seasons = pool.seasons();
  if (seasons.length < 4) throw new BuildError('순서 논리: 시즌별 사실이 4종 미만이다');
  const size = Math.min(5, seasons.length, items.length);
  const chosenSeasons = sample(rng, seasons, size);
  const candidates = sample(rng, items, size);

  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => f.season === chosenSeasons[i]);
    if (!fact) throw new BuildError(`순서 논리: ${chosenSeasons[i]} 시즌 사실이 없다`);
    rows.push({ item: candidates[i], season: chosenSeasons[i], fact });
  }
  const order = rows.slice().sort((a, b) => a.season - b.season).map((r) => r.item); // 참 순서 = 연도순
  // 열쇠 항목: 한 방에서 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshItems = candidates.filter((it) => !ctx.usedKeyItems.has(it));
  const keyItem = freshItems.length
    ? freshItems[rngInt(rng, 0, freshItems.length - 1)]
    : candidates[rngInt(rng, 0, candidates.length - 1)];
  const answerPos = order.indexOf(keyItem) + 1;

  // 참인 관계 후보 풀을 만들고, 조건을 만족하는 순열이 정확히 하나가 될 때까지 추가한다.
  const relationPool = [];
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) relationPool.push({ kind: 'before', a: order[i], b: order[j] });
  }
  for (let i = 0; i + 1 < order.length; i++) {
    relationPool.push({ kind: 'immediatelyBefore', a: order[i], b: order[i + 1] });
  }
  for (let p = 1; p <= size; p++) relationPool.push({ kind: 'positionIs', item: order[p - 1], pos: p });
  for (let p = 1; p <= size; p++) {
    for (const it of order) {
      if (order[p - 1] !== it) relationPool.push({ kind: 'positionNot', item: it, pos: p });
    }
  }
  const satisfied = (perm, c) => {
    const posOf = new Map(perm.map((it, i) => [it, i + 1]));
    switch (c.kind) {
      case 'before': return posOf.get(c.a) < posOf.get(c.b);
      case 'immediatelyBefore': return posOf.get(c.b) === posOf.get(c.a) + 1;
      case 'positionIs': return perm[c.pos - 1] === c.item;
      case 'positionNot': return perm[c.pos - 1] !== c.item;
      default: throw new BuildError(`알 수 없는 순서 제약: ${c.kind}`);
    }
  };
  const permsOf = (cs) => {
    const out = [];
    for (const perm of permutations(candidates)) {
      if (cs.every((c) => satisfied(perm, c))) out.push(perm);
    }
    return out;
  };

  const chosen = [];
  let perms = permsOf(chosen);
  for (const c of shuffle(rng, relationPool)) {
    if (perms.length === 1) break;
    const next = permsOf([...chosen, c]);
    if (next.length < perms.length) { chosen.push(c); perms = next; }
  }
  // 안전장치: 바로 앞 관계 사슬을 추가하면 반드시 순서가 하나로 확정된다.
  for (let i = 0; i + 1 < order.length && perms.length > 1; i++) {
    const c = { kind: 'immediatelyBefore', a: order[i], b: order[i + 1] };
    if (!chosen.some((x) => x.kind === c.kind && x.a === c.a && x.b === c.b)) {
      chosen.push(c);
      perms = permsOf(chosen);
    }
  }
  if (perms.length !== 1) throw new BuildError('순서 논리: 관계만으로 순서가 하나로 확정되지 않았다');

  const answerSetOf = (cs) => new Set(permsOf(cs).map((perm) => perm[answerPos - 1]));
  const zones = distributeZones(chosen, (cs) => answerSetOf(cs).size, stageN);

  const relationText = (c) => {
    switch (c.kind) {
      case 'before':
        return `${josa(c.a, '은', '는')} ${c.b}보다 먼저 진열되어 있다.`;
      case 'immediatelyBefore':
        return `${c.b}의 바로 앞에는 ${josa(c.a, '이', '가')} 있다.`;
      case 'positionIs':
        return `${josa(c.item, '이', '가')} 진열대의 ${c.pos}번째에 놓여 있다.`;
      case 'positionNot':
        return `진열대의 ${c.pos}번째에 오는 것은 ${josa(c.item, '이', '가')} 아니다.`;
      default:
        throw new BuildError(`알 수 없는 순서 제약: ${c.kind}`);
    }
  };

  const props = [{
    id: `p${stageN}-roster`, kind: 'list', zone: 1,
    title: '진열 항목 보관 카드',
    content: '각 항목에는 기록 카드가 한 장씩 들어 있다.\n' +
      rows.map((r) => `· ${r.item} — ${describeFact(r.fact, { hideSeason: true })}`).join('\n'),
  }];
  const constraints = [];
  chosen.forEach((c, i) => {
    const id = `p${stageN}-memo${i + 1}`;
    props.push({
      id, kind: 'note', zone: zones[i],
      title: `진열 메모 ${i + 1}`,
      content: relationText(c),
    });
    constraints.push({ prop: id, ...c });
  });

  const puzzle = {
    typeId: 3,
    format: 'ordering',
    question: `진열 메모의 관계를 모두 만족하는 진열 순서는 하나뿐이다. ${answerPos}번째 항목의 코드표 숫자를 입력하라.`,
    candidates,
    itemCards: Object.fromEntries(rows.map((r) => [r.item, { factId: r.fact.id, season: r.season }])),
    constraints,
    resolve: { kind: 'codetable', via: 'position', position: answerPos, keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '진열 순서를 먼저 확정해야 한다. 메모들은 항목들 사이의 앞뒤 관계를 알려 준다.' },
      { tier: 2, text: '확실한 관계부터 곱씹어 전체 순서를 하나로 맞춰 보자. 모든 관계를 만족하는 순서는 하나뿐이다.' },
      { tier: 3, text: `완성되는 순서에서 ${answerPos}번째는 '${keyItem}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 5 기록 셈 ────────────────────────────────────────────────────
// 사실 주입: 팀의 정규시즌 순위 기록으로 진열 목록(구역 1)을 꾸민다.
// 결정 정보: 구역 N의 규칙 카드 — 조건에 맞는 항목 수 k를 세고 k번째 항목의 코드를 조회.

function buildCounting(ctx) {
  const { rng, pool, items, codeOf, stageN } = ctx;
  const standings = pool.standingsBySeason({ team: pool.team });
  if (standings.length < 4) throw new BuildError('기록 셈: 팀 정규시즌 순위 사실이 4개 미만이다');
  const size = Math.min(5, standings.length, items.length);
  const picked = sample(rng, standings, size);
  const candidates = sample(rng, items, size);
  const rows = picked.map((s, i) => ({ item: candidates[i], season: s.season, rank: s.rank, fact: s.fact }));
  const list = rows.map((r) => r.item);
  const attributes = Object.fromEntries(rows.map((r) => [r.item, { season: r.season, rank: r.rank }]));

  // 셈 규칙 후보: 결과 k가 1..size가 되는 조건만 유효. 가급적 중간 값(2..size-1)을 선호.
  const ruleOptions = [];
  for (let v = 1; v <= 10; v++) {
    const cntLte = rows.filter((r) => r.rank <= v).length;
    if (cntLte >= 1 && cntLte <= size) ruleOptions.push({ attr: 'rank', op: 'lte', value: v, count: cntLte });
    const cntGte = rows.filter((r) => r.rank >= v).length;
    if (cntGte >= 1 && cntGte <= size) ruleOptions.push({ attr: 'rank', op: 'gte', value: v, count: cntGte });
  }
  for (const row of rows) {
    const cnt = rows.filter((r) => r.season >= row.season).length;
    if (cnt >= 1 && cnt <= size) ruleOptions.push({ attr: 'season', op: 'gte', value: row.season, count: cnt });
  }
  const interior = ruleOptions.filter((o) => o.count >= 2 && o.count <= size - 1);
  let options = interior.length ? interior : ruleOptions;
  if (!options.length) throw new BuildError('기록 셈: 유효한 셈 규칙이 없다');
  // 한 방에서 아직 열쇠로 쓰지 않은 항목을 정답으로 만드는 규칙을 우선한다(정답 코드 겹침 방지).
  // 선호 범위에 없으면 전체 규칙 풀에서 찾고, 그래도 없으면 중복을 허용한다.
  const fresh = options.filter((o) => !ctx.usedKeyItems.has(list[o.count - 1]));
  if (!fresh.length) {
    const freshAny = ruleOptions.filter((o) => !ctx.usedKeyItems.has(list[o.count - 1]));
    if (freshAny.length) options = freshAny;
  } else {
    options = fresh;
  }
  const rule = options[rngInt(rng, 0, options.length - 1)];
  const keyItem = list[rule.count - 1];

  const ruleText = (() => {
    if (rule.attr === 'rank' && rule.op === 'lte') {
      return `목록에서 정규시즌 순위가 ${rule.value}위 이내인 항목의 개수를 세어라.`;
    }
    if (rule.attr === 'rank' && rule.op === 'gte') {
      return `목록에서 정규시즌 순위가 ${rule.value}위보다 낮은(숫자가 더 큰) 항목의 개수를 세어라.`;
    }
    return `목록에서 ${rule.value}년 이후(그 해 포함) 카드인 항목의 개수를 세어라.`;
  })();

  const props = [{
    id: `p${stageN}-list`, kind: 'list', zone: 1,
    title: '진열 순서 목록',
    content: '기록 카드가 진열대에 놓인 순서는 다음과 같다.\n' +
      list.map((item, i) => `· ${i + 1}. ${item} — ${describeFact(rows[i].fact)}`).join('\n'),
  }];
  const ruleCardId = `p${stageN}-rule`;
  props.push({
    id: ruleCardId, kind: 'rule', zone: stageN,
    title: '규칙 카드',
    content: `${ruleText}\n세어 나온 개수와 같은 순번의 항목 코드가 열쇠다.`,
  });

  const puzzle = {
    typeId: 5,
    format: 'counting',
    question: '규칙 카드의 조건으로 개수를 세고, 그 순번의 항목 코드를 코드표에서 찾아 입력하라.',
    list,
    attributes,
    constraints: [{ prop: ruleCardId, kind: 'rule', rule: { attr: rule.attr, op: rule.op, value: rule.value } }],
    resolve: { kind: 'codetable', via: 'count', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '기록의 숫자 값 자체가 답이 아니다. 조건에 맞는 항목을 세어서 순번으로 바꿔야 한다.' },
      { tier: 2, text: '규칙 카드의 조건을 진열 순서 목록 전체에 적용해 개수를 세고, 그 순번의 항목을 찾아보자.' },
      { tier: 3, text: `조건에 맞는 항목은 ${rule.count}개이고, 목록의 ${rule.count}번째는 '${keyItem}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 12 코드표 조회 ───────────────────────────────────────────────
// 사실 주입: 항목마다 서로 다른 기록 카드를 배정한 보관 목록(구역 1).
// 결정 정보: 구역 N의 안내문 — 어떤 카드를 보관한 항목이 열쇠인지 하나를 가리킨다.

function buildLookup(ctx) {
  const { rng, pool, items, codeOf, stageN, factRegistry } = ctx;
  const size = Math.min(5, items.length);
  const candidates = sample(rng, items, size);

  const rows = [];
  const seenDesc = new Set();
  for (const fact of shuffle(rng, pool.facts)) {
    if (rows.length >= size) break;
    if (factRegistry.isUsed(fact.id)) continue;
    const desc = describeFact(fact);
    if (seenDesc.has(desc)) continue; // 설명이 겹치면 안내문으로 항목을 가리킬 수 없다
    factRegistry.mark(fact);
    seenDesc.add(desc);
    rows.push({ item: candidates[rows.length], fact, desc });
  }
  if (rows.length < size) throw new BuildError('코드표 조회: 서로 다른 카드 사실이 부족하다');
  // 열쇠 항목: 한 방에서 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshRows = rows.filter((r) => !ctx.usedKeyItems.has(r.item));
  const keyPool = freshRows.length ? freshRows : rows;
  const keyRow = keyPool[rngInt(rng, 0, keyPool.length - 1)];

  const props = [{
    id: `p${stageN}-roster`, kind: 'list', zone: 1,
    title: '보관 카드 목록',
    content: '항목마다 보관 중인 기록 카드는 다음과 같다.\n' +
      rows.map((r) => `· ${r.item} — ${r.desc}`).join('\n'),
  }];
  const noteId = `p${stageN}-note`;
  props.push({
    id: noteId, kind: 'note', zone: stageN,
    title: '안내문',
    content: `열쇠 항목은 '${keyRow.desc}' 카드를 보관하고 있다.`,
  });

  const puzzle = {
    typeId: 12,
    format: 'lookup',
    question: "안내문이 가리키는 카드를 보관 목록에서 찾고, 그 항목의 코드표 숫자를 입력하라.",
    candidates,
    itemCards: Object.fromEntries(rows.map((r) => [r.item, r.desc])),
    constraints: [{ prop: noteId, kind: 'identify', item: keyRow.item }],
    resolve: { kind: 'codetable', via: 'identify', keyItem: keyRow.item },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyRow.item),
    hints: [
      { tier: 1, text: '코드표의 항목 이름을 그대로 입력하면 안 된다. 보관 카드 목록과 안내문을 함께 봐야 한다.' },
      { tier: 2, text: '안내문이 가리키는 카드가 보관 목록의 어느 항목에 들어 있는지 찾아보자.' },
      { tier: 3, text: `그 카드를 보관한 항목은 '${keyRow.item}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 1 거짓말쟁이 한 명 ──────────────────────────────────────────
// 사실 주입: 팀의 실제 정규시즌 순위 하나를 "기준 카드"로 쓴다.
// 항목마다 기준 카드에 대한 문장을 하나씩 적어 두고(구역 1 목록), 정확히 하나만 거짓이다.
// 결정 정보: 기준 카드 실물(구역 N) — 그 전에는 어느 문장이 거짓인지 알 수 없다.

/** 문장 주장을 사람이 읽는 문장으로. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function liarClaimText(claim) {
  if (claim.attr === 'season') {
    switch (claim.op) {
      case 'eq': return `기준 카드의 시즌은 ${claim.value}년이다.`;
      case 'neq': return `기준 카드의 시즌은 ${claim.value}년이 아니다.`;
      case 'gte': return `기준 카드의 시즌은 ${claim.value}년 이후(그 해도 포함)이다.`;
      case 'lte': return `기준 카드의 시즌은 ${claim.value}년 이전(그 해도 포함)이다.`;
      default: break;
    }
  } else if (claim.attr === 'rank') {
    switch (claim.op) {
      case 'eq': return `기준 카드의 정규시즌 순위는 ${claim.value}위이다.`;
      case 'neq': return `기준 카드의 정규시즌 순위는 ${claim.value}위가 아니다.`;
      case 'lte': return `기준 카드의 정규시즌 순위는 ${claim.value}위 이내이다.`;
      case 'gte': return `기준 카드의 정규시즌 순위 숫자는 ${claim.value}보다 크거나 같다.`;
      default: break;
    }
  }
  throw new BuildError(`알 수 없는 문장 주장: ${JSON.stringify(claim)}`);
}

/** 항목 카드 목록 소품에 들어가는 한 줄. 검증기(PROP_TEXT)가 같은 렌더러로 다시 그려 대조한다. */
function renderLiarStatementLine(item, claim) {
  return `· ${item} — "${liarClaimText(claim)}"`;
}

/** 기준 카드 소품 본문의 첫 줄. 검증기(PROP_TEXT)가 같은 렌더러로 다시 그려 대조한다. */
function renderLiarReference(fact) {
  return `기준 카드: ${fact.season}년 정규시즌 ${fact.rank}위`;
}

/** 문장 주장이 기준 사실에 대해 참인지. 솔버와 빌더가 같이 쓴다. */
function liarClaimHolds(claim, fact) {
  const actual = claim.attr === 'season' ? fact.season : claim.attr === 'rank' ? fact.rank : undefined;
  if (!Number.isInteger(actual)) {
    throw new BuildError(`문장 주장의 속성을 기준 사실에서 찾을 수 없다: ${claim.attr}`);
  }
  switch (claim.op) {
    case 'eq': return actual === claim.value;
    case 'neq': return actual !== claim.value;
    case 'lte': return actual <= claim.value;
    case 'gte': return actual >= claim.value;
    default: throw new BuildError(`알 수 없는 비교 연산: ${claim.op}`);
  }
}

function buildLiar(ctx) {
  const { rng, pool, items, codeOf, stageN } = ctx;
  const standings = pool.standingsBySeason({ team: pool.team });
  if (standings.length < 2) throw new BuildError('거짓말쟁이: 팀 정규시즌 순위 사실이 2개 미만이다');
  const size = Math.min(5, items.length);
  const candidates = sample(rng, items, size);
  const picked = standings[rngInt(rng, 0, standings.length - 1)];
  const refFact = { season: picked.season, rank: picked.rank };

  // 참 문장 후보 풀: refFact에 대해 실제로 참이고 문장 텍스트가 서로 겹치지 않는 것만 고른다.
  const otherSeasons = standings.map((s) => s.season).filter((s) => s !== refFact.season);
  const otherRanks = [];
  for (let r = 1; r <= 10; r++) if (r !== refFact.rank) otherRanks.push(r);
  const truePool = [
    { attr: 'season', op: 'eq', value: refFact.season },
    { attr: 'rank', op: 'eq', value: refFact.rank },
    { attr: 'rank', op: 'lte', value: 10 }, // KBO 10개 구단 — 항상 참
    { attr: 'rank', op: 'gte', value: 1 },
    { attr: 'rank', op: 'neq', value: otherRanks[rngInt(rng, 0, otherRanks.length - 1)] },
  ];
  if (otherSeasons.length) {
    truePool.push({ attr: 'season', op: 'neq', value: otherSeasons[rngInt(rng, 0, otherSeasons.length - 1)] });
  }
  if (refFact.season - 5 >= 1982) truePool.push({ attr: 'season', op: 'gte', value: refFact.season - 5 });

  const seenText = new Set();
  const trueClaims = [];
  for (const c of shuffle(rng, truePool)) {
    if (!liarClaimHolds(c, refFact)) continue; // 안전장치: 참이 아니면 버린다
    const text = liarClaimText(c);
    if (seenText.has(text)) continue;
    seenText.add(text);
    trueClaims.push(c);
  }
  if (trueClaims.length < size - 1) throw new BuildError('거짓말쟁이: 겹치지 않는 참 문장이 부족하다');

  // 거짓 문장 후보 풀: refFact에 대해 실제로 거짓이고 참 문장들과 텍스트가 겹치지 않는 것.
  const falsePool = [
    { attr: 'season', op: 'gte', value: refFact.season + 1 },
    { attr: 'rank', op: 'eq', value: otherRanks[rngInt(rng, 0, otherRanks.length - 1)] },
  ];
  if (otherSeasons.length) {
    falsePool.push({ attr: 'season', op: 'eq', value: otherSeasons[rngInt(rng, 0, otherSeasons.length - 1)] });
  }
  if (refFact.rank >= 2) falsePool.push({ attr: 'rank', op: 'lte', value: refFact.rank - 1 });
  const falseClaim = shuffle(rng, falsePool).find(
    (c) => !liarClaimHolds(c, refFact) && !seenText.has(liarClaimText(c))
  );
  if (!falseClaim) throw new BuildError('거짓말쟁이: 유효한 거짓 문장이 없다');

  // 거짓 문장을 단 항목(열쇠): 한 방에서 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshItems = candidates.filter((it) => !ctx.usedKeyItems.has(it));
  const keyItem = freshItems.length
    ? freshItems[rngInt(rng, 0, freshItems.length - 1)]
    : candidates[rngInt(rng, 0, candidates.length - 1)];

  const statements = {};
  let ti = 0;
  for (const item of candidates) {
    statements[item] = item === keyItem ? falseClaim : trueClaims[ti++];
  }

  const props = [{
    id: `p${stageN}-cards`, kind: 'list', zone: 1,
    title: '항목 카드 문장 목록',
    content: '기준 카드 하나를 두고 항목마다 카드에 한 문장씩 적어 두었다. 이 중 정확히 하나만 거짓이다.\n' +
      candidates.map((item) => renderLiarStatementLine(item, statements[item])).join('\n'),
  }];
  const refId = `p${stageN}-reference`;
  props.push({
    id: refId, kind: 'note', zone: stageN,
    title: '기준 카드 실물',
    content: renderLiarReference(refFact) + '\n이 카드와 다른 문장을 적은 항목이 열쇠다.',
  });

  const puzzle = {
    typeId: 1,
    format: 'liar',
    question: '기준 카드와 다른 문장을 적은 카드는 정확히 하나다. 그 카드가 달린 항목의 코드표 숫자를 입력하라.',
    candidates,
    statements,
    constraints: [{ prop: refId, kind: 'referenceFact', fact: refFact }],
    resolve: { kind: 'codetable', via: 'liar', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '코드표를 보기 전에, 카드 문장 중 기준 카드와 다른 것 하나를 먼저 찾아야 한다.' },
      { tier: 2, text: '기준 카드 실물의 시즌과 순위를 확인하고, 항목 카드 문장이 하나씩 참인지 대조해 보자.' },
      { tier: 3, text: `기준 카드와 다른 문장은 '${keyItem}'의 카드다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: [pool.ref(picked.fact)],
  };
}

// ── 유형 빌더: 4 모순 찾기 ────────────────────────────────────────────────
// 사실 주입: 항목마다 서로 다른 시즌의 실제 정규시즌 순위를 배정해 "장부 A"를 꾸민다(구역 1).
// 결정 정보: "장부 B" 소품(구역 N) — A와 항목이 같지만 정확히 한 항목의 기록만 다르다.

/** 장부 한 줄. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderContradictionLine(item, entry) {
  return `· ${item} — ${entry.season}년 정규시즌 ${entry.rank}위`;
}

function buildContradiction(ctx) {
  const { rng, pool, items, codeOf, stageN } = ctx;
  const standings = pool.standingsBySeason({ team: pool.team });
  if (standings.length < 4) throw new BuildError('모순 찾기: 팀 정규시즌 순위 사실이 4개 미만이다');
  const size = Math.min(5, standings.length, items.length);
  const picked = sample(rng, standings, size);
  const candidates = sample(rng, items, size);
  const rows = picked.map((s, i) => ({ item: candidates[i], season: s.season, rank: s.rank, fact: s.fact }));

  // 열쇠 항목: 한 방에서 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshRows = rows.filter((r) => !ctx.usedKeyItems.has(r.item));
  const keyPool = freshRows.length ? freshRows : rows;
  const keyRow = keyPool[rngInt(rng, 0, keyPool.length - 1)];

  const recordA = {};
  for (const r of rows) recordA[r.item] = { season: r.season, rank: r.rank };
  // 장부 B: 열쇠 항목의 순위만 다른 값으로 바꾼 사본. 나머지는 그대로.
  const wrongRanks = [];
  for (let r = 1; r <= 10; r++) if (r !== keyRow.rank) wrongRanks.push(r);
  const wrongRank = wrongRanks[rngInt(rng, 0, wrongRanks.length - 1)];
  const recordB = JSON.parse(JSON.stringify(recordA));
  recordB[keyRow.item] = { season: keyRow.season, rank: wrongRank };

  const intro = '두 장부의 항목은 같지만, 한 항목의 기록만 다르다.';
  const props = [{
    id: `p${stageN}-ledgerA`, kind: 'list', zone: 1,
    title: '장부 A',
    content: intro + '\n' + rows.map((r) => renderContradictionLine(r.item, recordA[r.item])).join('\n'),
  }];
  const bId = `p${stageN}-ledgerB`;
  props.push({
    id: bId, kind: 'list', zone: stageN,
    title: '장부 B',
    content: intro + '\n' + rows.map((r) => renderContradictionLine(r.item, recordB[r.item])).join('\n'),
  });

  const puzzle = {
    typeId: 4,
    format: 'contradiction',
    question: '두 장부에서 기록이 다른 항목은 정확히 하나다. 그 항목의 코드표 숫자를 입력하라.',
    candidates,
    recordA,
    constraints: [{ prop: bId, kind: 'recordB', entries: recordB }],
    resolve: { kind: 'codetable', via: 'contradiction', keyItem: keyRow.item },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyRow.item),
    hints: [
      { tier: 1, text: '코드표를 보기 전에, 장부 두 개를 항목별로 나란히 비교해 다른 기록 하나를 찾아야 한다.' },
      { tier: 2, text: '장부 A와 장부 B에서 같은 항목의 시즌과 순위가 모두 같은지 하나씩 대조해 보자.' },
      { tier: 3, text: `기록이 다른 항목은 '${keyRow.item}'뿐이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 6 조건 표 맞추기 ────────────────────────────────────────────
// 사실 주입: 항목마다 서로 다른 시즌의 실제 기록 카드가 봉투에 들어 있다(구역 1에는
// 봉투 목록과 기록 카드 목록이 따로 놓여 있고 어느 봉투에 어느 카드인지는 모른다).
// 결정 정보: 배정 단서 메모들(구역 1..N) — 대상 시즌 카드가 든 봉투가 하나로 확정되어야 한다.

/** 배정 단서 한 줄. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderGridmatchClue(c) {
  if (c.kind === 'pair') return `${c.item}의 봉투에는 ${c.season}년 기록 카드가 들어 있다.`;
  if (c.kind === 'pairNot') return `${c.item}의 봉투에는 ${c.season}년 기록 카드가 들어 있지 않다.`;
  throw new BuildError(`알 수 없는 배정 단서: ${c.kind}`);
}

function buildGridmatch(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const seasonsAll = pool.seasons();
  if (seasonsAll.length < 4) throw new BuildError('조건 표 맞추기: 시즌별 사실이 4종 미만이다');
  const size = Math.min(5, seasonsAll.length, items.length);
  const chosenSeasons = sample(rng, seasonsAll, size);
  const candidates = sample(rng, items, size);

  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => f.season === chosenSeasons[i]);
    if (!fact) throw new BuildError(`조건 표 맞추기: ${chosenSeasons[i]} 시즌 사실이 없다`);
    rows.push({ item: candidates[i], season: chosenSeasons[i], fact }); // 참 배정
  }
  const trueSeasonOf = Object.fromEntries(rows.map((r) => [r.item, r.season]));
  // 대상(찾아야 할 카드의 시즌): 한 방에서 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshRows = rows.filter((r) => !ctx.usedKeyItems.has(r.item));
  const targetPool = freshRows.length ? freshRows : rows;
  const targetRow = targetPool[rngInt(rng, 0, targetPool.length - 1)];
  const target = targetRow.season;
  const keyItem = targetRow.item;

  // 참인 단서 풀: 배정 확정 / 배정 부정
  const cluePool = [];
  for (const item of candidates) {
    cluePool.push({ kind: 'pair', item, season: trueSeasonOf[item] });
    for (const s of chosenSeasons) {
      if (s !== trueSeasonOf[item]) cluePool.push({ kind: 'pairNot', item, season: s });
    }
  }
  const satisfied = (assign, c) =>
    c.kind === 'pair' ? assign.get(c.item) === c.season : assign.get(c.item) !== c.season;
  // 배정 열거: perm[i] = candidates[i]의 시즌
  const answerSetOf = (cs) => {
    const out = new Set();
    for (const perm of permutations(chosenSeasons)) {
      const assign = new Map(candidates.map((it, i) => [it, perm[i]]));
      if (cs.every((c) => satisfied(assign, c))) out.add(candidates[perm.indexOf(target)]);
    }
    return out;
  };

  const chosen = [];
  let answers = answerSetOf(chosen);
  for (const c of shuffle(rng, cluePool)) {
    if (answers.size === 1) break;
    const next = answerSetOf([...chosen, c]);
    if (next.size < answers.size) { chosen.push(c); answers = next; }
  }
  // 안전장치: 대상 시즌의 참 배정을 직접 확정하면 반드시 하나로 확정된다.
  if (answers.size !== 1) {
    chosen.push({ kind: 'pair', item: keyItem, season: target });
    answers = answerSetOf(chosen);
  }
  if (answers.size !== 1) throw new BuildError('조건 표 맞추기: 단서만으로 배정이 하나로 확정되지 않았다');

  const zones = distributeZones(chosen, (cs) => answerSetOf(cs).size, stageN);

  const props = [
    {
      id: `p${stageN}-envelopes`, kind: 'list', zone: 1,
      title: '봉투 목록',
      content: '봉투마다 기록 카드가 한 장씩 들어 있다. 어느 봉투에 어느 카드인지는 아직 모른다.\n' +
        candidates.map((it) => `· ${it}의 봉투`).join('\n'),
    },
    {
      id: `p${stageN}-cards`, kind: 'list', zone: 1,
      title: '기록 카드 목록',
      content: '이 방에 있는 기록 카드는 다음과 같다.\n' +
        rows.map((r) => `· ${describeFact(r.fact)}`).join('\n'),
    },
  ];
  const constraints = [];
  chosen.forEach((c, i) => {
    const id = `p${stageN}-clue${i + 1}`;
    props.push({
      id, kind: 'note', zone: zones[i],
      title: `배정 메모 ${i + 1}`,
      content: renderGridmatchClue(c),
    });
    constraints.push({ prop: id, ...c });
  });

  const puzzle = {
    typeId: 6,
    format: 'gridmatch',
    question: `배정 메모를 모두 적용하면 ${target}년 기록 카드가 든 봉투가 하나로 정해진다. 그 항목의 코드표 숫자를 입력하라.`,
    candidates,
    seasons: chosenSeasons.slice().sort((a, b) => a - b),
    constraints,
    resolve: { kind: 'codetable', via: 'gridmatch', season: target, keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '봉투와 기록 카드를 짝지어야 한다. 배정 메모들이 봉투와 카드의 관계를 알려 준다.' },
      { tier: 2, text: `배정 메모를 표에 옮겨 적으며 ${target}년 카드가 들어갈 수 있는 봉투를 좁혀 보자.` },
      { tier: 3, text: `${target}년 카드가 든 봉투는 '${keyItem}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 7 초성 복원 ────────────────────────────────────────────────
// 사실 주입: 항목마다 실제 선수 이름이 적힌 선수 카드를 한 장씩 둔다(구역 1 목록).
// 결정 정보: 초성 카드(구역 N) — 초성이 일치하는 선수 카드가 목록에 하나뿐이어야 한다.

const CHOSEONG_INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

/** 한글 음절은 초성으로, 공백·숫자 등은 그대로 둔다. */
function choseongOf(text) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) out += CHOSEONG_INITIALS[Math.floor((code - 0xac00) / 588)];
    else out += ch;
  }
  return out;
}

/** 선수 카드 목록 한 줄 / 초성 카드 한 줄. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderChoseongCardLine(item, person) {
  return `· ${item} — ${person} 선수 카드`;
}
function renderChoseongHint(c) {
  return `초성 카드: ${c.text}`;
}

function buildChoseong(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = Math.min(5, items.length);
  const candidates = sample(rng, items, size);
  const isCleanName = (p) => typeof p === 'string' && /^[가-힣]{2,4}$/.test(p);

  const rows = [];
  const usedNames = new Set();
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => isCleanName(f.person) && !usedNames.has(f.person));
    if (!fact) throw new BuildError('초성 복원: 깨끗한 선수 이름 사실이 부족하다');
    usedNames.add(fact.person);
    rows.push({ item: candidates[i], person: fact.person, fact });
  }

  // 열쇠 항목: 초성이 목록에서 유일하고, 한 방에서 아직 열쇠로 쓰지 않은 항목을 우선한다.
  const patternOf = (r) => choseongOf(r.person);
  const uniqueRows = rows.filter((r) => rows.filter((x) => patternOf(x) === patternOf(r)).length === 1);
  if (!uniqueRows.length) throw new BuildError('초성 복원: 초성이 유일한 선수 카드가 없다');
  const freshRows = uniqueRows.filter((r) => !ctx.usedKeyItems.has(r.item));
  const keyPool = freshRows.length ? freshRows : uniqueRows;
  const keyRow = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  const pattern = patternOf(keyRow);

  const props = [{
    id: `p${stageN}-persons`, kind: 'list', zone: 1,
    title: '선수 카드 목록',
    content: '항목마다 선수 카드가 한 장씩 놓여 있다.\n' +
      rows.map((r) => renderChoseongCardLine(r.item, r.person)).join('\n'),
  }];
  const hintId = `p${stageN}-choseong`;
  props.push({
    id: hintId, kind: 'note', zone: stageN,
    title: '초성 카드',
    content: renderChoseongHint({ text: pattern }) + '\n이 초성으로 읽히는 선수 카드를 가진 항목이 열쇠다.',
  });

  const puzzle = {
    typeId: 7,
    format: 'choseong',
    question: '초성 카드와 초성이 일치하는 선수 카드는 목록에 하나뿐이다. 그 항목의 코드표 숫자를 입력하라.',
    candidates,
    personCards: Object.fromEntries(rows.map((r) => [r.item, r.person])),
    constraints: [{ prop: hintId, kind: 'choseongMatch', text: pattern }],
    resolve: { kind: 'codetable', via: 'choseong', keyItem: keyRow.item },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyRow.item),
    hints: [
      { tier: 1, text: '선수 카드의 이름을 받침 없이 초성만 펼쳐 보는 것이 시작이다.' },
      { tier: 2, text: '각 항목의 선수 이름에서 초성만 모아 초성 카드와 하나씩 견줘 보자.' },
      { tier: 3, text: `초성이 일치하는 선수는 '${keyRow.person}'이고 그 카드를 가진 항목은 '${keyRow.item}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 9 첫소리 모으기 ────────────────────────────────────────────
// 사실 주입: 실제 선수 이름들이 적힌 선수 카드 목록(구역 1, 순서 고정).
// 결정 정보: 규칙 카드(구역 N) — 목록 순서대로 첫 소리를 모으면 어떤 물건 이름의 초성이 된다.
// 이름의 첫 소리로 항목 명사의 초성을 철자할 수 있어야 하므로, 사실 풀에 해당 초성의
// 선수 이름이 없는 명사(예: ㅌ/ㅋ으로 시작하는 글자가 필요한 명사)는 열쇠에서 제외한다.

/** 선수 카드 목록 한 줄 / 규칙 카드 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderFirstSoundsNameLine(index, person) {
  return `· ${index + 1}. ${person}`;
}
function renderFirstSoundsRule() {
  return '선수 카드 목록 순서대로 이름의 첫 소리(초성 한 글자)를 모아라. 완성되는 소리와 초성이 같은 물건이 열쇠다.';
}

function buildFirstSounds(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const candidates = items.slice(); // 방의 6개 항목 전부가 후보
  const isCleanName = (p) => typeof p === 'string' && /^[가-힣]{2,4}$/.test(p);
  const nounOf = (item) => String(item).split(' ').pop();
  const nounChoOf = (item) => choseongOf(nounOf(item));

  // 해당 초성의 쓸 수 있는 선수 이름 수(중복 사용 불가)를 미리 센다.
  const personsByInitial = new Map();
  for (const f of pool.facts) {
    if (!isCleanName(f.person)) continue;
    const ini = choseongOf(f.person).charAt(0);
    if (!personsByInitial.has(ini)) personsByInitial.set(ini, new Set());
    personsByInitial.get(ini).add(f.person);
  }
  const spellable = (ncho) => {
    const need = {};
    for (const ch of ncho) need[ch] = (need[ch] || 0) + 1;
    return Object.entries(need).every(([ch, n]) => (personsByInitial.get(ch) || new Set()).size >= n);
  };

  // 열쇠 후보: 명사 초성이 방 안에서 유일하고 철자 가능한 항목. 미사용 열쇠 우선.
  const feasible = candidates.filter((it) => {
    const ncho = nounChoOf(it);
    return spellable(ncho) && candidates.filter((x) => nounChoOf(x) === ncho).length === 1;
  });
  if (!feasible.length) throw new BuildError('첫소리 모으기: 철자 가능하고 유일한 명사가 없다');
  const freshItems = feasible.filter((it) => !ctx.usedKeyItems.has(it));
  const keyPool = freshItems.length ? freshItems : feasible;
  const keyItem = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  const sounds = nounChoOf(keyItem);

  // 각 초성에 맞는 선수 이름을 순서대로 배정한다.
  const nameList = [];
  const usedNames = new Set();
  const nameFacts = [];
  for (const ch of sounds) {
    const fact = takeFact((f) =>
      isCleanName(f.person) && !usedNames.has(f.person) && choseongOf(f.person).charAt(0) === ch);
    if (!fact) throw new BuildError(`첫소리 모으기: 초성 ${ch}의 선수 이름이 부족하다`);
    usedNames.add(fact.person);
    nameList.push(fact.person);
    nameFacts.push(fact);
  }

  const props = [{
    id: `p${stageN}-names`, kind: 'list', zone: 1,
    title: '선수 카드 목록',
    content: '선수 카드가 다음 순서로 꽂혀 있다.\n' +
      nameList.map((p, i) => renderFirstSoundsNameLine(i, p)).join('\n'),
  }];
  const ruleId = `p${stageN}-rule`;
  props.push({
    id: ruleId, kind: 'rule', zone: stageN,
    title: '규칙 카드',
    content: renderFirstSoundsRule(),
  });

  const puzzle = {
    typeId: 9,
    format: 'firstsounds',
    question: '선수 카드 목록의 첫 소리를 순서대로 모으면 어떤 물건 이름의 초성이 된다. 그 물건의 코드표 숫자를 입력하라.',
    candidates,
    nameList,
    constraints: [{ prop: ruleId, kind: 'firstSounds', names: nameList }],
    resolve: { kind: 'codetable', via: 'firstsounds', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '선수 이름 전체가 아니라 맨 앞 글자의 소리만 필요하다.' },
      { tier: 2, text: '목록에 적힌 순서대로 각 이름의 첫 소리를 모으면 어떤 물건 이름의 초성과 같아진다.' },
      { tier: 3, text: `모은 소리는 '${sounds}'이고 이 초성의 물건은 '${keyItem}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: nameFacts.map((f) => pool.ref(f)),
  };
}

// ── 유형 빌더: 10 한자 숫자 읽기 ───────────────────────────────────────────
// 사실 주입: 항목마다 서로 다른 시즌의 실제 순위 기록 카드(구역 1) — 순위는 한자 숫자로 적혀 있다.
// 결정 정보: 읽기 규칙 카드(구역 N) — 한자 숫자를 아라비아 숫자로 바꿔 더하고 순번을 정한다.

const HANJA_DIGITS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']; // 1..10

function hanjaDigit(n) {
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new BuildError(`한자 숫자로 쓸 수 없는 값: ${n}`);
  return HANJA_DIGITS[n - 1];
}

/** 기록 카드 한 줄 / 읽기 규칙 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderHanjaCardLine(index, item, entry) {
  return `· ${index + 1}. ${item} — ${entry.season}년 정규시즌 第${hanjaDigit(entry.rank)}位`;
}
function renderHanjaRule() {
  return '각 기록 카드의 한자 숫자(一=1, 二=2, …, 十=10)를 아라비아 숫자로 바꿔 모두 더해라. ' +
    '합계에서 1을 뺀 값을 카드 수로 나눈 나머지에 1을 더한 순번의 항목 코드가 열쇠다.';
}

function buildHanja(ctx) {
  const { rng, pool, items, codeOf, stageN } = ctx;
  const standings = pool.standingsBySeason({ team: pool.team });
  if (standings.length < 4) throw new BuildError('한자 숫자 읽기: 팀 정규시즌 순위 사실이 4개 미만이다');
  const size = Math.min(5, standings.length, items.length);
  const picked = sample(rng, standings, size);
  const sum = picked.reduce((acc, s) => acc + s.rank, 0);
  const k = ((sum - 1) % size) + 1; // 규칙이 가리키는 순번

  // 목록 순서: k번째에는 한 방에서 아직 열쇠로 쓰지 않은 항목을 놓는다(정답 코드 겹침 방지).
  const chosen = sample(rng, items, size);
  const freshItems = chosen.filter((it) => !ctx.usedKeyItems.has(it));
  const keyItem = freshItems.length
    ? freshItems[rngInt(rng, 0, freshItems.length - 1)]
    : chosen[rngInt(rng, 0, chosen.length - 1)];
  const list = chosen.filter((it) => it !== keyItem);
  list.splice(k - 1, 0, keyItem); // keyItem이 k번째가 되도록 배열
  const rows = list.map((item, i) => ({ item, season: picked[i].season, rank: picked[i].rank, fact: picked[i].fact }));
  const cards = Object.fromEntries(rows.map((r) => [r.item, { season: r.season, rank: r.rank }]));

  const props = [{
    id: `p${stageN}-cards`, kind: 'list', zone: 1,
    title: '기록 카드 목록',
    content: '기록 카드가 다음 순서로 꽂혀 있다. 순위는 한자로 적혀 있다.\n' +
      rows.map((r, i) => renderHanjaCardLine(i, r.item, cards[r.item])).join('\n'),
  }];
  const ruleId = `p${stageN}-rule`;
  props.push({
    id: ruleId, kind: 'rule', zone: stageN,
    title: '읽기 규칙 카드',
    content: renderHanjaRule(),
  });

  const puzzle = {
    typeId: 10,
    format: 'hanja',
    question: '읽기 규칙대로 한자 숫자를 풀어 순번을 정하고, 그 순번 항목의 코드표 숫자를 입력하라.',
    list,
    cards,
    constraints: [{ prop: ruleId, kind: 'hanjaRule' }],
    resolve: { kind: 'codetable', via: 'hanja', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '한자 숫자를 그대로 코드로 쓰는 것이 아니다. 먼저 아라비아 숫자로 바꿔야 한다.' },
      { tier: 2, text: '각 카드의 한자 숫자를 바꿔 모두 더하고, 읽기 규칙의 계산대로 순번을 구해 보자.' },
      { tier: 3, text: `순위 합계는 ${sum}이고 규칙이 가리키는 순번은 ${k}번, 즉 '${keyItem}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 13 치환 암호 ───────────────────────────────────────────────
// 사실 주입: 아이콘 ↔ 숫자 일대일 대응표(구역 1) — 각 숫자는 실제 순위 기록의 끝자리로 제시된다.
// 결정 정보: 암호문 쪽지(구역 N) — 아이콘 세 개를 숫자로 풀면 코드표의 한 값과 같아진다.

const CIPHER_ICONS = ['⚾', '🏆', '🧢', '🎯', '🎫', '📣', '🧤', '🥎', '📯', '🏟'];

/** 대응표 한 줄 / 암호문 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderCipherMapLine(icon, entry) {
  const team = entry.team ? `${TEAM_NAMES[entry.team] ?? entry.team} ` : '';
  return `· ${icon} — ${entry.season}년 ${team}정규시즌 순위의 끝자리와 같은 수`;
}
function renderCipherText(icons) {
  return `암호문: ${icons.join(' ')}`;
}

function buildSubstitution(ctx) {
  const { rng, pool, items, codeOf, stageN } = ctx;
  // 리그 전체의 순위 기록(팀·시즌별)에서 끝자리 숫자를 가져온다 — 한 팀 기록만으로는 자리수가 모자랄 수 있다.
  const allStandings = pool.facts.filter((f) => f.kind === 'standing' && Number.isInteger(f.season));
  if (allStandings.length < 4) throw new BuildError('치환 암호: 정규시즌 순위 사실이 4개 미만이다');
  const candidates = items.slice();

  // 숫자(순위의 끝자리) → 그 숫자를 보여 줄 수 있는 사실들
  const factsByDigit = new Map();
  for (const f of allStandings) {
    const rank = parseInt(String(f.value).trim(), 10);
    if (!Number.isInteger(rank)) continue;
    const d = rank % 10;
    if (!factsByDigit.has(d)) factsByDigit.set(d, []);
    factsByDigit.get(d).push(f);
  }

  // 열쇠 항목: 아직 열쇠로 쓰지 않은 항목 중 코드의 모든 숫자를 사실로 보여 줄 수 있는 것.
  const codeDigitsOf = (it) => codeOf(it).split('').map((ch) => parseInt(ch, 10));
  const feasible = candidates.filter((it) => codeDigitsOf(it).every((d) => factsByDigit.has(d)));
  if (!feasible.length) throw new BuildError('치환 암호: 코드 숫자를 모두 사실로 보여 줄 수 있는 항목이 없다');
  const freshItems = feasible.filter((it) => !ctx.usedKeyItems.has(it));
  const keyPool = freshItems.length ? freshItems : feasible;
  const keyItem = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  const codeDigits = codeDigitsOf(keyItem);

  // 암호문에 필요한 숫자마다 아이콘 하나씩(일대일 대응, 암호문에 없는 숫자는 만들지 않는다)
  const distinctDigits = [...new Set(codeDigits)];
  const icons = sample(rng, CIPHER_ICONS, distinctDigits.length);
  const iconOfDigit = {};
  distinctDigits.forEach((d, i) => { iconOfDigit[d] = icons[i]; });
  const cipherIcons = codeDigits.map((d) => iconOfDigit[d]);

  // 대응표: 아이콘별로 그 끝자리를 가진 실제 순위 기록 하나(사실 id 기준 중복 금지)
  const mapping = {};
  const usedFactIds = new Set();
  const mapFacts = [];
  for (const d of distinctDigits) {
    const options = factsByDigit.get(d).filter((f) => !usedFactIds.has(f.id));
    const pick = options.length ? options[rngInt(rng, 0, options.length - 1)] : null;
    if (!pick) throw new BuildError(`치환 암호: 끝자리 ${d}를 보여 줄 겹치지 않는 기록이 없다`);
    usedFactIds.add(pick.id);
    mapping[iconOfDigit[d]] = { digit: d, season: pick.season, team: pick.team ?? null };
    mapFacts.push(pick);
  }

  const props = [{
    id: `p${stageN}-cipherkey`, kind: 'list', zone: 1,
    title: '아이콘 대응표',
    content: '아이콘과 숫자는 일대일로 대응한다.\n' +
      Object.keys(mapping).map((icon) => renderCipherMapLine(icon, mapping[icon])).join('\n'),
  }];
  const noteId = `p${stageN}-cipher`;
  props.push({
    id: noteId, kind: 'note', zone: stageN,
    title: '암호문 쪽지',
    content: renderCipherText(cipherIcons) + '\n대응표로 풀어 나온 세 자리 수와 코드표 숫자가 같은 항목이 열쇠다.',
  });

  const puzzle = {
    typeId: 13,
    format: 'substitution',
    question: '암호문의 아이콘을 대응표로 숫자로 풀어라. 풀이한 세 자리 수와 같은 코드표 숫자를 가진 항목의 코드를 입력하라.',
    candidates,
    mapping,
    itemCodes: Object.fromEntries(candidates.map((it) => [it, codeOf(it)])),
    constraints: [{ prop: noteId, kind: 'cipherText', icons: cipherIcons }],
    resolve: { kind: 'codetable', via: 'substitution', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '아이콘이 곧 숫자는 아니다. 대응표에서 각 아이콘이 가리키는 수를 먼저 찾아야 한다.' },
      { tier: 2, text: '대응표의 순위 기록 끝자리를 읽어 암호문의 아이콘을 차례로 숫자로 바꿔 보자.' },
      { tier: 3, text: `암호문은 ${codeDigits.join('')}로 풀리고 코드표에서 그 숫자를 가진 항목은 '${keyItem}'이다. 그 숫자를 입력하자.` },
    ],
    factsUsed: mapFacts.map((f) => pool.ref(f)),
  };
}

// ── 유형 빌더: 14 좌표 읽기 ───────────────────────────────────────────────
// 사실 주입: 행 표지는 실제 시즌의 순위 기록(구역 1 표의 행 제목).
// 결정 정보: 좌표 카드(구역 N) — 지정한 행·열의 칸에 적힌 항목이 열쇠다.

const COORD_COLS = ['가', '나', '다'];

/** 표 행 한 줄 / 좌표 카드 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderCoordinateRow(season, cells, cols) {
  return `${season}년 행: ` + cells.map((item, i) => `${cols[i]}열 ${item}`).join(' · ');
}
function renderCoordinateClue(c) {
  return `${c.season}년 행, ${c.col}열을 읽어라.`;
}

function buildCoordinate(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const seasons = pool.seasons();
  if (seasons.length < 2) throw new BuildError('좌표 읽기: 시즌별 사실이 2종 미만이다');
  const candidates = items.slice(); // 방의 6개 항목 = 2행 × 3열
  const rowSeasons = sample(rng, seasons, 2);
  const cols = COORD_COLS.slice(0, Math.ceil(candidates.length / 2));
  const cells = shuffle(rng, candidates);
  const grid = {};
  rowSeasons.forEach((season, r) => {
    grid[season] = cells.slice(r * cols.length, (r + 1) * cols.length);
  });
  const rowFacts = [];
  for (const season of rowSeasons) {
    const fact = takeFact((f) => f.season === season);
    if (!fact) throw new BuildError(`좌표 읽기: ${season} 시즌 사실이 없다`);
    rowFacts.push(fact);
  }

  // 열쇠 항목: 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshItems = candidates.filter((it) => !ctx.usedKeyItems.has(it));
  const keyPool = freshItems.length ? freshItems : candidates;
  const keyItem = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  const keyRowSeason = rowSeasons.find((s) => grid[s].includes(keyItem));
  const keyCol = cols[grid[keyRowSeason].indexOf(keyItem)];

  const props = [{
    id: `p${stageN}-grid`, kind: 'list', zone: 1,
    title: '진열 표',
    content: '항목들이 다음 표에 놓여 있다.\n' +
      rowSeasons.map((s) => renderCoordinateRow(s, grid[s], cols)).join('\n'),
  }];
  const clueId = `p${stageN}-coordinate`;
  props.push({
    id: clueId, kind: 'note', zone: stageN,
    title: '좌표 카드',
    content: renderCoordinateClue({ season: keyRowSeason, col: keyCol }) + ' 그 칸에 적힌 항목의 코드표 숫자가 열쇠다.',
  });

  const puzzle = {
    typeId: 14,
    format: 'coordinate',
    question: '좌표 카드가 가리키는 칸을 표에서 읽고, 그 항목의 코드표 숫자를 입력하라.',
    candidates,
    cols,
    grid,
    constraints: [{ prop: clueId, kind: 'coordinate', season: keyRowSeason, col: keyCol }],
    resolve: { kind: 'codetable', via: 'coordinate', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '표의 행과 열을 찾는 것이 먼저다. 행은 연도, 열은 글자로 되어 있다.' },
      { tier: 2, text: '좌표 카드의 연도 행과 글자 열이 만나는 칸을 표에서 읽어 보자.' },
      { tier: 3, text: `그 칸에는 '${keyItem}'이 있다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rowFacts.map((f) => pool.ref(f)),
  };
}

// ── 유형 빌더: 15 재배열 규칙 ─────────────────────────────────────────────
// 사실 주입: 자리표(구역 1) — 항목들이 순위 끝자리 오름차순으로 놓여 있고, 각 자리의 숫자는 실제 기록.
// 결정 정보: 재배열 규칙 카드(구역 N) — 규칙을 한 번 적용한 뒤 지정된 번째의 항목이 열쇠.

const REARRANGE_RULES = {
  reverse: {
    desc: '순서를 통째로 뒤집는다',
    apply: (arr) => arr.slice().reverse(),
  },
  'swap-halves': {
    desc: '앞쪽 절반과 뒤쪽 절반의 자리를 통째로 바꾼다',
    apply: (arr) => {
      const half = Math.floor(arr.length / 2);
      return arr.slice(arr.length - half).concat(arr.slice(0, arr.length - half));
    },
  },
  'odds-first': {
    desc: '홀수 번째 항목들을 앞으로, 짝수 번째 항목들을 뒤로 옮긴다(상대 순서 유지)',
    apply: (arr) => arr.filter((_, i) => i % 2 === 0).concat(arr.filter((_, i) => i % 2 === 1)),
  },
  'evens-first': {
    desc: '짝수 번째 항목들을 앞으로, 홀수 번째 항목들을 뒤로 옮긴다(상대 순서 유지)',
    apply: (arr) => arr.filter((_, i) => i % 2 === 1).concat(arr.filter((_, i) => i % 2 === 0)),
  },
};

/** 자리표 한 줄 / 규칙 카드 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderRearrangeRow(pos, digit, fact, item) {
  const team = fact.team ? `${TEAM_NAMES[fact.team] ?? fact.team} ` : '';
  return `${pos}번 자리: ${item} — 끝자리 ${digit}(${fact.season}년 ${team}정규시즌 순위)`;
}
function renderRearrangeRule({ rule, target }) {
  return `재배열 규칙: ${REARRANGE_RULES[rule].desc}. 규칙을 한 번 적용한 뒤 ${target}번째 항목의 코드표 숫자가 열쇠다.`;
}

function buildRearrange(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = items.length; // 방의 6개 항목 전부를 자리표에 놓는다
  // 끝자리가 서로 다른 실제 순위 기록 6개로 초기 자리를 정한다
  const usedDigits = new Set();
  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => {
      if (f.kind !== 'standing' || !Number.isInteger(f.season)) return false;
      const rank = parseInt(String(f.value).trim(), 10);
      return Number.isInteger(rank) && !usedDigits.has(rank % 10);
    });
    if (!fact) throw new BuildError('재배열 규칙: 끝자리가 겹치지 않는 순위 기록이 부족하다');
    const rank = parseInt(String(fact.value).trim(), 10);
    usedDigits.add(rank % 10);
    rows.push({ fact, digit: rank % 10 });
  }
  rows.sort((a, b) => a.digit - b.digit);
  const initialOrder = shuffle(rng, items.slice()); // 항목을 오름차순 자리에 무작위 배치

  const ruleIds = Object.keys(REARRANGE_RULES);
  const rule = ruleIds[rngInt(rng, 0, ruleIds.length - 1)];
  const permuted = REARRANGE_RULES[rule].apply(initialOrder);

  // 열쇠 항목: 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshItems = permuted.filter((it) => !ctx.usedKeyItems.has(it));
  const keyPool = freshItems.length ? freshItems : permuted;
  const keyItem = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  const target = permuted.indexOf(keyItem) + 1;

  const props = [{
    id: `p${stageN}-slots`, kind: 'list', zone: 1,
    title: '자리표',
    content: '항목들이 기록의 끝자리 오름차순으로 놓여 있다.\n' +
      rows.map((r, i) => renderRearrangeRow(i + 1, r.digit, r.fact, initialOrder[i])).join('\n'),
  }];
  const ruleId = `p${stageN}-rearrange`;
  props.push({
    id: ruleId, kind: 'rule', zone: stageN,
    title: '재배열 규칙 카드',
    content: renderRearrangeRule({ rule, target }),
  });

  const puzzle = {
    typeId: 15,
    format: 'rearrange',
    question: '자리표를 규칙대로 재배열한 뒤, 규칙 카드가 가리키는 번째 항목의 코드표 숫자를 입력하라.',
    candidates: items.slice(),
    initialOrder,
    constraints: [{ prop: ruleId, kind: 'rearrange', rule, target }],
    resolve: { kind: 'codetable', via: 'rearrange', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '자리표의 현재 순서를 그대로 쓰는 것이 아니다. 규칙 카드의 재배열을 먼저 적용해야 한다.' },
      { tier: 2, text: '규칙을 한 번 적용해 새 순서를 종이에 적어 보자. 그 다음 몇 번째인지는 규칙 카드가 알려 준다.' },
      { tier: 3, text: `재배열하면 ${target}번째는 '${keyItem}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 17 불일치 찾기 ─────────────────────────────────────────────
// 사실 주입: 두 명단(구역 1) — 같은 자리 번호·같은 기록 끝자리, 한 자리만 항목이 다르다.
// 결정 정보: 쪽지(구역 N) — 다른 자리에서 어느 쪽 명단을 읽을지 가리킨다.

/** 명단 한 줄 / 쪽지 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderMismatchRow(side, pos, digit, fact, item) {
  const team = fact.team ? `${TEAM_NAMES[fact.team] ?? fact.team} ` : '';
  return `${side} 명단 ${pos}번 자리(끝자리 ${digit}, ${fact.season}년 ${team}정규시즌 순위): ${item}`;
}
function renderMismatchClue({ side }) {
  return `두 명단을 같은 자리끼리 견주면 한 자리만 다르다. 그 자리의 ${side} 명단 항목의 코드표 숫자가 열쇠다.`;
}

function buildMismatch(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = items.length; // 6개 항목
  // 자리별로 끝자리가 겹치지 않는 실제 순위 기록
  const usedDigits = new Set();
  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => {
      if (f.kind !== 'standing' || !Number.isInteger(f.season)) return false;
      const rank = parseInt(String(f.value).trim(), 10);
      return Number.isInteger(rank) && !usedDigits.has(rank % 10);
    });
    if (!fact) throw new BuildError('불일치 찾기: 끝자리가 겹치지 않는 순위 기록이 부족하다');
    const rank = parseInt(String(fact.value).trim(), 10);
    usedDigits.add(rank % 10);
    rows.push({ fact, digit: rank % 10 });
  }

  const listA = shuffle(rng, items.slice());
  // 열쇠 항목: 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshItems = listA.filter((it) => !ctx.usedKeyItems.has(it));
  const keyPool = freshItems.length ? freshItems : listA;
  const keyItem = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  // 다른 자리는 하나뿐: B는 그 자리에서만 열쇠 항목으로 바뀐다(열쇠 항목이 두 번 보임)
  const listB = listA.slice();
  let diffPos;
  do {
    diffPos = rngInt(rng, 0, size - 1);
  } while (listA[diffPos] === keyItem);
  listB[diffPos] = keyItem;
  const side = rng() < 0.5 ? 'A' : 'B';
  const answerItem = side === 'B' ? keyItem : listA[diffPos];

  const props = [];
  for (const [sideName, list] of [['A', listA], ['B', listB]]) {
    props.push({
      id: `p${stageN}-list${sideName}`, kind: 'list', zone: 1,
      title: `${sideName} 명단`,
      content: rows.map((r, i) => renderMismatchRow(sideName, i + 1, r.digit, r.fact, list[i])).join('\n'),
    });
  }
  const clueId = `p${stageN}-mismatch`;
  props.push({
    id: clueId, kind: 'note', zone: stageN,
    title: '쪽지',
    content: renderMismatchClue({ side }),
  });

  const puzzle = {
    typeId: 17,
    format: 'mismatch',
    question: '두 명단에서 서로 다른 한 자리를 찾아, 쪽지가 가리키는 쪽 항목의 코드표 숫자를 입력하라.',
    candidates: items.slice(),
    listA,
    listB,
    slots: rows.map((r) => ({ digit: r.digit, season: r.fact.season, team: r.fact.team || null })),
    constraints: [{ prop: clueId, kind: 'mismatch', side }],
    resolve: { kind: 'codetable', via: 'mismatch', keyItem: answerItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(answerItem),
    hints: [
      { tier: 1, text: '두 명단을 따로 보지 말고, 같은 자리 번호끼리 견주어 보자.' },
      { tier: 2, text: '다른 자리는 정확히 하나다. 그 자리를 찾은 뒤 쪽지가 가리키는 쪽 명단을 읽자.' },
      { tier: 3, text: `다른 자리는 ${diffPos + 1}번 자리이고, ${side} 명단에는 '${answerItem}'이 있다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 18 세기 ───────────────────────────────────────────────────
// 사실 주입: 진열대 목록(구역 1) — 자리마다 실제 기록 끝자리를 달고, 항목에 빨간/파란 꼬리표.
// 결정 정보: 쪽지(구역 N) — 셀 꼬리표 색을 가리킨다. 개수 = 목록에서 읽을 번째.

/** 진열대 한 줄 / 쪽지 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderCountTagsRow(pos, digit, fact, item, tag) {
  const team = fact.team ? `${TEAM_NAMES[fact.team] ?? fact.team} ` : '';
  return `${pos}번 자리(끝자리 ${digit}, ${fact.season}년 ${team}정규시즌 순위): ${item} — ${tag} 꼬리표`;
}
function renderCountTagsClue({ color }) {
  return `${color} 꼬리표가 붙은 항목의 개수를 세어라. 그 개수가 가리키는 번째 자리(위에서부터) 항목의 코드표 숫자가 열쇠다.`;
}

function buildCountTags(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = items.length; // 6개 항목
  // 자리별로 끝자리가 겹치지 않는 실제 순위 기록
  const usedDigits = new Set();
  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => {
      if (f.kind !== 'standing' || !Number.isInteger(f.season)) return false;
      const rank = parseInt(String(f.value).trim(), 10);
      return Number.isInteger(rank) && !usedDigits.has(rank % 10);
    });
    if (!fact) throw new BuildError('세기: 끝자리가 겹치지 않는 순위 기록이 부족하다');
    const rank = parseInt(String(fact.value).trim(), 10);
    usedDigits.add(rank % 10);
    rows.push({ fact, digit: rank % 10 });
  }

  const board = shuffle(rng, items.slice());
  // 열쇠 항목: 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshItems = board.filter((it) => !ctx.usedKeyItems.has(it));
  const keyPool = freshItems.length ? freshItems : board;
  const keyItem = keyPool[rngInt(rng, 0, keyPool.length - 1)];
  const count = board.indexOf(keyItem) + 1; // 세면 나와야 하는 개수 = 열쇠 항목의 자리 번호
  // 빨간 꼬리표를 정확히 count개 달고 나머지는 파란 꼬리표(제외 대상)
  const redSet = new Set(shuffle(rng, board.slice()).slice(0, count));
  const tags = Object.fromEntries(board.map((it) => [it, redSet.has(it) ? '빨간' : '파란']));
  const color = '빨간';

  const props = [{
    id: `p${stageN}-board`, kind: 'list', zone: 1,
    title: '진열대',
    content: '진열대에 항목들이 놓여 있다.\n' +
      rows.map((r, i) => renderCountTagsRow(i + 1, r.digit, r.fact, board[i], tags[board[i]])).join('\n'),
  }];
  const clueId = `p${stageN}-counttags`;
  props.push({
    id: clueId, kind: 'note', zone: stageN,
    title: '쪽지',
    content: renderCountTagsClue({ color }),
  });

  const puzzle = {
    typeId: 18,
    format: 'counttags',
    question: '쪽지가 가리키는 색의 꼬리표 개수를 세어, 그 번째 자리 항목의 코드표 숫자를 입력하라.',
    candidates: items.slice(),
    board,
    tags,
    slots: rows.map((r) => ({ digit: r.digit, season: r.fact.season, team: r.fact.team || null })),
    constraints: [{ prop: clueId, kind: 'counttags', color }],
    resolve: { kind: 'codetable', via: 'counttags', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '모든 항목이 대상은 아니다. 쪽지가 가리키는 색의 꼬리표만 세어야 한다.' },
      { tier: 2, text: '세어 나온 개수는 그 자체가 답이 아니라, 진열대에서 읽을 자리 번호다.' },
      { tier: 3, text: `빨간 꼬리표는 ${count}개이고 ${count}번 자리에는 '${keyItem}'이 있다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 16 뒤집기·거울·겹치기 ─────────────────────────────────────
// 사실 주입: 유리판(구역 1) — 자리마다 실제 기록 끝자리를 달고, 항목 이름이 조작된 글자로 적혀 있다.
// 결정 정보: 규칙 카드(구역 N) — 조작 방식과 읽을 자리(끝자리)를 가리킨다.

// 두 조작 모두 스스로가 역연산(involution)이다.
const MIRROR_TRANSFORMS = {
  mirror: {
    desc: '글자를 거꾸로 뒤집어 놓았다(거울에 비추듯 읽어라)',
    apply: (s) => [...s].reverse().join(''),
  },
  'swap-ends': {
    desc: '첫 글자와 끝 글자를 맞바꿔 놓았다(다시 맞바꿔 읽어라)',
    apply: (s) => {
      const chars = [...s];
      if (chars.length < 2) return s;
      return chars[chars.length - 1] + chars.slice(1, -1).join('') + chars[0];
    },
  },
};

/** 유리판 한 줄 / 규칙 카드 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderMirrorRow(digit, fact, transformed) {
  const team = fact.team ? `${TEAM_NAMES[fact.team] ?? fact.team} ` : '';
  return `끝자리 ${digit}(${fact.season}년 ${team}정규시즌 순위) 자리의 유리판 글자: ${transformed}`;
}
function renderMirrorClue({ transform, digit }) {
  return `유리판 글자는 조작되어 있다: ${MIRROR_TRANSFORMS[transform].desc} 끝자리가 ${digit}인 자리의 글자를 원래대로 읽으면 항목 이름이 된다. 그 항목의 코드표 숫자가 열쇠다.`;
}

function buildMirror(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = items.length; // 6개 항목
  // 자리별로 끝자리가 겹치지 않는 실제 순위 기록
  const usedDigits = new Set();
  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => {
      if (f.kind !== 'standing' || !Number.isInteger(f.season)) return false;
      const rank = parseInt(String(f.value).trim(), 10);
      return Number.isInteger(rank) && !usedDigits.has(rank % 10);
    });
    if (!fact) throw new BuildError('뒤집기·거울·겹치기: 끝자리가 겹치지 않는 순위 기록이 부족하다');
    const rank = parseInt(String(fact.value).trim(), 10);
    usedDigits.add(rank % 10);
    rows.push({ fact, digit: rank % 10 });
  }

  const board = shuffle(rng, items.slice());
  // 열쇠 항목: 아직 열쇠로 쓰지 않은 항목을 우선한다(정답 코드 겹침 방지).
  const freshItems = board.filter((it) => !ctx.usedKeyItems.has(it));
  const keyPool = freshItems.length ? freshItems : board;
  const keyItem = keyPool[rngInt(rng, 0, keyPool.length - 1)];

  // 조작 방식: 변환 뒤에도 다른 항목의 실제 이름과 충돌하지 않는 것을 고른다
  const transformIds = shuffle(rng, Object.keys(MIRROR_TRANSFORMS));
  let transform = null;
  let entries = null;
  for (const id of transformIds) {
    const t = MIRROR_TRANSFORMS[id];
    const mapped = board.map((it) => t.apply(it));
    const collide = mapped.some((m, i) => items.some((it, j) => j !== i && it === m));
    const dup = new Set(mapped).size !== mapped.length;
    if (!collide && !dup) { transform = id; entries = mapped; break; }
  }
  if (!transform) throw new BuildError('뒤집기·거울·겹치기: 충돌 없는 조작 방식이 없다');

  const keyIdx = board.indexOf(keyItem);
  const keyDigit = rows[keyIdx].digit;

  const props = [{
    id: `p${stageN}-glass`, kind: 'list', zone: 1,
    title: '유리판',
    content: '유리판에 글자가 적혀 있다.\n' +
      rows.map((r, i) => renderMirrorRow(r.digit, r.fact, entries[i])).join('\n'),
  }];
  const clueId = `p${stageN}-mirror`;
  props.push({
    id: clueId, kind: 'rule', zone: stageN,
    title: '읽기 규칙 카드',
    content: renderMirrorClue({ transform, digit: keyDigit }),
  });

  const puzzle = {
    typeId: 16,
    format: 'mirror',
    question: '규칙 카드대로 유리판 글자를 원래대로 읽어, 그 항목의 코드표 숫자를 입력하라.',
    candidates: items.slice(),
    board,
    entries,
    slots: rows.map((r) => ({ digit: r.digit, season: r.fact.season, team: r.fact.team || null })),
    constraints: [{ prop: clueId, kind: 'mirror', transform, digit: keyDigit }],
    resolve: { kind: 'codetable', via: 'mirror', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '유리판의 글자는 그대로 읽는 것이 아니다. 규칙 카드의 조작 방식을 먼저 확인하자.' },
      { tier: 2, text: '규칙 카드가 가리키는 자리(끝자리)의 글자를 골라 조작을 되돌려 읽어 보자.' },
      { tier: 3, text: `끝자리 ${keyDigit} 자리의 글자를 원래대로 읽으면 '${keyItem}'이다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 20 연결 사슬 ────────────────────────────────────────────
// 사실 주입: 사슬판(구역 1) — 자리마다 실제 순위 기록이 새겨져 있고,
//   그 기록의 끝자리가 다음 자리를 가리킨다(기능 그래프).
// 결정 정보: 사슬 규칙 카드(구역 N) — 시작 자리와 따라갈 횟수를 가리킨다.
//   시작 자리·횟수를 모르면 6개 항목 모두가 후보로 남는다.

/** 사슬판 한 줄 / 규칙 카드 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderChainRow(slot, s) {
  const team = s.team ? `${TEAM_NAMES[s.team] ?? s.team} ` : '';
  return `자리 ${slot}: ${s.season}년 ${team}정규시즌 순위 ${s.rank}위`;
}
function renderChainClue({ start, steps }) {
  return `사슬 규칙: 각 자리 기록의 끝자리가 다음에 갈 자리 번호다. 자리 ${start}에서 시작해 사슬을 ${steps}번 따라가라. 도착한 자리의 항목이 열쇠다. 그 항목의 코드표 숫자가 답이다.`;
}

/** 사슬 걷기: start 자리에서 steps번 끝자리를 따라간 도착 인덱스(0-base). 끊기면 BuildError. */
function walkChain(boardSize, slots, start, steps) {
  let idx = start - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= boardSize) {
    throw new BuildError(`연결 사슬: 시작 자리 ${start}가 범위를 벗어났다`);
  }
  if (!Number.isInteger(steps) || steps < 1) {
    throw new BuildError(`연결 사슬: 따라갈 횟수 ${steps}가 올바르지 않다`);
  }
  for (let k = 0; k < steps; k++) {
    const s = slots[idx];
    if (!s || !Number.isInteger(s.digit)) {
      throw new BuildError(`연결 사슬: 자리 ${idx + 1}의 끝자리가 없다`);
    }
    if (s.digit < 1 || s.digit > boardSize) {
      throw new BuildError(`연결 사슬: 자리 ${idx + 1}의 끝자리 ${s.digit}가 자리 범위(1~${boardSize})를 벗어났다`);
    }
    idx = s.digit - 1;
  }
  return idx;
}

function buildChain(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = items.length; // 6개 항목
  const board = shuffle(rng, items.slice());

  // 자리마다 실제 정규시즌 순위 기록 하나씩. 끝자리가 자리 범위(1~size) 안인 기록을 우선해
  // 사슬이 길게 이어지게 한다(부족하면 범위 밖 기록도 쓴다).
  const isStanding = (f) => {
    if (f.kind !== 'standing' || !Number.isInteger(f.season)) return false;
    return Number.isInteger(parseInt(String(f.value).trim(), 10));
  };
  const rows = [];
  for (let i = 0; i < size; i++) {
    const inRange = (f) => {
      if (!isStanding(f)) return false;
      const d = parseInt(String(f.value).trim(), 10) % 10;
      return d >= 1 && d <= size;
    };
    const fact = takeFact(inRange) || takeFact(isStanding);
    if (!fact) throw new BuildError('연결 사슬: 순위 기록이 부족하다');
    const rank = parseInt(String(fact.value).trim(), 10);
    rows.push({ fact, rank, digit: rank % 10 });
  }
  const slots = rows.map((r) => ({ digit: r.digit, season: r.fact.season, team: r.fact.team || null, rank: r.rank }));

  // 끊기지 않고 지나간 자리를 다시 밟지 않는 (시작, 횟수) 후보를 모두 찾는다
  const options = [];
  for (let start = 1; start <= size; start++) {
    for (let steps = 1; steps <= 3; steps++) {
      let idx = start - 1;
      const visited = new Set([idx]);
      let ok = true;
      for (let k = 0; k < steps; k++) {
        const d = slots[idx].digit;
        if (d < 1 || d > size) { ok = false; break; }
        idx = d - 1;
        if (k < steps - 1) {
          if (visited.has(idx)) { ok = false; break; }
          visited.add(idx);
        }
      }
      // 도착 자리가 시작·경유 자리와 겹치면 고리이므로 제외한다
      if (ok && !visited.has(idx)) options.push({ start, steps, end: idx });
    }
  }
  if (!options.length) throw new BuildError('연결 사슬: 끊기지 않는 사슬(시작·횟수)을 만들 수 없다');

  // 열쇠 항목: 아직 열쇠로 쓰지 않은 항목에 도착하는 사슬을 우선한다(정답 코드 겹침 방지).
  const fresh = options.filter((o) => !ctx.usedKeyItems.has(board[o.end]));
  const eligible = fresh.length ? fresh : options;
  // 사슬 맛을 살려 가장 긴 것들 중에서 시드로 고른다
  const maxSteps = Math.max(...eligible.map((o) => o.steps));
  const longest = eligible.filter((o) => o.steps === maxSteps);
  const chosen = longest[rngInt(rng, 0, longest.length - 1)];
  const keyItem = board[chosen.end];

  const props = [{
    id: `p${stageN}-chainboard`, kind: 'list', zone: 1,
    title: '사슬판',
    content: '사슬판에 여섯 자리가 있고 자리마다 기록이 새겨져 있다.\n' +
      slots.map((s, i) => renderChainRow(i + 1, s)).join('\n'),
  }];
  const clueId = `p${stageN}-chainrule`;
  props.push({
    id: clueId, kind: 'rule', zone: stageN,
    title: '사슬 규칙 카드',
    content: renderChainClue(chosen),
  });

  const puzzle = {
    typeId: 20,
    format: 'chain',
    question: '규칙 카드대로 사슬판의 사슬을 따라가, 도착한 자리 항목의 코드표 숫자를 입력하라.',
    candidates: items.slice(),
    board,
    slots,
    constraints: [{ prop: clueId, kind: 'chain', start: chosen.start, steps: chosen.steps }],
    resolve: { kind: 'codetable', via: 'chain', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '사슬판의 자리들은 서로 이어져 있다. 규칙 카드에서 시작 자리와 따라갈 횟수를 확인하자.' },
      { tier: 2, text: '각 자리 기록의 끝자리가 다음 자리 번호다. 시작 자리에서 한 자리씩 따라가 보자.' },
      { tier: 3, text: `자리 ${chosen.start}에서 ${chosen.steps}번 따라가면 자리 ${chosen.end + 1}의 '${keyItem}'에 도착한다. 코드표에서 이 항목의 숫자를 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 8 이중 읽기 ──────────────────────────────────────────────
// 기획서: "사구"를 공 4개로 읽기처럼 야구 용어의 다른 뜻. 방 안 그림이 어느 뜻인지 지정.
// 사실 주입: 진열대(구역 1) — 자리마다 실제 순위 기록을 단다.
//   용어판(구역 1) — 두 가지 뜻(각각 다른 수)을 가진 용어 낙서 6줄.
// 결정 정보: 그림 카드(구역 N) — 장면 묘사가 어느 용어의 어느 뜻인지 가리킨다.
//   그림 없이는 12개 해석 모두가 후보라 순차 의존이 성립한다.

// 용어 후보: 한 용어의 두 뜻은 반드시 다른 수(1~6)를 낸다. 장면은 뜻마다 하나씩, 서로 겹치지 않는다.
const DOUBLE_READ_TERMS = [
  { term: '사구', readings: [
    { desc: '사구(四球, 볼넷)로 읽으면 공 4개', value: 4, scene: '심판이 볼넷을 선언하고 타자가 1루로 걸어가는 그림' },
    { desc: '사구(死球, 몸에 맞는 공)로 읽으면 1루로 향하는 타자 1명', value: 1, scene: '타자가 팔꿈치에 공을 맞고 주춤하는 그림' },
  ] },
  { term: '퀄리티 스타트', readings: [
    { desc: '이닝 기준으로 읽으면 6이닝 이상', value: 6, scene: '선발 투수가 6회에도 마운드를 지키는 그림' },
    { desc: '자책점 기준으로 읽으면 3점 이하', value: 3, scene: '기록지의 자책점 칸에 3이 적힌 그림' },
  ] },
  { term: '사이클링 히트', readings: [
    { desc: '야구 기록으로 읽으면 단타·2루타·3루타·홈런 4종류', value: 4, scene: '한 타자가 네 가지 안타를 순서대로 치는 그림' },
    { desc: '사이클(자전거)로 읽으면 바퀴 2개', value: 2, scene: '자전거 두 바퀴가 나란히 굴러가는 그림' },
  ] },
  { term: '배터리', readings: [
    { desc: '야구 배터리로 읽으면 투수·포수 2명', value: 2, scene: '투수와 포수가 사인을 주고받는 그림' },
    { desc: '건전지로 읽으면 스마트폰 속 배터리 1개', value: 1, scene: '스마트폰 배터리 잔량이 깜빡이는 그림' },
  ] },
  { term: '플라이', readings: [
    { desc: '뜬공으로 읽으면 아웃카운트 1개', value: 1, scene: '외야수가 뜬공을 잡아 아웃시키는 그림' },
    { desc: '파리로 읽으면 곤충 다리 6개', value: 6, scene: '파리 한 마리가 창틀을 기어다니는 그림' },
  ] },
  { term: '베이스', readings: [
    { desc: '야구 베이스로 읽으면 홈을 뺀 루 3개', value: 3, scene: '1루·2루·3루 베이스가 하얗게 놓인 그림' },
    { desc: '베이스 기타로 읽으면 줄 4개', value: 4, scene: '무대 위 베이스 기타의 줄이 진동하는 그림' },
  ] },
  { term: '코치', readings: [
    { desc: '야구 코치로 읽으면 1루·3루 코치 2명', value: 2, scene: '1루와 3루 코치 박스에 코치가 서 있는 그림' },
    { desc: '지도자로 읽으면 팀을 이끄는 사령탑 1명', value: 1, scene: '덕아웃에서 지도자가 홀로 팔짱을 끼고 있는 그림' },
  ] },
  { term: '팬', readings: [
    { desc: '선풍기로 읽으면 날개 3개', value: 3, scene: '선풍기 날개가 빙글빙글 돌아가는 그림' },
    { desc: '프라이팬으로 읽으면 손잡이 1개', value: 1, scene: '프라이팬 손잡이를 잡고 요리하는 그림' },
  ] },
];

/** 용어판 한 줄 / 진열대 한 줄 / 그림 카드 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderDoubleReadTermRow(i, t) {
  const [a, b] = t.readings;
  return `${i}번 낙서: "${t.term}" — ㄱ) ${a.desc} → ${a.value} / ㄴ) ${b.desc} → ${b.value}`;
}
function renderDoubleReadShelfRow(pos, digit, fact, item) {
  const team = fact.team ? `${TEAM_NAMES[fact.team] ?? fact.team} ` : '';
  return `${pos}번 자리(끝자리 ${digit}, ${fact.season}년 ${team}정규시즌 순위): ${item}`;
}
function renderDoubleReadClue({ scene }) {
  return `그림 카드: ${scene}. 그림이 가리키는 뜻으로 낙서를 읽어 나오는 수의 번째 자리(진열대 위에서부터) 항목의 코드표 숫자가 열쇠다.`;
}

function buildDoubleRead(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = items.length; // 6개 항목
  // 진열대: 자리별로 끝자리가 겹치지 않는 실제 순위 기록
  const usedDigits = new Set();
  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => {
      if (f.kind !== 'standing' || !Number.isInteger(f.season)) return false;
      const rank = parseInt(String(f.value).trim(), 10);
      return Number.isInteger(rank) && !usedDigits.has(rank % 10);
    });
    if (!fact) throw new BuildError('이중 읽기: 끝자리가 겹치지 않는 순위 기록이 부족하다');
    const rank = parseInt(String(fact.value).trim(), 10);
    usedDigits.add(rank % 10);
    rows.push({ fact, digit: rank % 10 });
  }

  const board = shuffle(rng, items.slice());
  const terms = sample(rng, DOUBLE_READ_TERMS, size);

  // 열쇠 후보: (용어, 뜻) 12쌍. 아직 열쇠로 쓰지 않은 항목에 이르는 쌍을 우선한다(정답 코드 겹침 방지).
  const options = [];
  for (const t of terms) {
    t.readings.forEach((r, wi) => {
      options.push({ term: t.term, reading: wi, value: r.value, scene: r.scene, keyItem: board[r.value - 1] });
    });
  }
  const fresh = options.filter((o) => !ctx.usedKeyItems.has(o.keyItem));
  const eligible = fresh.length ? fresh : options;
  const chosen = eligible[rngInt(rng, 0, eligible.length - 1)];
  const keyItem = chosen.keyItem;

  const props = [{
    id: `p${stageN}-shelf`, kind: 'list', zone: 1,
    title: '진열대',
    content: '진열대에 항목들이 놓여 있다.\n' +
      rows.map((r, i) => renderDoubleReadShelfRow(i + 1, r.digit, r.fact, board[i])).join('\n'),
  }, {
    id: `p${stageN}-terms`, kind: 'list', zone: 1,
    title: '용어판',
    content: '두 가지로 읽히는 낙서들이 붙어 있다.\n' +
      terms.map((t, i) => renderDoubleReadTermRow(i + 1, t)).join('\n'),
  }];
  const clueId = `p${stageN}-picture`;
  props.push({
    id: clueId, kind: 'rule', zone: stageN,
    title: '그림 카드',
    content: renderDoubleReadClue({ scene: chosen.scene }),
  });

  const chosenDesc = terms.find((t) => t.term === chosen.term).readings[chosen.reading].desc;
  const puzzle = {
    typeId: 8,
    format: 'doubleread',
    question: '그림 카드가 가리키는 뜻으로 낙서를 읽어, 나오는 수의 번째 진열대 항목의 코드표 숫자를 입력하라.',
    candidates: items.slice(),
    board,
    slots: rows.map((r) => ({ digit: r.digit, season: r.fact.season, team: r.fact.team || null })),
    terms,
    constraints: [{ prop: clueId, kind: 'doubleread', term: chosen.term, reading: chosen.reading }],
    resolve: { kind: 'codetable', via: 'doubleread', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '낙서는 한 가지로만 읽는 것이 아니다. 그림 카드가 어느 뜻으로 읽을지 알려 준다.' },
      { tier: 2, text: '그림 속 장면과 어울리는 낙서의 뜻을 찾아, 그 뜻 옆에 적힌 수를 확인하자.' },
      { tier: 3, text: `그림은 "${chosen.term}"의 '${chosenDesc}' 뜻을 가리킨다. ${chosen.value}번 자리의 '${keyItem}'을 코드표에서 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

// ── 유형 빌더: 19 소리 조작(텍스트 심) ──────────────────────────────────
// 기획서: 느리게 재생, 거꾸로 재생, n번째 박자. 실제 오디오는 추후 — 텍스트 심으로 구현.
// 사실 주입: 진열대(구역 1) — 자리마다 실제 순위 기록을 단다.
//   녹음기(구역 1) — 소리 대조표(소리 → 수, 판마다 새로 섞음)와 번호 매긴 박자열.
// 결정 정보: 재생 규칙 카드(구역 N) — 재생 방식과 몇 번째 박자인지 가리킨다.

const SOUND_NAMES = ['박수', '타구음', '함성', '북소리', '호각', '휘파람'];
const SOUND_MODES = {
  forward: {
    label: '정방향 재생',
    clue: (k) => `정방향으로 재생할 때 ${k}번째 박자`,
    apply: (seq) => seq.slice(),
  },
  reverse: {
    label: '거꾸로 재생',
    clue: (k) => `거꾸로 재생할 때 ${k}번째 박자`,
    apply: (seq) => seq.slice().reverse(),
  },
  slow: {
    label: '두 배로 느리게 재생',
    clue: (k) => `두 배로 느리게 재생할 때 ${k}번째 박자(느리게 하면 같은 박자가 두 번씩 들린다)`,
    apply: (seq) => seq.flatMap((s) => [s, s]),
  },
};

/** 소리 대조표 한 줄 / 박자열 / 규칙 카드 본문. 소품 본문과 검증기(PROP_TEXT)가 같은 렌더러를 쓴다. */
function renderSoundMapRow(sound, n) {
  return `${sound} → ${n}`;
}
function renderSoundSeqRow(seq) {
  return `녹음된 박자: ${seq.map((s, i) => `${i + 1}번째 ${s}`).join(' · ')}`;
}
function renderSoundOpsClue({ mode, k }) {
  return `재생 규칙: ${SOUND_MODES[mode].clue(k)}의 소리를 소리 대조표에서 찾아라. 그 수의 번째 자리(진열대 위에서부터) 항목의 코드표 숫자가 열쇠다.`;
}

function buildSoundOps(ctx) {
  const { rng, pool, items, codeOf, stageN, takeFact } = ctx;
  const size = items.length; // 6개 항목
  // 진열대: 자리별로 끝자리가 겹치지 않는 실제 순위 기록
  const usedDigits = new Set();
  const rows = [];
  for (let i = 0; i < size; i++) {
    const fact = takeFact((f) => {
      if (f.kind !== 'standing' || !Number.isInteger(f.season)) return false;
      const rank = parseInt(String(f.value).trim(), 10);
      return Number.isInteger(rank) && !usedDigits.has(rank % 10);
    });
    if (!fact) throw new BuildError('소리 조작: 끝자리가 겹치지 않는 순위 기록이 부족하다');
    const rank = parseInt(String(fact.value).trim(), 10);
    usedDigits.add(rank % 10);
    rows.push({ fact, digit: rank % 10 });
  }

  const board = shuffle(rng, items.slice());
  // 소리 대조표: 6개 소리를 1~6에 무작위로 대응한다(판마다 새로)
  const sounds = shuffle(rng, SOUND_NAMES.slice());
  const soundMap = {};
  sounds.forEach((s, i) => { soundMap[s] = i + 1; });
  // 박자열 6개(소리는 겹쳐도 된다)
  const seq = [];
  for (let i = 0; i < size; i++) seq.push(sounds[rngInt(rng, 0, sounds.length - 1)]);

  // 규칙 후보: (재생 방식, 몇 번째) — 아직 열쇠로 쓰지 않은 항목에 이르는 것을 우선한다
  const options = [];
  for (const mode of Object.keys(SOUND_MODES)) {
    const eff = SOUND_MODES[mode].apply(seq);
    for (let k = 1; k <= eff.length; k++) {
      const value = soundMap[eff[k - 1]];
      options.push({ mode, k, value, keyItem: board[value - 1] });
    }
  }
  const fresh = options.filter((o) => !ctx.usedKeyItems.has(o.keyItem));
  const eligible = fresh.length ? fresh : options;
  const chosen = eligible[rngInt(rng, 0, eligible.length - 1)];
  const keyItem = chosen.keyItem;

  const props = [{
    id: `p${stageN}-sshelf`, kind: 'list', zone: 1,
    title: '진열대',
    content: '진열대에 항목들이 놓여 있다.\n' +
      rows.map((r, i) => renderDoubleReadShelfRow(i + 1, r.digit, r.fact, board[i])).join('\n'),
  }, {
    id: `p${stageN}-recorder`, kind: 'list', zone: 1,
    title: '녹음기',
    content: '녹음기에 박자가 녹음되어 있고 옆에 소리 대조표가 붙어 있다.\n' +
      sounds.map((s) => renderSoundMapRow(s, soundMap[s])).join('\n') + '\n' +
      renderSoundSeqRow(seq),
  }];
  const clueId = `p${stageN}-playrule`;
  props.push({
    id: clueId, kind: 'rule', zone: stageN,
    title: '재생 규칙 카드',
    content: renderSoundOpsClue({ mode: chosen.mode, k: chosen.k }),
  });

  const sound = SOUND_MODES[chosen.mode].apply(seq)[chosen.k - 1];
  const puzzle = {
    typeId: 19,
    format: 'soundops',
    question: '재생 규칙 카드대로 녹음을 재생해 나오는 소리를 대조표에서 찾아, 그 수의 번째 진열대 항목의 코드표 숫자를 입력하라.',
    candidates: items.slice(),
    board,
    slots: rows.map((r) => ({ digit: r.digit, season: r.fact.season, team: r.fact.team || null })),
    seq,
    soundMap,
    constraints: [{ prop: clueId, kind: 'soundops', mode: chosen.mode, k: chosen.k }],
    resolve: { kind: 'codetable', via: 'soundops', keyItem },
  };
  return {
    props,
    puzzle,
    answer: codeOf(keyItem),
    hints: [
      { tier: 1, text: '녹음기의 박자를 그대로 세면 안 된다. 재생 규칙 카드가 재생 방식을 바꾼다.' },
      { tier: 2, text: '규칙대로 재생했을 때의 박자 순서를 적어 보고, 그 번째 박자의 소리를 소리 대조표에서 찾자.' },
      { tier: 3, text: `${SOUND_MODES[chosen.mode].label} ${chosen.k}번째 박자는 '${sound}'이고 대조표에서 ${chosen.value}이다. ${chosen.value}번 자리의 '${keyItem}'을 코드표에서 찾아 입력하자.` },
    ],
    factsUsed: rows.map((r) => pool.ref(r.fact)),
  };
}

const BUILDERS = {
  1: buildLiar, 2: buildElimination, 3: buildOrdering, 4: buildContradiction,
  5: buildCounting, 6: buildGridmatch, 7: buildChoseong, 8: buildDoubleRead, 9: buildFirstSounds,
  10: buildHanja, 12: buildLookup, 13: buildSubstitution, 14: buildCoordinate,
  15: buildRearrange, 16: buildMirror, 17: buildMismatch, 18: buildCountTags,
  19: buildSoundOps, 20: buildChain,
};

// ── 열거형 솔버 (유일성 점검기의 엔진) ──────────────────────────────────────
// stage.puzzle의 구조화된 제약만 사용한다(소품 본문 텍스트를 파싱하지 않는다).
// zoneLimit까지 보이는 구역의 소품이 전달하는 제약만 적용해 살아남은 후보 항목을 돌려준다.

function compareOp(a, op, b) {
  if (op === 'lte') return a <= b;
  if (op === 'gte') return a >= b;
  throw new BuildError(`알 수 없는 비교 연산: ${op}`);
}

function orderConstraintOk(perm, c) {
  const posOf = new Map(perm.map((it, i) => [it, i + 1]));
  switch (c.kind) {
    case 'before': return posOf.get(c.a) < posOf.get(c.b);
    case 'immediatelyBefore': return posOf.get(c.b) === posOf.get(c.a) + 1;
    case 'positionIs': return perm[c.pos - 1] === c.item;
    case 'positionNot': return perm[c.pos - 1] !== c.item;
    default: throw new BuildError(`알 수 없는 순서 제약: ${c.kind}`);
  }
}

function solveStage(stage, zoneLimit) {
  const puzzle = stage.puzzle || {};
  const zoneOf = (propId) => {
    const prop = (stage.props || []).find((p) => p && p.id === propId);
    return prop ? prop.zone : null;
  };
  const visible = (c) => {
    const z = zoneOf(c && c.prop);
    return z !== null && z <= zoneLimit;
  };
  const cs = (puzzle.constraints || []).filter(visible);
  const attrsOf = (item) => (puzzle.attributes || {})[item] || {};

  switch (puzzle.format) {
    case 'elimination': {
      let items = (puzzle.candidates || []).slice();
      for (const c of cs) {
        if (c.kind === 'attrNot') items = items.filter((it) => attrsOf(it)[c.attr] !== c.value);
        else if (c.kind === 'attrIs') items = items.filter((it) => attrsOf(it)[c.attr] === c.value);
        else throw new BuildError(`알 수 없는 소거 제약: ${c.kind}`);
      }
      return { items };
    }
    case 'ordering': {
      const items = puzzle.candidates || [];
      const pos = (puzzle.resolve && puzzle.resolve.position) || 1;
      const answers = new Set();
      let permCount = 0;
      for (const perm of permutations(items)) {
        if (cs.every((c) => orderConstraintOk(perm, c))) { permCount++; answers.add(perm[pos - 1]); }
      }
      return { items: [...answers], permCount };
    }
    case 'counting': {
      const list = puzzle.list || [];
      const ruleC = cs.find((c) => c.kind === 'rule');
      if (!ruleC) return { items: list.slice() }; // 규칙 카드 미공개 → 어떤 항목도 배제할 수 없다
      const { attr, op, value } = ruleC.rule || {};
      const k = list.filter((it) => compareOp(attrsOf(it)[attr], op, value)).length;
      if (!Number.isInteger(k) || k < 1 || k > list.length) return { items: [] };
      return { items: [list[k - 1]], count: k };
    }
    case 'lookup': {
      const idC = cs.find((c) => c.kind === 'identify');
      if (idC) return { items: [idC.item] };
      return { items: (puzzle.candidates || []).slice() }; // 안내문 미공개 → 항목 미확정
    }
    case 'liar': {
      const stmts = puzzle.statements || {};
      const refC = cs.find((c) => c.kind === 'referenceFact' && c.fact);
      if (!refC) return { items: (puzzle.candidates || []).slice() }; // 기준 카드 미공개 → 항목 미확정
      const liars = (puzzle.candidates || []).filter((it) => {
        const claim = stmts[it];
        return !claim || !liarClaimHolds(claim, refC.fact);
      });
      return { items: liars };
    }
    case 'contradiction': {
      const recordA = puzzle.recordA || {};
      const rb = cs.find((c) => c.kind === 'recordB' && c.entries);
      if (!rb) return { items: (puzzle.candidates || []).slice() }; // 장부 B 미공개 → 항목 미확정
      const diffs = (puzzle.candidates || []).filter((it) => {
        const ea = recordA[it];
        const eb = rb.entries[it];
        if (!ea || !eb) return true; // 누락도 불일치로 본다(구조 오류는 ANSWER_UNIQUE가 잡는다)
        return ea.season !== eb.season || ea.rank !== eb.rank;
      });
      return { items: diffs };
    }
    case 'gridmatch': {
      const items = puzzle.candidates || [];
      const seasons = puzzle.seasons || [];
      const target = puzzle.resolve && puzzle.resolve.season;
      if (target === undefined || items.length !== seasons.length) {
        throw new BuildError('조건 표 맞추기: resolve.season이 없거나 후보·시즌 수가 다르다');
      }
      const answers = new Set();
      for (const perm of permutations(seasons)) {
        const assign = new Map(items.map((it, i) => [it, perm[i]]));
        const ok = cs.every((c) => {
          if (!assign.has(c.item)) throw new BuildError(`알 수 없는 배정 단서 항목: ${c.item}`);
          if (c.kind === 'pair') return assign.get(c.item) === c.season;
          if (c.kind === 'pairNot') return assign.get(c.item) !== c.season;
          throw new BuildError(`알 수 없는 배정 단서: ${c.kind}`);
        });
        if (ok) answers.add(items[perm.indexOf(target)]);
      }
      return { items: [...answers] };
    }
    case 'choseong': {
      const cards = puzzle.personCards || {};
      const c0 = cs.find((c) => c.kind === 'choseongMatch' && typeof c.text === 'string');
      if (!c0) return { items: (puzzle.candidates || []).slice() }; // 초성 카드 미공개 → 항목 미확정
      const matches = (puzzle.candidates || []).filter((it) => {
        const person = cards[it];
        return typeof person === 'string' && choseongOf(person) === c0.text;
      });
      return { items: matches };
    }
    case 'firstsounds': {
      const c0 = cs.find((c) => c.kind === 'firstSounds' && Array.isArray(c.names));
      if (!c0) return { items: (puzzle.candidates || []).slice() }; // 규칙 카드 미공개 → 항목 미확정
      const sounds = c0.names.map((n) => choseongOf(String(n)).charAt(0)).join('');
      const matches = (puzzle.candidates || []).filter((it) => {
        const noun = String(it).split(' ').pop();
        return choseongOf(noun) === sounds;
      });
      return { items: matches };
    }
    case 'hanja': {
      const list = puzzle.list || [];
      const cards = puzzle.cards || {};
      const ruleC = cs.find((c) => c.kind === 'hanjaRule');
      if (!ruleC) return { items: list.slice() }; // 읽기 규칙 미공개 → 항목 미확정
      let sum = 0;
      for (const it of list) {
        const e = cards[it];
        if (!e || !Number.isInteger(e.rank)) {
          throw new BuildError(`한자 숫자 읽기: 항목 "${it}"의 기록 카드가 없다`);
        }
        sum += e.rank;
      }
      if (!list.length) return { items: [] };
      const k = ((sum - 1) % list.length) + 1;
      return { items: [list[k - 1]], count: k };
    }
    case 'substitution': {
      const mapping = puzzle.mapping || {};
      const itemCodes = puzzle.itemCodes || {};
      const c0 = cs.find((c) => c.kind === 'cipherText' && Array.isArray(c.icons));
      if (!c0) return { items: (puzzle.candidates || []).slice() }; // 암호문 미공개 → 항목 미확정
      let code = '';
      for (const icon of c0.icons) {
        const m = mapping[icon];
        if (!m || !Number.isInteger(m.digit)) {
          throw new BuildError(`치환 암호: 아이콘 ${icon}의 대응 숫자가 없다`);
        }
        code += String(m.digit);
      }
      const matches = (puzzle.candidates || []).filter((it) => itemCodes[it] === code);
      return { items: matches };
    }
    case 'coordinate': {
      const grid = puzzle.grid || {};
      const cols = puzzle.cols || [];
      const c0 = cs.find((c) => c.kind === 'coordinate');
      if (!c0) return { items: (puzzle.candidates || []).slice() }; // 좌표 카드 미공개 → 항목 미확정
      const row = grid[c0.season];
      if (!Array.isArray(row)) throw new BuildError(`좌표 읽기: ${c0.season}년 행이 표에 없다`);
      const idx = cols.indexOf(c0.col);
      if (idx < 0 || idx >= row.length) throw new BuildError(`좌표 읽기: ${c0.col}열이 표에 없다`);
      return { items: [row[idx]] };
    }
    case 'rearrange': {
      const initial = Array.isArray(puzzle.initialOrder) ? puzzle.initialOrder : [];
      const c0 = cs.find((c) => c.kind === 'rearrange');
      if (!c0) return { items: initial.slice() }; // 규칙 카드 미공개 → 항목 미확정
      const rule = REARRANGE_RULES[c0.rule];
      if (!rule) throw new BuildError(`재배열 규칙: 알 수 없는 규칙 ${c0.rule}`);
      const permuted = rule.apply(initial);
      const idx = (c0.target || 0) - 1;
      if (idx < 0 || idx >= permuted.length) throw new BuildError('재배열 규칙: 규칙 카드의 번째가 자리표 범위를 벗어났다');
      return { items: [permuted[idx]] };
    }
    case 'mismatch': {
      const listA = Array.isArray(puzzle.listA) ? puzzle.listA : [];
      const listB = Array.isArray(puzzle.listB) ? puzzle.listB : [];
      if (listA.length !== listB.length) throw new BuildError('불일치 찾기: 두 명단의 길이가 다르다');
      const diffs = [];
      for (let i = 0; i < listA.length; i++) if (listA[i] !== listB[i]) diffs.push(i);
      if (diffs.length !== 1) throw new BuildError(`불일치 찾기: 다른 자리가 ${diffs.length}개다(하나여야 한다)`);
      const c0 = cs.find((c) => c.kind === 'mismatch');
      if (!c0) return { items: [listA[diffs[0]], listB[diffs[0]]] }; // 쪽지 미공개 → 어느 쪽인지 미확정
      if (c0.side !== 'A' && c0.side !== 'B') throw new BuildError(`불일치 찾기: 알 수 없는 쪽 ${c0.side}`);
      return { items: [c0.side === 'A' ? listA[diffs[0]] : listB[diffs[0]]] };
    }
    case 'counttags': {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const tags = puzzle.tags && typeof puzzle.tags === 'object' ? puzzle.tags : {};
      const c0 = cs.find((c) => c.kind === 'counttags');
      if (!c0) return { items: board.slice() }; // 쪽지 미공개 → 셀 색을 모른다
      const count = board.filter((it) => tags[it] === c0.color).length;
      if (count < 1 || count > board.length) throw new BuildError(`세기: 개수 ${count}가 진열대 범위를 벗어났다`);
      return { items: [board[count - 1]] };
    }
    case 'mirror': {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const entries = Array.isArray(puzzle.entries) ? puzzle.entries : [];
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      const c0 = cs.find((c) => c.kind === 'mirror');
      if (!c0) return { items: board.slice() }; // 규칙 카드 미공개 → 읽을 자리를 모른다
      const t = MIRROR_TRANSFORMS[c0.transform];
      if (!t) throw new BuildError(`뒤집기·거울·겹치기: 알 수 없는 조작 ${c0.transform}`);
      const idx = slots.findIndex((s) => s && s.digit === c0.digit);
      if (idx < 0 || idx >= entries.length) throw new BuildError(`뒤집기·거울·겹치기: 끝자리 ${c0.digit} 자리가 유리판에 없다`);
      const item = t.apply(entries[idx]); // involution: 같은 조작을 다시 적용하면 원래 이름
      return { items: [item] };
    }
    case 'chain': {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      const c0 = cs.find((c) => c.kind === 'chain');
      if (!c0) return { items: board.slice() }; // 규칙 카드 미공개 → 시작 자리·횟수를 모른다
      const idx = walkChain(board.length, slots, c0.start, c0.steps);
      return { items: [board[idx]] };
    }
    case 'doubleread': {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const terms = Array.isArray(puzzle.terms) ? puzzle.terms : [];
      const c0 = cs.find((c) => c.kind === 'doubleread');
      if (!c0) return { items: board.slice() }; // 그림 카드 미공개 → 어느 뜻인지 모른다
      const row = terms.find((t) => t && t.term === c0.term);
      if (!row || !Array.isArray(row.readings)) {
        throw new BuildError(`이중 읽기: 용어 "${c0.term}"이 용어판에 없다`);
      }
      const r = row.readings[c0.reading];
      if (!r || !Number.isInteger(r.value) || r.value < 1 || r.value > board.length) {
        throw new BuildError(`이중 읽기: "${c0.term}"의 해석 값이 진열대 범위(1~${board.length})를 벗어났다`);
      }
      return { items: [board[r.value - 1]] };
    }
    case 'soundops': {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const seq = Array.isArray(puzzle.seq) ? puzzle.seq : [];
      const soundMap = puzzle.soundMap && typeof puzzle.soundMap === 'object' ? puzzle.soundMap : {};
      const c0 = cs.find((c) => c.kind === 'soundops');
      if (!c0) return { items: board.slice() }; // 규칙 카드 미공개 → 재생 방식을 모른다
      const mode = SOUND_MODES[c0.mode];
      if (!mode) throw new BuildError(`소리 조작: 알 수 없는 재생 방식 ${c0.mode}`);
      const eff = mode.apply(seq);
      if (!Number.isInteger(c0.k) || c0.k < 1 || c0.k > eff.length) {
        throw new BuildError(`소리 조작: ${c0.k}번째 박자가 재생 범위(1~${eff.length})를 벗어났다`);
      }
      const value = soundMap[eff[c0.k - 1]];
      if (!Number.isInteger(value) || value < 1 || value > board.length) {
        throw new BuildError(`소리 조작: 소리 "${eff[c0.k - 1]}"의 대조표 값이 진열대 범위를 벗어났다`);
      }
      return { items: [board[value - 1]] };
    }
    default:
      throw new BuildError(`알 수 없는 퍼즐 형식: ${puzzle.format}`);
  }
}

// ── 검증기 ──────────────────────────────────────────────────────────────────
// (1) 단계별 정답 유일성 (2) 순차 의존 (3) 힌트 3단 (4) 유형 11 미사용
// (5) 코드표 경유 — 이 다섯 가지와 스키마 정합성을 전부 검사한다.
// opts.pool을 주면 코드표 값이 사실의 자연 수치와 겹치지 않는지도 다시 검사한다.

function validateRoom(room, opts = {}) {
  const errors = [];
  const err = (code, message, stage) => {
    const e = { code, message };
    if (stage !== undefined) e.stage = stage;
    errors.push(e);
  };

  if (!room || typeof room !== 'object' || Array.isArray(room)) {
    return { ok: false, errors: [{ code: 'SCHEMA', message: 'room must be an object' }] };
  }
  if (room.version !== ROOM_VERSION) err('SCHEMA', `version은 ${ROOM_VERSION}이어야 한다`);
  if (!room.team || typeof room.team !== 'string') err('SCHEMA', 'team이 필요하다');
  if (!Number.isInteger(room.seed) || room.seed < 0) err('SCHEMA', 'seed는 0 이상의 정수여야 한다');
  if (!room.difficulty || typeof room.difficulty !== 'string') err('SCHEMA', 'difficulty가 필요하다');
  if (!Number.isInteger(room.attemptLimit) || room.attemptLimit < 1) err('SCHEMA', 'attemptLimit은 1 이상 정수여야 한다');

  // 코드표 형식·중복
  const ct = room.codeTable && typeof room.codeTable === 'object' && !Array.isArray(room.codeTable)
    ? room.codeTable : null;
  const ctEntries = ct ? Object.entries(ct) : null;
  if (!ctEntries || ctEntries.length < 4) {
    err('CODETABLE', 'codeTable에 항목이 4개 이상 필요하다');
  } else {
    const seenCode = new Map();
    for (const [name, code] of ctEntries) {
      if (typeof code !== 'string' || !new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)) {
        err('CODETABLE', `항목 "${name}"의 코드는 ${CODE_LENGTH}자리 숫자 문자열이어야 한다`);
      }
      if (seenCode.has(code)) err('CODETABLE', `코드 ${code}가 중복된다(${seenCode.get(code)} / ${name})`);
      seenCode.set(code, name);
    }
    if (opts.pool) {
      const forbidden = opts.pool.forbiddenNumbers();
      for (const [name, code] of ctEntries) {
        if (forbidden.has(parseInt(code, 10))) {
          err('CODETABLE', `코드 ${code}("${name}")가 사실의 자연 수치와 겹친다`);
        }
      }
    }
  }

  const stages = Array.isArray(room.stages) ? room.stages : [];
  if (stages.length !== STAGE_COUNT) err('SCHEMA', `stages는 정확히 ${STAGE_COUNT}개여야 한다`);

  stages.forEach((stage, i) => {
    const n = i + 1;
    if (!stage || typeof stage !== 'object') { err('SCHEMA', `stage ${n}: 객체여야 한다`, n); return; }
    if (stage.n !== n) err('SCHEMA', `stage ${n}: 순서 필드 n이 ${stage.n}이다`, n);
    if (stage.unlock !== UNLOCKS[i]) err('SCHEMA', `stage ${n}: unlock은 "${UNLOCKS[i]}"이어야 한다`, n);
    if (!stage.title || typeof stage.title !== 'string') err('SCHEMA', `stage ${n}: title이 필요하다`, n);

    // (4) 유형 11 미사용 + 구현된 유형만
    if (stage.typeId === 11) {
      err('TYPE_BANNED', `stage ${n}: 유형 11(말규칙 뒤집기)은 핵심 자물쇠에 쓸 수 없다`, n);
    } else if (!IMPLEMENTED_TYPES.includes(stage.typeId)) {
      err('TYPE_BANNED', `stage ${n}: 유형 ${stage.typeId}는 이 생성기가 구현하지 않았다`, n);
    }
    if (FORMAT_BY_TYPE[stage.typeId] && (!stage.puzzle || stage.puzzle.format !== FORMAT_BY_TYPE[stage.typeId])) {
      err('SCHEMA', `stage ${n}: 유형 ${stage.typeId}의 puzzle.format은 "${FORMAT_BY_TYPE[stage.typeId]}"이어야 한다`, n);
    }

    // 소품
    const props = Array.isArray(stage.props) ? stage.props : [];
    const propIds = new Set();
    for (const p of props) {
      if (!p || typeof p !== 'object') { err('PROPS', `stage ${n}: 소품이 객체가 아니다`, n); continue; }
      for (const key of ['id', 'kind', 'title', 'content', 'zone']) {
        if (p[key] === undefined) err('PROPS', `stage ${n}: 소품에 필드 "${key}"가 없다`, n);
      }
      if (p.id !== undefined) {
        if (propIds.has(p.id)) err('PROPS', `stage ${n}: 소품 id "${p.id}"가 중복된다`, n);
        propIds.add(p.id);
      }
      if (!Number.isInteger(p.zone) || p.zone < 1 || p.zone > n) {
        err('PROPS', `stage ${n}: 소품 "${p.id}"의 zone은 1..${n}이어야 한다`, n);
      }
    }

    // 퍼즐 + 제약이 실제 소품을 가리키는지
    const puzzle = stage.puzzle;
    if (!puzzle || typeof puzzle !== 'object') { err('SCHEMA', `stage ${n}: puzzle이 필요하다`, n); return; }
    const constraints = Array.isArray(puzzle.constraints) ? puzzle.constraints : [];
    for (const c of constraints) {
      if (!c || typeof c !== 'object' || !c.prop || !propIds.has(c.prop)) {
        err('PROPS', `stage ${n}: 제약이 존재하지 않는 소품을 가리킨다`, n);
      }
    }

    // 문장 소품 텍스트와 구조화된 문장의 일치(유형 1): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'liar') {
      const candidatesList = Array.isArray(puzzle.candidates) ? puzzle.candidates : [];
      const stmts = puzzle.statements && typeof puzzle.statements === 'object' && !Array.isArray(puzzle.statements)
        ? puzzle.statements : {};
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (const item of candidatesList) {
        const claim = stmts[item];
        if (!claim) { err('SCHEMA', `stage ${n}: 항목 "${item}"의 문장이 없다`, n); continue; }
        let line;
        try { line = renderLiarStatementLine(item, claim); } catch (e) {
          err('SCHEMA', `stage ${n}: 문장 주장 형식 오류 — ${e.message}`, n);
          continue;
        }
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 항목 "${item}"의 문장이 소품 본문과 다르다(기대: "${line}")`, n);
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'referenceFact')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || !c.fact || typeof prop.content !== 'string') continue;
        let refLine;
        try { refLine = renderLiarReference(c.fact); } catch (e) {
          err('SCHEMA', `stage ${n}: 기준 사실 형식 오류 — ${e.message}`, n);
          continue;
        }
        if (!prop.content.includes(refLine)) {
          err('PROP_TEXT', `stage ${n}: 기준 카드 소품 본문이 구조화된 기준 사실과 다르다`, n);
        }
      }
    }

    // 장부 소품 텍스트와 구조화된 기록의 일치(유형 4): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'contradiction') {
      const candidatesList = Array.isArray(puzzle.candidates) ? puzzle.candidates : [];
      const recordA = puzzle.recordA && typeof puzzle.recordA === 'object' && !Array.isArray(puzzle.recordA)
        ? puzzle.recordA : {};
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (const item of candidatesList) {
        const entry = recordA[item];
        if (!entry) { err('SCHEMA', `stage ${n}: 장부 A에 항목 "${item}"이 없다`, n); continue; }
        const line = renderContradictionLine(item, entry);
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 장부 A의 항목 "${item}" 기록이 소품 본문과 다르다(기대: "${line}")`, n);
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'recordB')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || !c.entries || typeof prop.content !== 'string') continue;
        for (const item of candidatesList) {
          const entry = c.entries[item];
          if (!entry) { err('SCHEMA', `stage ${n}: 장부 B에 항목 "${item}"이 없다`, n); continue; }
          const line = renderContradictionLine(item, entry);
          if (!prop.content.includes(line)) {
            err('PROP_TEXT', `stage ${n}: 장부 B의 항목 "${item}" 기록이 소품 본문과 다르다(기대: "${line}")`, n);
          }
        }
      }
    }

    // 배정 단서 소품 텍스트와 구조화된 단서의 일치(유형 6): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'gridmatch') {
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (const c of constraints.filter((x) => x && (x.kind === 'pair' || x.kind === 'pairNot'))) {
        let line;
        try { line = renderGridmatchClue(c); } catch (e) {
          err('SCHEMA', `stage ${n}: 배정 단서 형식 오류 — ${e.message}`, n);
          continue;
        }
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 배정 단서가 소품 본문과 다르다(기대: "${line}")`, n);
        }
      }
    }

    // 선수 카드·초성 카드 텍스트와 구조화된 데이터의 일치(유형 7): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'choseong') {
      const candidatesList = Array.isArray(puzzle.candidates) ? puzzle.candidates : [];
      const cards = puzzle.personCards && typeof puzzle.personCards === 'object' && !Array.isArray(puzzle.personCards)
        ? puzzle.personCards : {};
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (const item of candidatesList) {
        const person = cards[item];
        if (typeof person !== 'string') { err('SCHEMA', `stage ${n}: 항목 "${item}"의 선수 카드가 없다`, n); continue; }
        const line = renderChoseongCardLine(item, person);
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 항목 "${item}"의 선수 카드가 소품 본문과 다르다(기대: "${line}")`, n);
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'choseongMatch')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof c.text !== 'string' || typeof prop.content !== 'string') continue;
        if (!prop.content.includes(renderChoseongHint(c))) {
          err('PROP_TEXT', `stage ${n}: 초성 카드 소품 본문이 구조화된 초성과 다르다`, n);
        }
      }
    }

    // 선수 카드·규칙 카드 텍스트와 구조화된 데이터의 일치(유형 9): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'firstsounds') {
      const names = Array.isArray(puzzle.nameList) ? puzzle.nameList : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      if (!names.length) err('SCHEMA', `stage ${n}: 선수 카드 목록이 비어 있다`, n);
      names.forEach((person, i) => {
        const line = renderFirstSoundsNameLine(i, person);
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 선수 카드 ${i + 1}번이 소품 본문과 다르다(기대: "${line}")`, n);
        }
      });
      for (const c of constraints.filter((x) => x && x.kind === 'firstSounds')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        if (!prop.content.includes(renderFirstSoundsRule())) {
          err('PROP_TEXT', `stage ${n}: 규칙 카드 소품 본문이 규칙 텍스트와 다르다`, n);
        }
        // 규칙 제약의 names는 퍼즐의 목록과 같아야 한다
        if (!Array.isArray(c.names) || JSON.stringify(c.names) !== JSON.stringify(names)) {
          err('SCHEMA', `stage ${n}: 규칙 제약의 names가 선수 카드 목록과 다르다`, n);
        }
      }
    }

    // 기록 카드·읽기 규칙 텍스트와 구조화된 데이터의 일치(유형 10): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'hanja') {
      const list = Array.isArray(puzzle.list) ? puzzle.list : [];
      const cards = puzzle.cards && typeof puzzle.cards === 'object' && !Array.isArray(puzzle.cards)
        ? puzzle.cards : {};
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      list.forEach((item, i) => {
        const entry = cards[item];
        if (!entry) { err('SCHEMA', `stage ${n}: 항목 "${item}"의 기록 카드가 없다`, n); return; }
        let line;
        try { line = renderHanjaCardLine(i, item, entry); } catch (e) {
          err('SCHEMA', `stage ${n}: 기록 카드 형식 오류 — ${e.message}`, n);
          return;
        }
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 기록 카드 ${i + 1}번이 소품 본문과 다르다(기대: "${line}")`, n);
        }
      });
      for (const c of constraints.filter((x) => x && x.kind === 'hanjaRule')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        if (!prop.content.includes(renderHanjaRule())) {
          err('PROP_TEXT', `stage ${n}: 읽기 규칙 소품 본문이 규칙 텍스트와 다르다`, n);
        }
      }
    }

    // 대응표·암호문 텍스트와 구조화된 데이터의 일치(유형 13): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'substitution') {
      const mapping = puzzle.mapping && typeof puzzle.mapping === 'object' && !Array.isArray(puzzle.mapping)
        ? puzzle.mapping : {};
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (const [icon, entry] of Object.entries(mapping)) {
        if (!entry || !Number.isInteger(entry.digit) || !Number.isInteger(entry.season)) {
          err('SCHEMA', `stage ${n}: 아이콘 ${icon}의 대응 항목이 올바르지 않다`, n);
          continue;
        }
        const line = renderCipherMapLine(icon, entry);
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 아이콘 ${icon}의 대응표 줄이 소품 본문과 다르다(기대: "${line}")`, n);
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'cipherText')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || !Array.isArray(c.icons) || typeof prop.content !== 'string') continue;
        for (const icon of c.icons) {
          if (!mapping[icon]) err('SCHEMA', `stage ${n}: 암호문 아이콘 ${icon}이 대응표에 없다`, n);
        }
        if (!prop.content.includes(renderCipherText(c.icons))) {
          err('PROP_TEXT', `stage ${n}: 암호문 소품 본문이 구조화된 암호문과 다르다`, n);
        }
      }
    }

    // 진열 표·좌표 카드 텍스트와 구조화된 데이터의 일치(유형 14): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'coordinate') {
      const grid = puzzle.grid && typeof puzzle.grid === 'object' && !Array.isArray(puzzle.grid)
        ? puzzle.grid : {};
      const cols = Array.isArray(puzzle.cols) ? puzzle.cols : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (const [season, cells] of Object.entries(grid)) {
        if (!Array.isArray(cells) || cells.length !== cols.length) {
          err('SCHEMA', `stage ${n}: ${season}년 행의 칸 수가 열 수와 다르다`, n);
          continue;
        }
        const line = renderCoordinateRow(Number(season), cells, cols);
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: ${season}년 행이 소품 본문과 다르다(기대: "${line}")`, n);
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'coordinate')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        if (!prop.content.includes(renderCoordinateClue(c))) {
          err('PROP_TEXT', `stage ${n}: 좌표 카드 소품 본문이 구조화된 좌표와 다르다`, n);
        }
      }
    }

    // 자리표·재배열 규칙 카드 텍스트와 구조화된 데이터의 일치(유형 15): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'rearrange') {
      const initial = Array.isArray(puzzle.initialOrder) ? puzzle.initialOrder : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (const c of constraints.filter((x) => x && x.kind === 'rearrange')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        if (!REARRANGE_RULES[c.rule]) {
          err('SCHEMA', `stage ${n}: 알 수 없는 재배열 규칙 ${c.rule}`, n);
          continue;
        }
        if (!Number.isInteger(c.target) || c.target < 1 || c.target > initial.length) {
          err('SCHEMA', `stage ${n}: 재배열 규칙의 번째(${c.target})가 자리표 범위를 벗어났다`, n);
          continue;
        }
        if (!prop.content.includes(renderRearrangeRule(c))) {
          err('PROP_TEXT', `stage ${n}: 재배열 규칙 카드 소품 본문이 구조화된 규칙과 다르다`, n);
        }
      }
    }

    // 두 명단 텍스트와 구조화된 데이터의 일치(유형 17): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'mismatch') {
      const listA = Array.isArray(puzzle.listA) ? puzzle.listA : [];
      const listB = Array.isArray(puzzle.listB) ? puzzle.listB : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      if (listA.length !== listB.length) {
        err('SCHEMA', `stage ${n}: 두 명단의 길이가 다르다`, n);
      } else {
        const diffs = listA.map((it, i) => (it !== listB[i] ? i : -1)).filter((i) => i >= 0);
        if (diffs.length !== 1) err('SCHEMA', `stage ${n}: 다른 자리가 ${diffs.length}개다(하나여야 한다)`, n);
      }
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      if (slots.length === listA.length) {
        for (let i = 0; i < listA.length; i++) {
          for (const [sideName, list] of [['A', listA], ['B', listB]]) {
            const line = renderMismatchRow(sideName, i + 1, slots[i].digit, slots[i], list[i]);
            if (!bodyText.includes(line)) {
              err('PROP_TEXT', `stage ${n}: ${sideName} 명단 ${i + 1}번 자리가 소품 본문과 다르다(기대: "${line}")`, n);
            }
          }
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'mismatch')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        if (c.side !== 'A' && c.side !== 'B') {
          err('SCHEMA', `stage ${n}: 알 수 없는 명단 쪽 ${c.side}`, n);
          continue;
        }
        if (!prop.content.includes(renderMismatchClue(c))) {
          err('PROP_TEXT', `stage ${n}: 쪽지 소품 본문이 구조화된 쪽 정보와 다르다`, n);
        }
      }
    }

    // 진열대·쪽지 텍스트와 구조화된 데이터의 일치(유형 18): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'counttags') {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const tags = puzzle.tags && typeof puzzle.tags === 'object' ? puzzle.tags : {};
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      if (slots.length === board.length) {
        for (let i = 0; i < board.length; i++) {
          if (!tags[board[i]]) {
            err('SCHEMA', `stage ${n}: '${board[i]}'에 꼬리표가 없다`, n);
            continue;
          }
          const line = renderCountTagsRow(i + 1, slots[i].digit, slots[i], board[i], tags[board[i]]);
          if (!bodyText.includes(line)) {
            err('PROP_TEXT', `stage ${n}: 진열대 ${i + 1}번 자리가 소품 본문과 다르다(기대: "${line}")`, n);
          }
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'counttags')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        const count = board.filter((it) => tags[it] === c.color).length;
        if (count < 1 || count > board.length) {
          err('SCHEMA', `stage ${n}: 세어 나온 개수 ${count}가 진열대 범위를 벗어났다`, n);
          continue;
        }
        if (!prop.content.includes(renderCountTagsClue(c))) {
          err('PROP_TEXT', `stage ${n}: 쪽지 소품 본문이 구조화된 색 정보와 다르다`, n);
        }
      }
    }

    // 유리판·규칙 카드 텍스트와 구조화된 데이터의 일치(유형 16): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'mirror') {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const entries = Array.isArray(puzzle.entries) ? puzzle.entries : [];
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      if (slots.length === entries.length) {
        for (let i = 0; i < entries.length; i++) {
          const line = renderMirrorRow(slots[i].digit, slots[i], entries[i]);
          if (!bodyText.includes(line)) {
            err('PROP_TEXT', `stage ${n}: 유리판 ${i + 1}번 자리가 소품 본문과 다르다(기대: "${line}")`, n);
          }
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'mirror')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        const t = MIRROR_TRANSFORMS[c.transform];
        if (!t) {
          err('SCHEMA', `stage ${n}: 알 수 없는 조작 ${c.transform}`, n);
          continue;
        }
        const idx = slots.findIndex((s) => s && s.digit === c.digit);
        if (idx < 0 || idx >= entries.length) {
          err('SCHEMA', `stage ${n}: 끝자리 ${c.digit} 자리가 유리판에 없다`, n);
          continue;
        }
        if (!board.includes(t.apply(entries[idx]))) {
          err('SCHEMA', `stage ${n}: 조작을 되돌려 읽은 이름이 방 항목에 없다`, n);
          continue;
        }
        if (!prop.content.includes(renderMirrorClue(c))) {
          err('PROP_TEXT', `stage ${n}: 규칙 카드 소품 본문이 구조화된 조작·자리 정보와 다르다`, n);
        }
      }
    }

    // 사슬판·규칙 카드 텍스트와 구조화된 데이터의 일치(유형 20): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'chain') {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      if (slots.length === board.length) {
        for (let i = 0; i < slots.length; i++) {
          const line = renderChainRow(i + 1, slots[i]);
          if (!bodyText.includes(line)) {
            err('PROP_TEXT', `stage ${n}: 사슬판 ${i + 1}번 자리가 소품 본문과 다르다(기대: "${line}")`, n);
          }
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'chain')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        try {
          const idx = walkChain(board.length, slots, c.start, c.steps);
          if (!board.includes(board[idx])) {
            err('SCHEMA', `stage ${n}: 사슬 도착 항목이 방 항목에 없다`, n);
            continue;
          }
        } catch (e) {
          err('SCHEMA', `stage ${n}: ${e.message}`, n);
          continue;
        }
        if (!prop.content.includes(renderChainClue(c))) {
          err('PROP_TEXT', `stage ${n}: 규칙 카드 소품 본문이 구조화된 시작 자리·횟수와 다르다`, n);
        }
      }
    }

    // 용어판·진열대·그림 카드 텍스트와 구조화된 데이터의 일치(유형 8): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'doubleread') {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      const terms = Array.isArray(puzzle.terms) ? puzzle.terms : [];
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      for (let i = 0; i < terms.length; i++) {
        const t = terms[i];
        if (!t || !Array.isArray(t.readings) || t.readings.length !== 2) {
          err('SCHEMA', `stage ${n}: 용어 "${t && t.term}"의 뜻이 정확히 2개가 아니다`, n);
          continue;
        }
        const [a, b] = t.readings;
        if (a.value === b.value) {
          err('SCHEMA', `stage ${n}: 용어 "${t.term}"의 두 뜻이 같은 수(${a.value})를 낸다`, n);
        }
        const line = renderDoubleReadTermRow(i + 1, t);
        if (!bodyText.includes(line)) {
          err('PROP_TEXT', `stage ${n}: 용어판 ${i + 1}번 낙서가 소품 본문과 다르다(기대: "${line}")`, n);
        }
      }
      if (slots.length === board.length) {
        for (let i = 0; i < slots.length; i++) {
          const line = renderDoubleReadShelfRow(i + 1, slots[i].digit, slots[i], board[i]);
          if (!bodyText.includes(line)) {
            err('PROP_TEXT', `stage ${n}: 진열대 ${i + 1}번 자리가 소품 본문과 다르다(기대: "${line}")`, n);
          }
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'doubleread')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        const row = terms.find((t) => t && t.term === c.term);
        const r = row && Array.isArray(row.readings) ? row.readings[c.reading] : null;
        if (!r || !Number.isInteger(r.value) || r.value < 1 || r.value > board.length) {
          err('SCHEMA', `stage ${n}: 그림 카드의 용어·뜻이 용어판과 맞지 않거나 범위를 벗어났다`, n);
          continue;
        }
        if (!prop.content.includes(renderDoubleReadClue({ scene: r.scene }))) {
          err('PROP_TEXT', `stage ${n}: 그림 카드 소품 본문이 구조화된 장면 정보와 다르다`, n);
        }
      }
    }

    // 녹음기·진열대·규칙 카드 텍스트와 구조화된 데이터의 일치(유형 19): 소품 본문만 손봐도 잡아낸다
    if (puzzle.format === 'soundops') {
      const board = Array.isArray(puzzle.board) ? puzzle.board : [];
      const slots = Array.isArray(puzzle.slots) ? puzzle.slots : [];
      const seq = Array.isArray(puzzle.seq) ? puzzle.seq : [];
      const soundMap = puzzle.soundMap && typeof puzzle.soundMap === 'object' ? puzzle.soundMap : {};
      const bodyText = props.map((p) => (p && typeof p.content === 'string' ? p.content : '')).join('\n');
      const mapVals = Object.values(soundMap);
      const mapOk = mapVals.length === SOUND_NAMES.length &&
        new Set(mapVals).size === mapVals.length && mapVals.every((v) => Number.isInteger(v) && v >= 1 && v <= board.length);
      if (!mapOk) {
        err('SCHEMA', `stage ${n}: 소리 대조표가 1~${board.length}의 순열이 아니다`, n);
      } else {
        for (const s of Object.keys(soundMap)) {
          const line = renderSoundMapRow(s, soundMap[s]);
          if (!bodyText.includes(line)) {
            err('PROP_TEXT', `stage ${n}: 소리 대조표의 "${s}" 줄이 소품 본문과 다르다(기대: "${line}")`, n);
          }
        }
      }
      if (seq.length && !bodyText.includes(renderSoundSeqRow(seq))) {
        err('PROP_TEXT', `stage ${n}: 녹음된 박자열이 소품 본문과 다르다`, n);
      }
      if (slots.length === board.length) {
        for (let i = 0; i < slots.length; i++) {
          const line = renderDoubleReadShelfRow(i + 1, slots[i].digit, slots[i], board[i]);
          if (!bodyText.includes(line)) {
            err('PROP_TEXT', `stage ${n}: 진열대 ${i + 1}번 자리가 소품 본문과 다르다(기대: "${line}")`, n);
          }
        }
      }
      for (const c of constraints.filter((x) => x && x.kind === 'soundops')) {
        const prop = props.find((p) => p && p.id === c.prop);
        if (!prop || typeof prop.content !== 'string') continue;
        const mode = SOUND_MODES[c.mode];
        if (!mode) {
          err('SCHEMA', `stage ${n}: 알 수 없는 재생 방식 ${c.mode}`, n);
          continue;
        }
        const eff = mode.apply(seq);
        if (!Number.isInteger(c.k) || c.k < 1 || c.k > eff.length || !mapOk) {
          err('SCHEMA', `stage ${n}: 규칙 카드의 박자 번호가 재생 범위를 벗어났다`, n);
          continue;
        }
        if (!prop.content.includes(renderSoundOpsClue(c))) {
          err('PROP_TEXT', `stage ${n}: 재생 규칙 카드 소품 본문이 구조화된 방식·번호와 다르다`, n);
        }
      }
    }

    // (3) 힌트 정확히 3단
    const hints = Array.isArray(stage.hints) ? stage.hints : [];
    const tiersOk = hints.length === 3 && hints.every((h, j) => h && h.tier === j + 1 && typeof h.text === 'string' && h.text.trim());
    if (!tiersOk) err('HINTS', `stage ${n}: 힌트는 tier 1,2,3 세 개이고 비어 있지 않아야 한다`, n);

    // factsUsed 기록(verification, source.url)
    const factsUsed = Array.isArray(stage.factsUsed) ? stage.factsUsed : [];
    if (!factsUsed.length) err('FACTS', `stage ${n}: factsUsed가 비어 있다(사실 주입 누락)`, n);
    for (const f of factsUsed) {
      if (!f || typeof f !== 'object' || f.id == null) {
        err('FACTS', `stage ${n}: factsUsed 항목에 id가 없다`, n);
        continue;
      }
      if (!VERIFICATION_GRADES.includes(f.verification)) {
        err('FACTS', `stage ${n}: factsUsed id ${f.id}의 verification "${f.verification}"를 알 수 없다`, n);
      }
      if (typeof f.source !== 'string' || !/^https?:\/\//.test(f.source)) {
        err('FACTS', `stage ${n}: factsUsed id ${f.id}에 출처 url이 없다`, n);
      }
    }

    // 정답 형식 + (5) 코드표 경유
    const answer = stage.answer;
    const answerFormatOk = typeof answer === 'string' && new RegExp(`^\\d{${CODE_LENGTH}}$`).test(answer);
    if (!answerFormatOk) err('SCHEMA', `stage ${n}: answer은 ${CODE_LENGTH}자리 숫자 문자열이어야 한다`, n);
    if (ct && answerFormatOk && !Object.values(ct).includes(answer)) {
      err('CODETABLE', `stage ${n}: 정답 ${answer}는 코드표 값이 아니다(코드표 경유 실패)`, n);
    }
    if (puzzle.resolve && puzzle.resolve.kind !== 'codetable') {
      err('CODETABLE', `stage ${n}: 정답 산출은 코드표 조회를 거쳐야 한다(resolve.kind)`, n);
    }
    if (puzzle.resolve && puzzle.resolve.keyItem !== undefined && ct && !ct[puzzle.resolve.keyItem]) {
      err('CODETABLE', `stage ${n}: resolve.keyItem "${puzzle.resolve.keyItem}"가 코드표에 없다`, n);
    }

    // (1) 정답 유일성 + (2) 순차 의존 — 구조가 온전할 때만 열거 솔버로 검사
    const structuralProblem = errors.some((e) => e.stage === n && (e.code === 'SCHEMA' || e.code === 'PROPS'));
    if (!structuralProblem) {
      try {
        const full = solveStage(stage, n);
        const items = full.items || [];
        if (items.length !== 1) {
          err('ANSWER_UNIQUE', `stage ${n}: 구역 1..${n} 정보로 후보가 ${items.length}개 남는다(정답 미확정)`, n);
        } else if (!ct || ct[items[0]] !== stage.answer) {
          err('ANSWER_UNIQUE', `stage ${n}: 유일 후보 "${items[0]}"의 코드가 answer(${stage.answer})와 다르다`, n);
        } else if (puzzle.resolve && puzzle.resolve.keyItem !== undefined && puzzle.resolve.keyItem !== items[0]) {
          err('ANSWER_UNIQUE', `stage ${n}: resolve.keyItem이 솔버 결과와 다르다`, n);
        }
        if (n >= 2) {
          const partial = solveStage(stage, n - 1);
          const distinctAnswers = new Set((partial.items || []).map((it) => (ct && ct[it]) || it));
          if (distinctAnswers.size < 2) {
            err('SEQ_DEPENDENCY', `stage ${n}: 구역 1..${n - 1} 정보만으로 정답이 확정된다(구역 ${n} 소품이 불필요)`, n);
          }
        }
      } catch (e) {
        err('ANSWER_UNIQUE', `stage ${n}: 솔버 오류 — ${e.message}`, n);
      }
    }
  });

  return { ok: errors.length === 0, errors };
}

// ── 방 생성 ─────────────────────────────────────────────────────────────────

function buildRoom(seed, { pool, team, attempt }) {
  const rng = mulberry32(seed);
  const items = makeItemNames(rng, ITEM_COUNT);
  const codes = pickCodes(rng, pool, ITEM_COUNT);
  const codeTable = {};
  items.forEach((name, i) => { codeTable[name] = codes[i]; });
  const codeOf = (name) => codeTable[name];

  const usedFactIds = new Set();
  const factRegistry = {
    isUsed: (id) => usedFactIds.has(id),
    mark: (fact) => usedFactIds.add(fact.id),
  };
  const takeFact = (pred) => {
    const fact = pool.pickFact(rng, (f) => !usedFactIds.has(f.id) && pred(f));
    if (fact) usedFactIds.add(fact.id);
    return fact;
  };

  const codeProp = {
    id: 'prop-codetable', kind: 'codetable', zone: 1,
    title: '방 코드표',
    content: '이 방의 자물쇠 숫자는 모두 이 표를 거쳐야 한다. 항목 이름 그대로가 정답이 아니다.\n' +
      items.map((it) => `· ${it} → ${codeOf(it)}`).join('\n'),
  };

  // 이미 그 단계의 열쇠로 쓴 항목 — 한 방 안에서 자물쇠 정답 코드가 겹치지 않게 한다.
  const usedKeyItems = new Set();

  // 4단계 = 구현 유형 중 4종의 시드 기반 순열 (같은 시드면 같은 배정)
  const types = shuffle(rng, [...IMPLEMENTED_TYPES]);
  const stages = [];
  for (let n = 1; n <= STAGE_COUNT; n++) {
    const typeId = types[n - 1];
    const built = BUILDERS[typeId]({
      rng, pool, items, codeOf, stageN: n, takeFact, factRegistry, usedKeyItems,
    });
    usedKeyItems.add(built.puzzle.resolve.keyItem);
    stages.push({
      n,
      typeId,
      unlock: UNLOCKS[n - 1],
      title: STAGE_TITLES[UNLOCKS[n - 1]],
      props: [{ ...codeProp }, ...built.props],
      puzzle: built.puzzle,
      answer: built.answer,
      hints: built.hints,
      factsUsed: built.factsUsed,
    });
  }

  const room = {
    version: ROOM_VERSION,
    seed,
    team,
    difficulty: 'easy',
    attemptLimit: 5,
    codeTable,
    stages,
  };

  const report = validateRoom(room, { pool });
  if (!report.ok) {
    const failure = new BuildError(
      `생성한 방(seed ${seed})이 검증을 통과하지 못했다: ${report.errors.map((e) => `[${e.code}] ${e.message}`).join(' / ')}`
    );
    failure.validation = report;
    throw failure; // 검증 실패는 재시도로 덮지 않고 즉시 드러낸다(생성기 버그 신호)
  }
  return room;
}

/** 단일 방 생성. 같은 seed면 항상 같은 방을 돌려준다. 검증 실패 시 BuildError. */
function generateRoom(seed, opts = {}) {
  if (!Number.isInteger(seed) || seed < 0) throw new BuildError('seed는 0 이상의 정수여야 한다');
  const pool = opts.pool || createFactPool({
    team: opts.team || 'doosan',
    factsDir: opts.factsDir,
    allowedVerifications: opts.allowedVerifications,
  });
  return buildRoom(seed, { pool, team: opts.team || 'doosan', attempt: opts.attempt || 0 });
}

/**
 * 연속 생성. 각 방은 seed+i-1(i는 1부터)로 만들고, 사실 부족 등 빌드 오류는
 * 유효 시드를 바꿔 최대 MAX_BUILD_ATTEMPTS번 재시도한다. 검증 실패는 재시도하지 않는다.
 * @returns {{pool, rooms: object[], failures: {index, seed, reason}[]}}
 */
function generateRooms({ team = 'doosan', count = 1, seed = 1, factsDir, allowedVerifications } = {}) {
  const pool = createFactPool({ team, factsDir, allowedVerifications });
  const rooms = [];
  const failures = [];
  for (let i = 1; i <= count; i++) {
    const baseSeed = seed + i - 1;
    let room = null;
    let lastError = null;
    for (let attempt = 0; attempt < MAX_BUILD_ATTEMPTS; attempt++) {
      const trySeed = effectiveSeed(baseSeed, attempt);
      try {
        room = generateRoom(trySeed, { pool, team, attempt: 0 });
        break;
      } catch (e) {
        lastError = e;
        if (e.validation) throw e; // 검증 실패 = 생성기 결함, 재시도로 가리지 않는다
      }
    }
    if (!room) {
      failures.push({
        index: i,
        seed: baseSeed,
        reason: lastError ? lastError.message : '알 수 없는 빌드 오류',
      });
      break;
    }
    rooms.push(room);
  }
  return { pool, rooms, failures };
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function usage() {
  return [
    '사용법:',
    '  node prototype/generator.cjs generate --team doosan --count 10 --seed 42 --out build/rooms',
    '      [--facts-dir <dir>] (기본: ' + DEFAULT_FACTS_DIR + ', 환경변수 KBO_FACTS_DIR)',
    '      [--verification corroborated,partial,single_source] (기본: 세 등급 모두)',
    '  node prototype/generator.cjs help',
  ].join('\n');
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else { args[key] = next; i++; }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function intOption(args, name, fallback, { min = 0, max = 1000000000 } = {}) {
  const raw = args[name];
  if (raw === undefined || raw === true) return fallback;
  const n = Number(String(raw).trim());
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BuildError(`--${name} 옵션은 ${min}~${max} 사이의 정수여야 한다 (입력: ${raw})`);
  }
  return n;
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const command = args._[0];

  if (command === 'help' || args.help) {
    console.log(usage());
    return 0;
  }
  if (command !== 'generate') {
    console.error(usage());
    return 1;
  }

  let count;
  let seed;
  try {
    count = intOption(args, 'count', 1, { min: 1, max: 500 });
    seed = intOption(args, 'seed', 1, { min: 0, max: 1000000000 });
  } catch (e) {
    console.error(`[오류] ${e.message}`);
    return 1;
  }
  const team = String(args.team || 'doosan');
  const out = String(args.out || 'build/rooms');
  const factsDir = typeof args['facts-dir'] === 'string' ? args['facts-dir'] : undefined;
  const allowedVerifications = typeof args.verification === 'string' && args.verification.trim()
    ? args.verification.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;

  let result;
  try {
    result = generateRooms({ team, count, seed, factsDir, allowedVerifications });
  } catch (e) {
    console.error(`[오류] ${e.message}`);
    if (e.validation) {
      for (const err of e.validation.errors) console.error(`  - [${err.code}] ${err.message}`);
    }
    return 1;
  }

  let saved = 0;
  try {
    fs.mkdirSync(out, { recursive: true });
    result.rooms.forEach((room, i) => {
      const fileName = `room-${String(i + 1).padStart(3, '0')}.json`;
      fs.writeFileSync(path.join(out, fileName), JSON.stringify(room, null, 2) + '\n', 'utf8');
      saved++;
    });
  } catch (e) {
    console.error(`[오류] 저장 실패 — ${e.message}`);
    return 1;
  }

  console.log(`[생성기 v1] 팀=${team} 요청=${count} 기준시드=${seed}`);
  console.log(`  사실 풀: ${result.pool.counts.used}건 (전체 ${result.pool.counts.total}, 등급 필터 제외 ${result.pool.counts.droppedByVerification}; 등급 ${result.pool.grades.join('/')})`);
  result.rooms.forEach((room, i) => {
    const types = room.stages.map((s) => s.typeId).join('-');
    console.log(`  room-${String(i + 1).padStart(3, '0')}.json  seed=${room.seed}  단계유형=${types}  판정=통과`);
  });
  for (const f of result.failures) {
    console.log(`  [실패] ${f.index}번 방(기준시드 ${f.seed}): ${f.reason}`);
  }
  console.log(`요약: 통과 ${result.rooms.length}/${count} · 실패 ${result.failures.length} · 저장 ${saved}개 → ${out}`);
  return result.failures.length ? 1 : 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  ROOM_VERSION,
  STAGE_COUNT,
  UNLOCKS,
  IMPLEMENTED_TYPES,
  CORE_BANNED_TYPES,
  BuildError,
  generateRoom,
  generateRooms,
  validateRoom,
  solveStage,
  liarClaimHolds,
  REARRANGE_RULES,
  main,
};
