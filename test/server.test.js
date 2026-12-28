'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { server, sessions, genGame, genCodeBoard, ENTRIES, TEAMS, PLAYERS, TOOLS } = require('../server.js');

let base;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});

async function req(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
async function create(seed = 'share-01', minutes = 25) {
  const r = await req('POST', '/api/session', seed === null ? { minutes } : { minutes, seed });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  return r.body; // { sessionId, state }
}
const internal = id => sessions.get(id);
const codeOf = (id, stage) => internal(id).game.stages[stage].code;
const wrongCode = code => String((Number(code[0]) + 1) % 10) + code.slice(1);
const toolOf = (id, stage) => internal(id).game.hidden[stage].tool;
const otherTool = tool => TOOLS.find(t => t !== tool);

/* ---------- healthz / 기본 ---------- */

test('GET /healthz는 공개 상태만 준다', async () => {
  const r = await req('GET', '/healthz');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.ok, true);
  assert.deepEqual(r.body, { ok: true, service: 'archive-escape' });
});

test('잘못된 minutes는 400이다', async () => {
  const r = await req('POST', '/api/session', { minutes: 10, seed: 'share-01' });
  assert.strictEqual(r.status, 400);
});

test('없는 세션은 404다', async () => {
  const r = await req('GET', '/api/session/nope/state');
  assert.strictEqual(r.status, 404);
});

test('초기 state에 seed·hiddenFound·tools가 있고 정답 코드는 없다', async () => {
  const { state } = await create();
  assert.strictEqual(state.seed, 'share-01');
  assert.deepStrictEqual(state.hiddenFound, [false, false, false, false]);
  assert.deepStrictEqual(state.tools, ['magnifier', 'uv', 'driver']);
  assert.strictEqual(state.codes, undefined);
  assert.strictEqual(state.stage, 0);
});

/* ---------- 시드 공유 ---------- */

test('시드가 없으면 생성되고, 그 시드로 같은 판을 재현할 수 있다', async () => {
  const first = await create(null);
  assert.match(first.state.seed, /^[A-Za-z0-9_-]{4,24}$/);
  const second = await create(first.state.seed);
  const a = await req('GET', `/api/session/${first.sessionId}/codetable`);
  const b = await req('GET', `/api/session/${second.sessionId}/codetable`);
  assert.deepStrictEqual(b.body.clues, a.body.clues);
  assert.deepStrictEqual(internal(second.sessionId).game.stages.map(s => s.code),
    internal(first.sessionId).game.stages.map(s => s.code));
});

for (const [label, seed] of [['너무 짧음', 'abc'], ['너무 김', 'a'.repeat(25)],
  ['공백·특수문자', 'bad seed!'], ['빈 문자열', ''], ['숫자 타입', 12345]]) {
  test(`잘못된 seed(${label})는 400이다`, async () => {
    const r = await req('POST', '/api/session', { minutes: 25, seed });
    assert.strictEqual(r.status, 400);
  });
}

test('같은 seed면 코드판 이름 순서와 클루가 같다', async () => {
  const a = await create('share-01');
  const b = await create('share-01');
  const ta = await req('GET', `/api/session/${a.sessionId}/codetable`);
  const tb = await req('GET', `/api/session/${b.sessionId}/codetable`);
  assert.deepStrictEqual(tb.body.names, ta.body.names);
  assert.deepStrictEqual(tb.body.clues, ta.body.clues);
  assert.ok(ta.body.clues.length >= 6 && ta.body.clues.length <= 8);
});

test('같은 seed면 단서 본문·코드표·정답 코드가 같다', async () => {
  const a = await create('share-01');
  const b = await create('share-01');
  for (let i = 0; i < 3; i++) {
    const pa = await req('GET', `/api/session/${a.sessionId}/prop?stage=0&index=${i}`);
    const pb = await req('GET', `/api/session/${b.sessionId}/prop?stage=0&index=${i}`);
    assert.deepStrictEqual(pb.body, pa.body);
  }
  assert.deepStrictEqual(internal(b.sessionId).game.codeTable, internal(a.sessionId).game.codeTable);
  assert.deepStrictEqual(internal(b.sessionId).game.stages.map(s => s.code),
    internal(a.sessionId).game.stages.map(s => s.code));
});

test('다른 seed면 코드표와 정답 코드가 달라진다', async () => {
  const a = await create('share-01');
  const b = await create('other-99');
  assert.notDeepStrictEqual(internal(b.sessionId).game.codeTable, internal(a.sessionId).game.codeTable);
  assert.notDeepStrictEqual(internal(b.sessionId).game.stages.map(s => s.code),
    internal(a.sessionId).game.stages.map(s => s.code));
});

test('genGame(seed)는 결정적이고 숨은 단서까지 재현한다', () => {
  const a = genGame('share-01');
  const b = genGame('share-01');
  assert.deepStrictEqual(b.codeTable, a.codeTable);
  assert.deepStrictEqual(b.roster, a.roster);
  assert.deepStrictEqual(b.stages.map(s => s.props.map(p => p.body)),
    a.stages.map(s => s.props.map(p => p.body)));
  assert.deepStrictEqual(b.hidden, a.hidden);
});

test('genCodeBoard(game, seed)는 결정적이고 세션 첫 코드판과 같다', async () => {
  const board = genCodeBoard(genGame('share-01'), 'share-01:board:0');
  const again = genCodeBoard(genGame('share-01'), 'share-01:board:0');
  assert.deepStrictEqual(again.clues, board.clues);
  const { sessionId } = await create('share-01');
  const table = await req('GET', `/api/session/${sessionId}/codetable`);
  assert.strictEqual(table.body.clues[0].kind, 'story');
  assert.match(table.body.clues[0].text, /의 숫자는 (홀수|짝수)다\.$/);
  assert.doesNotMatch(table.body.clues.map(c => c.text).join(' '), /우승 \d+회|옆에 있다/);
  assert.deepStrictEqual(table.body.clues.slice(1).map(({ stamp, ...c }) => c), board.clues);
  assert.ok(table.body.clues.slice(1).every(c => c.stamp));
});

test('자물쇠를 열어도 코드판은 같은 판 하나로 유지된다', async () => {
  const a = await create('share-01');
  const b = await create('share-01');
  for (const { sessionId } of [a, b]) {
    const r = await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, 0) });
    assert.strictEqual(r.body.correct, true);
  }
  const ta = await req('GET', `/api/session/${a.sessionId}/codetable`);
  const tb = await req('GET', `/api/session/${b.sessionId}/codetable`);
  assert.deepStrictEqual(tb.body.clues, ta.body.clues);
});

/* ---------- 도구와 숨은 단서 ---------- */

test('맞는 도구는 숨은 단서를 공개하고 hiddenFound를 켠다', async () => {
  const { sessionId } = await create();
  const tool = toolOf(sessionId, 0);
  const r = await req('POST', `/api/session/${sessionId}/tool`, { stage: 0, tool });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.found, true);
  assert.strictEqual(r.body.hidden.tool, tool);
  assert.strictEqual(typeof r.body.hidden.title, 'string');
  assert.ok(r.body.hidden.body.length > 0);
  assert.ok(!r.body.hidden.body.includes(codeOf(sessionId, 0)), '숨은 단서에 정답 코드가 있으면 안 된다');
  assert.deepStrictEqual(r.body.state.hiddenFound, [true, false, false, false]);
});

test('틀린 도구는 found:false이고 시간·시도 페널티가 없다', async () => {
  const { sessionId } = await create();
  const s = internal(sessionId);
  const endsAt = s.endsAt;
  const r = await req('POST', `/api/session/${sessionId}/tool`,
    { stage: 0, tool: otherTool(toolOf(sessionId, 0)) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.found, false);
  assert.strictEqual(typeof r.body.message, 'string');
  assert.strictEqual(s.endsAt, endsAt);
  assert.strictEqual(r.body.state.wrong, 0);
  assert.deepStrictEqual(r.body.state.attempts, [0, 0, 0, 0]);
  assert.deepStrictEqual(r.body.state.hiddenFound, [false, false, false, false]);
});

test('아직 열리지 않은 단계의 도구는 403이다', async () => {
  const { sessionId } = await create();
  for (const stage of [1, 3]) {
    const r = await req('POST', `/api/session/${sessionId}/tool`, { stage, tool: toolOf(sessionId, stage) });
    assert.strictEqual(r.status, 403);
  }
});

test('없는 도구는 400이다', async () => {
  const { sessionId } = await create();
  const r = await req('POST', `/api/session/${sessionId}/tool`, { stage: 0, tool: 'hammer' });
  assert.strictEqual(r.status, 400);
});

test('범위 밖 stage는 400이다', async () => {
  const { sessionId } = await create();
  for (const stage of [4, -1, 1.5, '0']) {
    const r = await req('POST', `/api/session/${sessionId}/tool`, { stage, tool: 'uv' });
    assert.strictEqual(r.status, 400, `stage=${stage}`);
  }
});

test('이미 찾은 숨은 단서는 다시 요청해도 그대로 공개된다', async () => {
  const { sessionId } = await create();
  const tool = toolOf(sessionId, 0);
  const first = await req('POST', `/api/session/${sessionId}/tool`, { stage: 0, tool });
  const second = await req('POST', `/api/session/${sessionId}/tool`, { stage: 0, tool });
  assert.strictEqual(second.body.found, true);
  assert.deepStrictEqual(second.body.hidden, first.body.hidden);
});

test('지난 단계(열린 구역)의 숨은 단서도 찾을 수 있다', async () => {
  const { sessionId } = await create();
  await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, 0) });
  const r = await req('POST', `/api/session/${sessionId}/tool`, { stage: 0, tool: toolOf(sessionId, 0) });
  assert.strictEqual(r.body.found, true);
  assert.strictEqual(r.body.state.stage, 1);
  assert.deepStrictEqual(r.body.state.hiddenFound, [true, false, false, false]);
});

test('단계마다 숨은 단서 1개, 네 단계에 도구 3종이 모두 등장한다', () => {
  for (let i = 0; i < 20; i++) {
    const g = genGame(`tools-${i}`);
    assert.strictEqual(g.hidden.length, 4);
    for (const h of g.hidden) assert.ok(TOOLS.includes(h.tool));
    assert.deepStrictEqual(new Set(g.hidden.map(h => h.tool)), new Set(TOOLS));
  }
});

test('숨은 단서·단서·힌트 본문에 정답 코드가 들어가지 않는다', () => {
  for (let i = 0; i < 20; i++) {
    const g = genGame(`leak-${i}`);
    const texts = [...g.stages.flatMap(s => [...s.props.map(p => p.body), ...s.hints]),
      ...g.hidden.map(h => h.body)];
    for (const stage of g.stages)
      for (const text of texts) assert.ok(!text.includes(stage.code), `seed leak-${i}`);
  }
});

/* ---------- 실명 정책 (팬 메이드, 로고/얼굴 없음) ---------- */

test('팀·선수는 실제 이름으로 복원됐다', () => {
  assert.deepStrictEqual(TEAMS, ['삼성', '롯데', 'NC', '키움']);
  assert.deepStrictEqual(PLAYERS, ['박철순', '김영신', '김유동', '정수빈', '오재일', '김동주']);
  assert.deepStrictEqual(ENTRIES, [...PLAYERS, ...TEAMS]);
});

test('단서에는 실제 이름이 있고 가상 이름이 남아 있지 않다', () => {
  const virtual = ['네이비팀', '레드팀', '그린팀', '골드팀', '한도윤', '서민재', '윤태오', '강하린', '문재혁', '오세준'];
  let sawReal = false;
  for (let i = 0; i < 10; i++) {
    const g = genGame(`real-${i}`);
    const texts = [...g.stages.flatMap(s => [...s.props.map(p => `${p.title} ${p.body}`), ...s.hints]),
      ...g.hidden.map(h => `${h.title} ${h.body}`), g.roster.join(' ')];
    for (const text of texts)
      for (const word of virtual) assert.ok(!text.includes(word), `${word} in: ${text}`);
    if (texts.some(t => t.includes('삼성') || t.includes('박철순'))) sawReal = true;
  }
  assert.ok(sawReal, '실제 구단/선수 이름이 단서에 보여야 한다');
});

test('초성 포스터는 실제 선수 이름의 초성을 쓴다', () => {
  const initials = ['ㅂㅊㅅ', 'ㄱㅇㅅ', 'ㄱㅇㄷ', 'ㅈㅅㅂ', 'ㅇㅈㅇ', 'ㄱㄷㅈ'];
  for (let i = 0; i < 10; i++) {
    const body = genGame(`ini-${i}`).stages[0].props[2].body;
    assert.ok(initials.some(x => body.includes(`「 ${x} 」`)), body);
  }
});

/* ---------- 기존 판정 유지 ---------- */

test('열린 구역 단서는 본문이 오고 내부 digit/name은 새지 않는다', async () => {
  const { sessionId } = await create();
  const r = await req('GET', `/api/session/${sessionId}/prop?stage=0&index=0`);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(typeof r.body.body, 'string');
  assert.strictEqual(r.body.digit, undefined);
  assert.strictEqual(r.body.name, undefined);
});

test('열리지 않은 구역 단서는 403이다', async () => {
  const { sessionId } = await create();
  const r = await req('GET', `/api/session/${sessionId}/prop?stage=1&index=0`);
  assert.strictEqual(r.status, 403);
});

test('정답 코드는 단계를 넘기고 코드표 확정은 유지되며 보상을 준다', async () => {
  const { sessionId } = await create();
  const s = internal(sessionId);
  const placed = await req('POST', `/api/session/${sessionId}/codeboard`, { placement: s.game.codeTable });
  assert.strictEqual(placed.body.correct, true);
  assert.strictEqual(placed.body.state.codeAligned, true);
  const r = await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, 0) });
  assert.strictEqual(r.body.correct, true);
  assert.strictEqual(r.body.state.stage, 1);
  assert.strictEqual(r.body.state.codeAligned, true, '코드표는 한 번 확정하면 다시 조합하지 않는다');
  const table = await req('GET', `/api/session/${sessionId}/codetable`);
  assert.strictEqual(table.body.aligned, true);
  assert.deepStrictEqual(table.body.codeTable, s.game.codeTable);
  assert.ok(r.body.reward && r.body.reward.title.includes('황동 열쇠'));
  assert.strictEqual(r.body.state.inventory.length, 1);
  assert.strictEqual(r.body.state.inventory[0].stage, 0);
});

test('단계 보상 연쇄: 금고→서랍→캐비닛→출구 보상이 다음 단계를 돕는다', async () => {
  const { sessionId } = await create('reward-01');
  const s = internal(sessionId);
  const expectedNames = [s.game.stages[1].props[0].name, s.game.stages[2].props[1].name, s.game.stages[3].chainOpp];
  for (let stage = 0; stage < 3; stage++) {
    const r = await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, stage) });
    assert.strictEqual(r.body.correct, true);
    assert.ok(r.body.reward.body.includes(expectedNames[stage]),
      stage + '단계 보상은 다음 단계 이름 ' + expectedNames[stage] + '을 알려줘야 한다');
    assert.ok(!r.body.reward.body.includes(codeOf(sessionId, stage + 1)), '보상에 다음 정답 코드가 있으면 안 된다');
    assert.strictEqual(r.body.state.inventory.length, stage + 1);
  }
  const last = await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, 3) });
  assert.strictEqual(last.body.state.win, true);
  assert.strictEqual(last.body.state.inventory.length, 4);
});

test('여러 시드에서 보상 이름이 실제 다음 단계 정답 이름과 일치한다', () => {
  for (let i = 0; i < 30; i++) {
    const g = genGame('reward-seed-' + i);
    assert.ok(g.rewards[0].body.includes(g.stages[1].props[0].name));
    assert.ok(g.rewards[1].body.includes(g.stages[2].props[1].name));
    assert.ok(g.rewards[2].body.includes(g.stages[3].chainOpp));
    g.rewards.forEach((r, stage) => assert.ok(!r.body.includes(g.stages[stage].code)));
  }
});

test('오답 코드는 30초 페널티와 wrong 카운트를 남긴다', async () => {
  const { sessionId } = await create();
  const s = internal(sessionId);
  const endsAt = s.endsAt;
  const r = await req('POST', `/api/session/${sessionId}/attempt`, { code: wrongCode(codeOf(sessionId, 0)) });
  assert.strictEqual(r.body.correct, false);
  assert.strictEqual(r.body.penaltySec, 30);
  assert.strictEqual(s.endsAt, endsAt - 30000);
  assert.strictEqual(r.body.state.wrong, 1);
  assert.deepStrictEqual(r.body.state.attempts, [1, 0, 0, 0]);
});

test('형식이 틀린 코드는 400이고 페널티가 없다', async () => {
  const { sessionId } = await create();
  const s = internal(sessionId);
  const endsAt = s.endsAt;
  for (const code of ['12', 'abcd', '', 123]) {
    const r = await req('POST', `/api/session/${sessionId}/attempt`, { code });
    assert.strictEqual(r.status, 400, `code=${code}`);
  }
  assert.strictEqual(s.endsAt, endsAt);
  assert.strictEqual(s.wrong, 0);
});

test('오답 5회면 잠기고 잠금 중에는 정답도 429다', async () => {
  const { sessionId } = await create();
  const wrong = wrongCode(codeOf(sessionId, 0));
  let last;
  for (let i = 0; i < 5; i++) last = await req('POST', `/api/session/${sessionId}/attempt`, { code: wrong });
  assert.strictEqual(last.body.lockout, true);
  assert.deepStrictEqual(last.body.state.attempts, [0, 0, 0, 0]);
  assert.ok(last.body.state.lockoutSec > 0);
  const r = await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, 0) });
  assert.strictEqual(r.status, 429);
});

test('힌트는 60초 페널티로 단계가 오르고 3회까지만 된다', async () => {
  const { sessionId } = await create();
  const s = internal(sessionId);
  const endsAt = s.endsAt;
  for (let lv = 1; lv <= 3; lv++) {
    const r = await req('POST', `/api/session/${sessionId}/hint`, {});
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.level, lv);
    assert.strictEqual(r.body.penaltySec, 60);
    assert.strictEqual(typeof r.body.hint, 'string');
  }
  assert.strictEqual(s.endsAt, endsAt - 180000);
  assert.strictEqual(s.hintsUsed, 3);
  const r = await req('POST', `/api/session/${sessionId}/hint`, {});
  assert.strictEqual(r.status, 409);
});

test('코드판 배치 전에는 코드표가 내려가지 않는다', async () => {
  const { sessionId } = await create();
  const r = await req('GET', `/api/session/${sessionId}/codetable`);
  assert.strictEqual(r.body.aligned, false);
  assert.strictEqual(r.body.codeTable, undefined);
  assert.deepStrictEqual([...r.body.names].sort(), [...ENTRIES].sort());
});

test('저장된 코드판의 비교 문구만 새 표현으로 표시한다', async () => {
  const { sessionId } = await create('clarity-check');
  const s = internal(sessionId);
  const old = s.codeBoard.clues.find(c => c.kind === 'diff');
  assert.ok(old);
  const saved = { ...old, text: '저장된 이전 표현' };
  Object.assign(old, saved);
  const r = await req('GET', `/api/session/${sessionId}/codetable`);
  assert.strictEqual(r.status, 200);
  const shown = r.body.clues.find(c => c.kind === 'diff');
  assert.ok(shown.stamp);
  const { stamp, ...shownClue } = shown;
  assert.deepStrictEqual(shownClue, {
    ...saved, text: `${saved.a}의 숫자는 ${saved.b}의 숫자보다 ${saved.v}만큼 더 크다.`,
  });
  assert.deepStrictEqual(old, saved);
});

test('코드판 오답 배치는 15초 페널티, 정답 배치는 코드표를 공개한다', async () => {
  const { sessionId } = await create();
  const s = internal(sessionId);
  const rotated = {};
  for (const e of ENTRIES) rotated[e] = (s.game.codeTable[e] + 1) % 10;
  const endsAt = s.endsAt;
  const wrong = await req('POST', `/api/session/${sessionId}/codeboard`, { placement: rotated });
  assert.strictEqual(wrong.body.correct, false);
  assert.strictEqual(wrong.body.penaltySec, 15);
  assert.strictEqual(s.endsAt, endsAt - 15000);
  const right = await req('POST', `/api/session/${sessionId}/codeboard`, { placement: s.game.codeTable });
  assert.strictEqual(right.body.correct, true);
  const table = await req('GET', `/api/session/${sessionId}/codetable`);
  assert.strictEqual(table.body.aligned, true);
  assert.deepStrictEqual(table.body.codeTable, s.game.codeTable);
});

test('숫자 타일이 겹친 배치는 400이다', async () => {
  const { sessionId } = await create();
  const placement = {};
  for (const e of ENTRIES) placement[e] = 0;
  const r = await req('POST', `/api/session/${sessionId}/codeboard`, { placement });
  assert.strictEqual(r.status, 400);
});

test('코드판 오답 3회면 코드판이 잠긴다', async () => {
  const { sessionId } = await create();
  const s = internal(sessionId);
  const rotated = {};
  for (const e of ENTRIES) rotated[e] = (s.game.codeTable[e] + 1) % 10;
  let last;
  for (let i = 0; i < 3; i++)
    last = await req('POST', `/api/session/${sessionId}/codeboard`, { placement: rotated });
  assert.strictEqual(last.body.lockout, true);
  assert.ok(last.body.state.codeLockoutSec > 0);
  const r = await req('POST', `/api/session/${sessionId}/codeboard`, { placement: s.game.codeTable });
  assert.strictEqual(r.status, 429);
});

test('제한시간이 지나면 패배로 끝나고 코드가 공개된다', async () => {
  const { sessionId } = await create();
  internal(sessionId).endsAt = Date.now() - 1000;
  const r = await req('GET', `/api/session/${sessionId}/state`);
  assert.strictEqual(r.body.state.over, true);
  assert.strictEqual(r.body.state.win, false);
  assert.strictEqual(r.body.state.remainingSec, 0);
  assert.deepStrictEqual(r.body.state.codes.map(c => c.code),
    internal(sessionId).game.stages.map(s => s.code));
  const attempt = await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, 0) });
  assert.strictEqual(attempt.status, 409);
});

test('끝난 게임에서는 도구를 쓸 수 없다', async () => {
  const { sessionId } = await create();
  internal(sessionId).endsAt = Date.now() - 1000;
  const r = await req('POST', `/api/session/${sessionId}/tool`, { stage: 0, tool: toolOf(sessionId, 0) });
  assert.strictEqual(r.status, 409);
  assert.deepStrictEqual(r.body.state.hiddenFound, [false, false, false, false]);
});

test('네 단계를 모두 열면 승리로 끝나고 코드가 공개된다', async () => {
  const { sessionId } = await create();
  let last;
  for (let stage = 0; stage < 4; stage++) {
    last = await req('POST', `/api/session/${sessionId}/attempt`, { code: codeOf(sessionId, stage) });
    assert.strictEqual(last.body.correct, true, `stage ${stage}`);
  }
  assert.strictEqual(last.body.state.over, true);
  assert.strictEqual(last.body.state.win, true);
  assert.deepStrictEqual(last.body.state.codes.map(c => c.code),
    internal(sessionId).game.stages.map(s => s.code));
});

test('10개 구단 모두 세션을 만들 수 있고 코드판 이름이 10개다', () => {
  const { TEAM_OPTIONS, genGame, genCodeBoard } = require('../server.js');
  assert.equal(TEAM_OPTIONS.length, 10);
  for (const t of TEAM_OPTIONS) {
    const g = genGame('team-seed-1', t.id);
    assert.equal(g.teamId, t.id);
    assert.equal(g.entries.length, 10);
    assert.equal(new Set(g.entries).size, 10);
    assert.equal(g.stages.length, 4);
    assert.ok(genCodeBoard(g, 'team-board').clues.length >= 6);
    assert.ok(g.story && g.story.headline && g.story.stadium && g.story.chapters.length === 4);
    assert.ok(g.stages.every(st => st.zone.includes('구역')));
    assert.ok(g.stages.flatMap(st => st.props).every(p => p.body && p.body.length > 20));
  }
});
