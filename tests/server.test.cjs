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
