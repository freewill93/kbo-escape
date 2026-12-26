'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../server.js');
const { openRoomStore } = require('../server/room-store.cjs');
const { validate, sample, TEAMS } = require('../js/roster-core.js');
const { autoCodeTable, defaultDraft, validateDraft } = require('../js/builder-core.js');
const seed = require('../assets/data/kbo-rosters.json');
const ADMIN = 'roster-owner@example.test';
const ORIGIN = 'https://escape.example.test';
const provider = {
  async start({ state, nonce, roster }) { return { url: `https://accounts.example.test/?state=${state}&roster=${roster}`, verifier: nonce }; },
  async complete({ code }) {
    return { sub: 'fixture', ...({ other: { verifiedEmail: 'other@example.test' }, owner: { verifiedEmail: ADMIN } }[code] || {}) };
  },
};

async function serve(store) {
  const server = createApp({ origin: ORIGIN, store, provider, adminEmail: ADMIN });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    close: () => new Promise(resolve => server.close(resolve)),
    async request(path, { method = 'GET', body, cookie } = {}) {
      const headers = method === 'GET' ? {} : { origin: ORIGIN };
      if (body) headers['content-type'] = 'application/json';
      if (cookie) headers.cookie = cookie;
      const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
      return { status: r.status, data: await r.json().catch(() => null), headers: r.headers };
    },
  };
}
async function login(app, code, roster) {
  const start = await app.request('/account/google/start' + (roster ? '?mode=roster' : ''), { method: 'POST' });
  assert.equal(start.status, 200);
  const flow = start.headers.getSetCookie()[0].split(';')[0];
  const authUrl = new URL(start.data.url);
  assert.equal(authUrl.searchParams.get('roster'), String(roster));
  const reply = await app.request('/account/google/callback?state=' + authUrl.searchParams.get('state') + '&code=' + code, { cookie: flow });
  return { redirect: reply.headers.get('location'), login: reply.headers.getSetCookie().find(x => x.startsWith('__Host-kbo_login='))?.split(';')[0] };
}

test('curated snapshot covers all ten teams; distinct sampled names generate a playable board', () => {
  const normalized = validate(seed);
  assert.deepEqual(normalized.teams.map(t => t.id).sort(), Object.keys(TEAMS).sort());
  for (const t of normalized.teams) {
    assert.ok(t.names.length >= 30);
    const candidate = sample(t.names, 10);
    assert.equal(new Set(candidate).size, 10);
    assert.ok(candidate.every(n => t.names.includes(n)));
    const d = defaultDraft(); d.codeTable.names = candidate;
    autoCodeTable(d);
    assert.equal(validateDraft(d).ok, true, t.id);
  }
  const snapshot = structuredClone(seed); snapshot.teams[0].names.push(snapshot.teams[0].names[0]);
  assert.throws(() => validate(snapshot), /중복/);
});

test('only separate verified admin sign-in may replace the full roster; SQLite persists and migrates', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'kbo-roster-'));
  const path = join(dir, 'rooms.sqlite');
  const legacy = new DatabaseSync(path);
  legacy.exec('CREATE TABLE login_session (id TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL)'); legacy.close();
  let store = openRoomStore(path), app = await serve(store);
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.equal((await app.request('/api/rosters')).data.teams.length, 10);
  const next = structuredClone(seed); next.asOf = '2026-03-01';
  const save = cookie => app.request('/api/roster-admin/snapshot', { method: 'POST', body: next, cookie });
  assert.equal((await save()).status, 403);
  assert.equal((await login(app, 'other', true)).redirect, '/roster-admin.html?login=denied');
  assert.equal((await login(app, 'no_verified_email', true)).redirect, '/roster-admin.html?login=denied');
  const ordinary = await login(app, 'owner', false);
  assert.equal(ordinary.redirect, '/builder.html'); assert.equal((await save(ordinary.login)).status, 403);
  const admin = await login(app, 'owner', true);
  assert.equal(admin.redirect, '/roster-admin.html');
  assert.deepEqual((await app.request('/api/roster-admin/account', { cookie: admin.login })).data, { available: true, authorized: true });
  const invalid = await app.request('/api/roster-admin/snapshot', { method: 'POST', body: { asOf: next.asOf, teams: next.teams.slice(1) }, cookie: admin.login });
  assert.equal(invalid.status, 422);
  assert.equal((await app.request('/api/rosters')).data.asOf, seed.asOf);
  assert.equal((await save(admin.login)).status, 200);
  await app.close(); store.close(); store = openRoomStore(path); app = await serve(store);
  assert.equal((await app.request('/api/rosters')).data.asOf, next.asOf);
  assert.equal((await app.request('/api/account/logout', { method: 'POST', cookie: admin.login })).status, 200);
  assert.equal((await save(admin.login)).status, 403);
});
