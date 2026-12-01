'use strict';
/* server/server.cjs API 테스트 — node --test tests/server.test.cjs */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createServer } = require('../server/server.cjs');

let server;
let base;

before(async () => {
  server = createServer({ root: path.join(__dirname, '..') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});

after(() => server.close());

test('GET /api/rooms — 매니페스트를 돌려주고 모든 항목의 파일이 존재한다', async () => {
  const res = await fetch(base + '/api/rooms');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const manifest = await res.json();
  assert.ok(Array.isArray(manifest.rooms));
  assert.ok(manifest.rooms.length >= 1);
  assert.ok(manifest.rooms.every((r) => r.seed != null && r.file && Array.isArray(r.types)));
  const fs = require('node:fs');
  for (const r of manifest.rooms) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'build', 'rooms', r.file)), r.file + ' 파일이 있어야 한다');
  }
});

test('GET /api/rooms/:seed — 해당 시드의 방 JSON을 돌려준다', async () => {
  const list = await (await fetch(base + '/api/rooms')).json();
  const seed = list.rooms[0].seed;
  const res = await fetch(base + '/api/rooms/' + seed);
  assert.equal(res.status, 200);
  const room = await res.json();
  assert.equal(String(room.seed), String(seed));
  assert.ok(Array.isArray(room.stages) && room.stages.length === 4);
  assert.ok(room.codeTable && Object.keys(room.codeTable).length >= 1);
});

test('GET /api/rooms/:seed — 없는 시드는 404 JSON', async () => {
  const res = await fetch(base + '/api/rooms/4242424242');
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error, 'unknown seed');
});

test('GET /와 /play.html — 클라이언트 페이지를 서빙한다', async () => {
  for (const p of ['/', '/play.html']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.ok(html.includes('v2app.js'), p + '에 클라이언트 스크립트가 있어야 한다');
  }
  const css = await fetch(base + '/css/style.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  const js = await fetch(base + '/js/v2core.cjs');
  assert.equal(js.status, 200);
});

test('경로 이탈 시도는 root 밖 파일을 주지 않는다', async () => {
  const res = await fetch(base + '/..%2f..%2fetc%2fpasswd');
  assert.ok(res.status === 400 || res.status === 404);
  const body = await res.text();
  assert.ok(!body.includes('root:'), 'passwd 내용이 새면 안 된다');
});

test('GET이 아닌 메서드는 405', async () => {
  const res = await fetch(base + '/api/rooms', { method: 'POST', body: '{}' });
  assert.equal(res.status, 405);
});

test('없는 경로는 404', async () => {
  const res = await fetch(base + '/no-such-page');
  assert.equal(res.status, 404);
});

/* ---------- 2단계: 세션 + 서버측 정답 검증 ---------- */

const fs = require('node:fs');

function rawRoom(seed) {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'build', 'rooms', 'index.json'), 'utf8'));
  const entry = manifest.rooms.find((r) => String(r.seed) === String(seed));
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'build', 'rooms', entry.file), 'utf8'));
}

async function newSession(seed) {
  const res = await fetch(base + '/api/rooms/' + seed + '/session', { method: 'POST' });
  assert.equal(res.status, 200);
  return res.json();
}

test('세션 시작: 공개 뷰에 정답·미공개 힌트·퍼즐 내부가 없다', async () => {
  const manifest = await (await fetch(base + '/api/rooms')).json();
  const seed = manifest.rooms[0].seed;
  const raw = rawRoom(seed);
  const { sessionId, view } = await newSession(seed);
  assert.ok(sessionId && typeof sessionId === 'string');
  assert.equal(String(view.seed), String(seed));

  const blob = JSON.stringify(view);
  /* 구조적 누출 검사: 정답 필드·퍼즐 내부(keyItem/attributes/resolve/constraints)는 키 자체가 없어야 한다.
     정답 숫자 문자열은 코드표 값으로 공개되는 것이 정상이라 문자열 검사는 하지 않는다. */
  for (const key of ['"answer"', '"keyItem"', '"attributes"', '"resolve"', '"constraints"']) {
    assert.ok(!blob.includes(key), key + ' 키가 뷰에 새면 안 된다');
  }
  for (const s of raw.stages) {
    for (const h of s.hints || []) {
      assert.ok(!blob.includes(JSON.stringify(h.text)), '미공개 힌트가 새면 안 된다');
    }
  }
  assert.ok(view.props.every((p) => p.zone === 1), '처음엔 구역 1 소품만 보여야 한다');
  assert.equal(view.hints.revealed, 0);
  assert.equal(view.hints.texts.length, 0);
  assert.equal(view.current, 0);
  assert.equal(view.stageCount, 4);
});

test('정답 제출 플로우: 오답 카운트 → 정답 시 다음 구역 개방 → 최종 탈출', async () => {
  const manifest = await (await fetch(base + '/api/rooms')).json();
  const seed = manifest.rooms[0].seed;
  const raw = rawRoom(seed);
  const { sessionId } = await newSession(seed);
  const guess = (answer) => fetch(base + '/api/sessions/' + sessionId + '/guess', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answer }),
  }).then((r) => r.json());

  const answers = raw.stages.map((s) => s.answer);
  let wrong = '000';
  if (answers.includes(wrong)) wrong = '001';

  let r = await guess(wrong);
  assert.equal(r.result, 'wrong');
  assert.equal(r.attemptsLeft, raw.attemptLimit - 1 || 4);
  assert.equal(r.view.wrongTotal, 1);

  for (let i = 0; i < answers.length; i++) {
    r = await guess(answers[i]);
    assert.equal(r.result, 'correct', (i + 1) + '단계 정답');
    if (i === 0) {
      assert.ok(r.view.props.some((p) => p.zone === 2), '1단계를 열면 구역 2 소품이 보여야 한다');
      assert.equal(r.view.zonesOpen, 2);
    }
    const rblob = JSON.stringify(r);
    assert.ok(!rblob.includes('"answer"'), '응답에 정답 키가 새면 안 된다');
    assert.ok(!rblob.includes('"keyItem"'), '응답에 열쇠 항목 키가 새면 안 된다');
  }
  assert.equal(r.view.escaped, true);
  r = await guess('1');
  assert.equal(r.result, 'escaped');
});

test('오답 한도 누적 시 잠금 + 힌트 1단 자동 공개 (서버 검증)', async () => {
  const manifest = await (await fetch(base + '/api/rooms')).json();
  const seed = manifest.rooms[0].seed;
  const raw = rawRoom(seed);
  const { sessionId } = await newSession(seed);
  const guess = (a) => fetch(base + '/api/sessions/' + sessionId + '/guess', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answer: a }),
  }).then((r) => r.json());
  let wrong = '000';
  if (raw.stages[0].answer === wrong) wrong = '001';
  const limit = raw.attemptLimit || 5;
  let r;
  for (let i = 0; i < limit - 1; i++) r = await guess(wrong);
  assert.equal(r.result, 'wrong');
  r = await guess(wrong);
  assert.equal(r.result, 'locked');
  assert.equal(r.autoHint, true);
  assert.equal(r.view.hints.revealed, 1);
  assert.equal(r.view.hints.texts.length, 1);
  assert.equal(r.view.hints.texts[0], raw.stages[0].hints[0].text);
  assert.equal(r.view.stages[0].locked, true);
  r = await guess(raw.stages[0].answer);
  assert.equal(r.result, 'locked', '잠금 중에는 정답도 받지 않는다');
});

test('힌트: 1·2·3단 순서 공개, 이후 null. 공개분만 뷰에 담긴다', async () => {
  const manifest = await (await fetch(base + '/api/rooms')).json();
  const seed = manifest.rooms[0].seed;
  const raw = rawRoom(seed);
  const { sessionId } = await newSession(seed);
  const hint = () => fetch(base + '/api/sessions/' + sessionId + '/hint', { method: 'POST' }).then((r) => r.json());
  const total = raw.stages[0].hints.length;
  for (let t = 1; t <= total; t++) {
    const r = await hint();
    assert.equal(r.hint.tier, t);
    assert.equal(r.hint.text, raw.stages[0].hints[t - 1].text);
    assert.equal(r.view.hints.texts.length, t);
    const blob = JSON.stringify(r.view);
    for (let k = t; k < total; k++) {
      assert.ok(!blob.includes(JSON.stringify(raw.stages[0].hints[k].text)), '아직 안 연 힌트가 새면 안 된다');
    }
  }
  const r = await hint();
  assert.equal(r.hint, null);
});

test('없는 세션/시드는 404, 세션 GET으로 뷰를 다시 받는다', async () => {
  const bad = await fetch(base + '/api/sessions/nope/guess', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(bad.status, 404);
  const badSeed = await fetch(base + '/api/rooms/4242424242/session', { method: 'POST' });
  assert.equal(badSeed.status, 404);
  const manifest = await (await fetch(base + '/api/rooms')).json();
  const { sessionId } = await newSession(manifest.rooms[0].seed);
  const res = await fetch(base + '/api/sessions/' + sessionId);
  assert.equal(res.status, 200);
  const { view } = await res.json();
  assert.equal(view.stageCount, 4);
});
