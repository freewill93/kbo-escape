'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongodb');
const { createApp, deployment, genGame } = require('../server.js');
const { defaultDraft } = require('../js/builder-core.js');

const uri = process.env.KBO_TEST_MONGODB_URI;
const origin = 'https://escape.example.test';
const adminEmail = 'roster-owner@example.test';
const provider = {
  async start({ state, nonce }) { return { url: `https://accounts.example.test/?state=${state}`, verifier: nonce }; },
  async complete({ verifier, nonce, code }) { assert.equal(verifier, nonce); return { sub: 'mongo-test-creator', verifiedEmail: code === 'roster-admin' ? adminEmail : undefined }; },
};

async function serve(config, now) {
  const app = createApp({ ...config, provider, now: () => now.value });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}`;
  return {
    async close() { await new Promise(resolve => app.close(resolve)); await config.store.close(); },
    async request(path, { method = 'GET', cookie, body } = {}) {
      const headers = method === 'GET' ? {} : { origin };
      if (cookie) headers.cookie = cookie;
      if (body) headers['content-type'] = 'application/json';
      const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
      return { status: r.status, data: await r.json().catch(() => null), headers: r.headers };
    },
  };
}

test('MongoDB stores login, rooms and both game modes across app restarts', { skip: !uri, timeout: 45000 }, async t => {
  // Restrict this disposable, destructive integration suite to a local development process.
  assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost):[0-9]+\/?$/, 'Use an isolated local MongoDB process for this test.');
  const name = 'kbo_test_' + randomUUID().replace(/-/g, '');
  const env = { NODE_ENV: 'production', APP_ORIGIN: origin, GOOGLE_CLIENT_ID: 'local-test', GOOGLE_CLIENT_SECRET: 'local-test', MONGODB_URI: uri, MONGODB_DB: name, KBO_ROSTER_ADMIN_EMAIL: adminEmail };
  const clock = { value: Date.now() };
  const connect = async () => {
    const config = await deployment(env);
    assert.equal(config.mongo, true); assert.equal(config.host, '0.0.0.0');
    return serve(config, clock);
  };
  let app = await connect(), another;
  t.after(async () => {
    await Promise.all([app.close(), another?.close()]);
    const cleanup = await new MongoClient(uri).connect();
    try { await cleanup.db(name).dropDatabase(); } finally { await cleanup.close(); }
  });
  const call = (...args) => app.request(...args);
  const post = (path, body, cookie) => call(path, { method: 'POST', body, cookie });
  assert.equal((await call('/healthz')).status, 200);
  const start = await post('/account/google/start');
  assert.equal(start.status, 200);
  const flowCookie = start.headers.getSetCookie()[0].split(';')[0];
  const state = new URL(start.data.url).searchParams.get('state');
  await app.close(); app = await connect();
  const callback = await call(`/account/google/callback?state=${state}&code=fixture`, { cookie: flowCookie });
  assert.equal(callback.headers.get('location'), '/builder.html');
  const login = callback.headers.getSetCookie().find(c => c.startsWith('__Host-kbo_login=')).split(';')[0];
  assert.equal((await call('/api/account', { cookie: login })).data.signedIn, true);
  const draft = defaultDraft();
  const preview = await post('/api/maker/rooms', { draft, published: false }, login);
  assert.equal(preview.status, 201);
  assert.equal((await call('/api/community/rooms/' + preview.data.id)).status, 404);
  assert.equal((await call('/api/community/rooms/' + preview.data.id, { cookie: login })).status, 200);
  clock.value += 3000;
  const published = await post('/api/maker/rooms', { draft, published: true }, login);
  assert.equal(published.status, 201);
  const room = '/api/community/rooms/' + published.data.id;
  const guest = await post(room + '/session', {});
  assert.equal(guest.status, 201);
  const game = '/api/community/sessions/' + guest.data.sid;
  const classic = await post('/api/session', { minutes: 20, seed: 'atlas-test-seed' });
  assert.equal(classic.status, 201);
  const builtin = '/api/session/' + classic.data.sessionId;
  const puzzle = genGame('atlas-test-seed');
  assert.equal((await post(builtin + '/codeboard', { placement: puzzle.codeTable })).data.correct, true);
  assert.equal((await post(game + '/board', { stage: 0, placement: [...draft.codeTable.answer].map(Number) })).data.result, 'correct');
  await app.close(); app = await connect(); another = await connect();
  assert.equal((await call('/api/account', { cookie: login })).data.signedIn, true);
  assert.equal((await call('/api/maker/rooms', { cookie: login })).data.rooms.length, 2);
  assert.equal((await call(builtin + '/codetable')).data.aligned, true);
  assert.equal((await post(builtin + '/tool', { stage: 0, tool: puzzle.hidden[0].tool })).data.found, true);
  assert.equal((await post(builtin + '/hint', {})).data.level, 1);
  assert.equal((await post(builtin + '/attempt', { code: puzzle.stages[0].code })).data.state.stage, 1);
  const guess = { stage: 0, answer: '12' };
  const passes = await Promise.all([post(game + '/guess', guess), another.request(game + '/guess', { method: 'POST', body: guess })]);
  assert.deepEqual(passes.map(x => x.status).sort(), [200, 409]);
  assert.equal((await call(game)).data.state.inventory.length, 1);
  assert.equal((await post(game + '/revisit', { stage: 0 })).data.clue.c, draft.stages[0].clue);
  const hint = await post(game + '/hint', { stage: 1 });
  assert.equal(hint.data.state.hints, 1);
  assert.equal((await post(game + '/guess', { stage: 1, answer: '380' })).data.result, 'correct');
  assert.equal((await call(game)).data.state.active.hiddenClue, undefined);
  assert.equal((await post(game + '/tool', { stage: 2, tool: 'driver' })).data.result, 'found');
  assert.equal((await post(game + '/guess', { stage: 2, answer: '274' })).data.result, 'correct');
  assert.equal((await post(game + '/guess', { stage: 3, answer: '경기' })).data.state.win, true);
  assert.equal((await call('/api/maker/rooms/' + published.data.id, { method: 'DELETE', cookie: login })).status, 200);
  assert.equal((await call(room)).status, 404);
  assert.equal((await another.request(game)).status, 404);
  const adminStart = await post('/account/google/start?mode=roster');
  const adminState = new URL(adminStart.data.url).searchParams.get('state');
  const adminFlow = adminStart.headers.getSetCookie()[0].split(';')[0];
  const adminReply = await call(`/account/google/callback?state=${adminState}&code=roster-admin`, { cookie: adminFlow });
  assert.equal(adminReply.headers.get('location'), '/roster-admin.html');
  const admin = adminReply.headers.getSetCookie().find(c => c.startsWith('__Host-kbo_login=')).split(';')[0];
  assert.equal((await another.request('/api/roster-admin/account', { cookie: admin })).data.authorized, true);
  const { data: roster } = await call('/api/rosters');
  roster.teams[0].names[0] = '테스트선수';
  assert.equal((await post('/api/roster-admin/snapshot', roster, admin)).status, 200);
  assert.equal((await another.request('/api/rosters')).data.teams[0].names[0], '테스트선수');
  assert.equal((await post('/api/community/rooms/' + preview.data.id + '/session', {})).status, 404);
  const previewGame = await post('/api/community/rooms/' + preview.data.id + '/session', {}, login);
  assert.equal(previewGame.status, 201);
  const previewRun = '/api/community/sessions/' + previewGame.data.sid;
  assert.equal((await call(previewRun, { cookie: login })).status, 200);
  clock.value += 3 * 60 * 60 * 1000;
  // Clock-based expiry is independent of MongoDB's background TTL cleanup interval.
  assert.equal((await call(previewRun, { cookie: login })).status, 404);
  assert.equal((await post('/api/account/logout', undefined, login)).status, 200);
  assert.equal((await another.request('/api/account', { cookie: login })).data.signedIn, false);
});
