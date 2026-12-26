'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createApp } = require('../server.js');
const { openRoomStore } = require('../server/room-store.cjs');
const { defaultDraft } = require('../js/builder-core.js');

const ORIGIN = 'https://escape.example.test';
const loginProvider = {
  async start({ state, nonce }) { return { url: `https://accounts.example.test/?state=${state}`, verifier: nonce }; },
  async complete({ code, verifier, nonce }) { assert.equal(verifier, nonce); return code; },
};
async function listen(opts) {
  const app = createApp({ origin: ORIGIN, ...opts });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  return {
    close: () => new Promise(resolve => app.close(resolve)),
    async request(path, { method = 'GET', cookie, body } = {}) {
      const headers = method === 'GET' ? {} : { origin: ORIGIN };
      if (cookie) headers.cookie = cookie;
      if (body) headers['content-type'] = 'application/json';
      const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
      return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text(), headers: r.headers };
    },
  };
}
async function login(app, user) {
  const start = await app.request('/account/google/start', { method: 'POST' });
  assert.equal(start.status, 200);
  const flow = start.headers.getSetCookie()[0];
  assert.match(flow, /HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
  const state = new URL(start.body.url).searchParams.get('state');
  const result = await app.request(`/account/google/callback?state=${state}&code=${user}`, { cookie: flow.split(';')[0] });
  assert.equal(result.headers.get('location'), '/builder.html');
  return result.headers.getSetCookie().find(c => c.startsWith('__Host-kbo_login=')).split(';')[0];
}

test('anonymous authoring stays unavailable without OAuth; guest health remains available', async t => {
  const app = await listen({}); t.after(app.close);
  assert.deepEqual((await app.request('/api/account')).body, { signedIn: false, loginAvailable: false });
  assert.equal((await app.request('/account/google/start', { method: 'POST' })).status, 503);
  assert.equal((await app.request('/api/maker/rooms')).status, 401);
  assert.equal((await app.request('/healthz')).status, 200);
});

test('creator saves a private preview and a durable public room; guest solves, revisits and earns rewards', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'kbo-rooms-'));
  const dbPath = join(dir, 'rooms.sqlite');
  let store = openRoomStore(dbPath), now = Date.now();
  let app = await listen({ store, now: () => now, provider: loginProvider });
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  const author = await login(app, 'example-author'), second = await login(app, 'example-other');
  assert.equal((await app.request('/api/account', { cookie: author })).body.signedIn, true);
  const draft = defaultDraft();
  const create = (published) => app.request('/api/maker/rooms', { method: 'POST', cookie: author, body: { draft, published } });
  const preview = await create(false); assert.equal(preview.status, 201);
  const previewPath = '/api/community/rooms/' + preview.body.id;
  assert.equal((await app.request(previewPath)).status, 404);
  assert.equal((await app.request(previewPath, { cookie: author })).body.t, draft.title);
  assert.deepEqual((await app.request('/api/maker/rooms', { cookie: second })).body.rooms, []);
  now += 3000;
  const pub = await create(true); assert.equal(pub.status, 201);
  const pubPath = '/api/community/rooms/' + pub.body.id;
  await app.close(); store.close();
  store = openRoomStore(dbPath); app = await listen({ store, now: () => now, provider: loginProvider });
  assert.equal((await app.request('/api/maker/rooms', { cookie: author })).body.rooms.length, 2);
  const metadata = (await app.request(pubPath)).body;
  assert.deepEqual(metadata.s[0], { l: draft.stages[0].lock });
  assert.deepEqual(Object.keys(metadata.ct).sort(), ['bc', 'names']);
  const play = await app.request(pubPath + '/session', { method: 'POST', body: {} });
  assert.equal(play.status, 201); assert.equal(play.body.state.active, null);
  const playPath = '/api/community/sessions/' + play.body.sid;
  const action = async (type, stage, fields = {}) => {
    const r = await app.request(playPath + '/' + type, { method: 'POST', body: { stage, ...fields } });
    assert.equal(r.status, 200); return r.body;
  };
  const gate = await action('board', 0, { placement: [...draft.codeTable.answer].map(Number) });
  assert.equal(gate.result, 'correct');
  assert.equal(gate.state.active.c, draft.stages[0].clue);
  assert.equal(gate.state.active.hint, undefined);
  const hint = await action('hint', 0);
  assert.equal(hint.state.remainingSec, 14 * 60);
  assert.equal(hint.state.active.hint, draft.stages[0].hint);
  assert.equal((await action('hint', 0)).state.remainingSec, 14 * 60);
  assert.equal((await action('guess', 0, { answer: '12' })).reward.t, draft.stages[0].rewardTitle);
  assert.equal((await action('revisit', 0)).clue.c, draft.stages[0].clue);
  assert.equal((await action('guess', 1, { answer: '380' })).state.active.hiddenClue, undefined);
  assert.equal((await action('tool', 2, { tool: 'driver' })).state.active.hiddenClue, draft.stages[2].hiddenClue);
  assert.equal((await action('guess', 2, { answer: '274' })).state.stage, 3);
  const victory = await action('guess', 3, { answer: '경기' });
  assert.equal(victory.state.win, true); assert.equal(victory.state.inventory.length, 4);
  assert.equal((await app.request('/api/maker/rooms/' + pub.body.id, { method: 'DELETE', cookie: author })).status, 200);
  assert.equal((await app.request(pubPath)).status, 404);
  assert.equal((await app.request('/api/account/logout', { method: 'POST', cookie: author })).body.signedIn, false);
  assert.equal((await app.request('/api/account', { cookie: author })).body.signedIn, false);
});
