'use strict';
/* 서버 권위 동작 검증: 헬스체크·정적 서빙, 시드 재현, 도구(인벤토리) 사용, 4단계 전 구간 클리어.
   실행: node --test tests/   (의존성 없음) */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.PORT = '0';
const mod = require('../server.js');
const { server, sessions, createSession, publicState } = mod;

let BASE = '';

before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  BASE = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => server.close(resolve)));

async function api(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

async function startGame(seed, minutes = 20) {
  const r = await post('/api/session', { minutes, seed });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.sessionId;
  return { id, seed: r.data.seed, session: sessions.get(id) };
}

/* ---------- 배포 기본기 ---------- */
test('GET /healthz → 200 {"ok":true}', async () => {
  const r = await api('/healthz');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { ok: true });
});

test('GET / 는 v2 화면, /index.html 은 기존 프로토타입, server.js 는 숨김', async () => {
  const root = await api('/');
  assert.equal(root.status, 200);
  assert.match(String(root.headers.get('content-type')), /text\/html/);
  assert.match(root.data, /아카이브 룸 v2/);
  const old = await api('/index.html');
  assert.equal(old.status, 200);
  assert.doesNotMatch(old.data, /아카이브 룸 v2/);
  const src = await api('/server.js');
  assert.equal(src.status, 404);
});

/* ---------- 시드 재현 ---------- */
test('같은 시드는 같은 판(코드·코드표·첫 코드판)을 만든다', () => {
  const a = createSession(20, 'TESTSEED');
  const b = createSession(20, 'TESTSEED');
  assert.equal(a.seed, 'TESTSEED');
  assert.deepEqual(a.game.stages.map(s => s.code), b.game.stages.map(s => s.code));
  assert.deepEqual(a.game.codeTable, b.game.codeTable);
  assert.deepEqual(a.game.roster, b.game.roster);
  assert.deepEqual(a.codeBoard.clues.map(c => c.text), b.codeBoard.clues.map(c => c.text));
  assert.deepEqual(a.game.stages.map(s => s.hidden), b.game.stages.map(s => s.hidden));
});

test('시드가 다르면 판이 달라진다', () => {
  const sigs = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA'].map(seed => {
    const s = createSession(20, seed);
    return s.game.stages.map(x => x.code).join('/') + '|' + JSON.stringify(s.game.codeTable);
  });
  assert.equal(new Set(sigs).size, 4);
});

test('시드 입력은 정규화되고, 형식이 틀리면 400', async () => {
  const ok = await post('/api/session', { minutes: 20, seed: ' my seed! ' });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.seed, 'MYSEED');
  const short = await post('/api/session', { minutes: 20, seed: 'ab' });
  assert.equal(short.status, 400);
  const wrongType = await post('/api/session', { minutes: 20, seed: 1234 });
  assert.equal(wrongType.status, 400);
  const noSeed = await post('/api/session', { minutes: 20 });
  assert.equal(noSeed.status, 201);
  assert.match(noSeed.data.seed, /^[A-Z0-9]{6}$/);
});

test('같은 시드로 연 두 세션은 코드판 클루까지 같다', async () => {
  const a = await startGame('BOARDSEED');
  const b = await startGame('BOARDSEED');
  const ca = await api(`/api/session/${a.id}/codetable`);
  const cb = await api(`/api/session/${b.id}/codetable`);
  assert.equal(ca.status, 200);
  assert.deepEqual(ca.data.clues, cb.data.clues);
  assert.deepEqual(ca.data.names, cb.data.names);
});

/* ---------- 인벤토리·도구 사용 ---------- */
test('소품을 처음 열면 도구를 얻고, 두 번째부터는 다시 주지 않는다', async () => {
  const g = await startGame('ITEMSEED');
  const first = await api(`/api/session/${g.id}/prop?stage=0&index=0`);
  assert.equal(first.status, 200);
  assert.equal(first.data.foundItem.code, 'magnifier');
  assert.equal(first.data.style, 'newspaper');
  assert.deepEqual(first.data.state.inventory.map(i => i.code), ['magnifier']);
  const again = await api(`/api/session/${g.id}/prop?stage=0&index=0`);
  assert.equal(again.data.foundItem, null);
  assert.equal(again.data.state.inventory.length, 1);
});

test('얻지 못한 도구는 장착할 수 없다', async () => {
  const g = await startGame('ITEMSEED2');
  const r = await post(`/api/session/${g.id}/equip`, { item: 'uv' });
  assert.equal(r.status, 403);
  assert.equal(publicState(g.session).equipped, null);
});

test('도구를 장착하고 소품에 쓰면 숨은 글씨와 확인된 자리가 드러난다', async () => {
  const g = await startGame('HIDDENSEED');
  await api(`/api/session/${g.id}/prop?stage=0&index=0`); // 확대경 획득
  const equip = await post(`/api/session/${g.id}/equip`, { item: 'magnifier' });
  assert.equal(equip.status, 200);
  assert.equal(equip.data.state.equipped, 'magnifier');

  const use = await post(`/api/session/${g.id}/use`, { target: '0-2' });
  assert.equal(use.status, 200);
  assert.equal(use.data.result, 'reveal');
  assert.equal(use.data.reveal.slot, 2);
  assert.equal(use.data.reveal.digit, g.session.game.stages[0].code[2]);
  assert.equal(use.data.state.reveals.length, 1);
  assert.deepEqual(use.data.state.confirmed, [{ stage: 0, slot: 2, digit: g.session.game.stages[0].code[2] }]);

  const again = await post(`/api/session/${g.id}/use`, { target: '0-2' });
  assert.equal(again.data.result, 'already');
  assert.equal(again.data.state.reveals.length, 1);
});

test('도구가 맞지 않거나 아직 잠긴 구역이면 드러나지 않는다', async () => {
  const g = await startGame('HIDDENSEED2');
  await api(`/api/session/${g.id}/prop?stage=0&index=0`);
  await post(`/api/session/${g.id}/equip`, { item: 'magnifier' });
  const nothing = await post(`/api/session/${g.id}/use`, { target: 'zone-0' });
  assert.equal(nothing.data.result, 'nothing');
  assert.ok(nothing.data.line.length > 0);
  const locked = await post(`/api/session/${g.id}/use`, { target: 'zone-2' });
  assert.equal(locked.status, 403);
  const bad = await post(`/api/session/${g.id}/use`, { target: 'nonsense' });
  assert.equal(bad.status, 400);
});

test('장착을 풀면 사용할 수 없다', async () => {
  const g = await startGame('HIDDENSEED3');
  await api(`/api/session/${g.id}/prop?stage=0&index=0`);
  await post(`/api/session/${g.id}/equip`, { item: null });
  const r = await post(`/api/session/${g.id}/use`, { target: '0-2' });
  assert.equal(r.status, 409);
});

test('3단계에서 얻는 드라이버로 캐비닛 뒤판을 열 수 있다', async () => {
  const g = await startGame('DRILLSEED');
  const s = g.session;
  for (let stage = 0; stage < 2; stage++) {
    const r = await post(`/api/session/${g.id}/attempt`, { code: s.game.stages[stage].code });
    assert.equal(r.data.correct, true);
  }
  assert.equal(s.stage, 2);
  const prop = await api(`/api/session/${g.id}/prop?stage=2&index=1`);
  assert.equal(prop.data.foundItem.code, 'driver');
  await post(`/api/session/${g.id}/equip`, { item: 'driver' });
  const use = await post(`/api/session/${g.id}/use`, { target: 'zone-2' });
  assert.equal(use.data.result, 'reveal');
  assert.equal(use.data.reveal.digit, s.game.stages[2].code[2]);
});

/* ---------- 코드판·자물쇠 ---------- */
test('코드판 배치를 맞히면 코드표가 열리고, 틀리면 페널티', async () => {
  const g = await startGame('BOARDSEED2');
  const wrong = {};
  g.session.game.roster.forEach(n => wrong[n] = 0); // 0~9 순열 아님/오답
  const bad = await post(`/api/session/${g.id}/codeboard`, { placement: wrong });
  assert.equal(bad.status, 400); // 중복 숫자 → 형식 오류
  const shifted = {};
  mod.ENTRIES.forEach(e => { shifted[e] = (g.session.game.codeTable[e] + 1) % 10; });
  const near = await post(`/api/session/${g.id}/codeboard`, { placement: shifted });
  assert.equal(near.status, 200);
  assert.equal(near.data.correct, false);
  assert.equal(near.data.state.codeAligned, false);
  const right = {};
  mod.ENTRIES.forEach(e => { right[e] = g.session.game.codeTable[e]; });
  const ok = await post(`/api/session/${g.id}/codeboard`, { placement: right });
  assert.equal(ok.data.correct, true);
  const table = await api(`/api/session/${g.id}/codetable`);
  assert.equal(table.data.aligned, true);
  assert.deepEqual(table.data.codeTable, g.session.game.codeTable);
});

test('4단계 전 구간을 클리어하면 승리하고 코드가 공개된다', async () => {
  const g = await startGame('CLEARSEED', 15);
  const s = g.session;
  const codes = s.game.stages.map(st => st.code);
  for (let stage = 0; stage < 4; stage++) {
    const r = await post(`/api/session/${g.id}/attempt`, { code: codes[stage] });
    assert.equal(r.status, 200);
    assert.equal(r.data.correct, true, `${stage + 1}단계 ${codes[stage]} 실패`);
    assert.equal(r.data.state.stage, stage + 1);
  }
  const state = (await api(`/api/session/${g.id}/state`)).data.state;
  assert.equal(state.over, true);
  assert.equal(state.win, true);
  assert.deepEqual(state.codes.map(c => c.code), codes);
  // 종료 뒤에는 자물쇠 입력이 거절된다
  const afterEnd = await post(`/api/session/${g.id}/attempt`, { code: codes[3] });
  assert.equal(afterEnd.status, 409);
});

test('자물쇠를 열면 다음 코드판이 같은 시드에서 같은 순서로 나온다', async () => {
  const a = await startGame('SEQSEED');
  const b = await startGame('SEQSEED');
  const firstBoard = a.session.codeBoard.clues.map(c => c.text);
  await post(`/api/session/${a.id}/attempt`, { code: a.session.game.stages[0].code });
  await post(`/api/session/${b.id}/attempt`, { code: b.session.game.stages[0].code });
  const ca = await api(`/api/session/${a.id}/codetable`);
  const cb = await api(`/api/session/${b.id}/codetable`);
  assert.deepEqual(ca.data.clues, cb.data.clues);
  assert.notDeepEqual(ca.data.clues.map(c => c.text), firstBoard); // 1단계 판과는 다르다
});

test('오답은 시도 제한과 30초 잠금으로 이어진다', async () => {
  const g = await startGame('WRONGSEED');
  const code = g.session.game.stages[0].code;
  const wrong = String((Number(code[0]) + 1) % 10) + code.slice(1);
  let last;
  for (let i = 0; i < 5; i++) last = await post(`/api/session/${g.id}/attempt`, { code: wrong });
  assert.equal(last.data.correct, false);
  assert.equal(last.data.lockout, true);
  assert.ok(last.data.state.lockoutSec > 0);
  const blocked = await post(`/api/session/${g.id}/attempt`, { code });
  assert.equal(blocked.status, 429);
});
