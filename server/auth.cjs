'use strict';
const { randomBytes, createHash } = require('node:crypto');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const opaque = () => randomBytes(32).toString('base64url');
const digest = token => createHash('sha256').update(token).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

function createAuth({ store, runtime, provider, origin, adminEmail, now = Date.now }) {
  const secure = origin.startsWith('https://');
  const email = typeof adminEmail === 'string' ? adminEmail.trim().toLowerCase() : '';
  const adminKey = email ? digest('roster-admin:' + email) : null;
  const authName = secure ? '__Host-kbo_login' : 'kbo_login';
  const flowName = secure ? '__Host-kbo_flow' : 'kbo_flow';
  const cookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  function read(req, name) {
    const value = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1);
    return value && TOKEN.test(value) ? value : null;
  }
  function identity(req) { const token = read(req, authName); return token ? store.identity(digest(token), now()) : undefined; }
  async function owner(req) { return (await identity(req))?.owner; }
  async function rosterAdmin(req) { return Boolean(adminKey && (await identity(req))?.adminKey === adminKey); }
  function sameOrigin(req) { return req.headers.origin === origin; }
  function redirect(res, location, cookies) {
    res.writeHead(303, { Location: location, 'Cache-Control': 'no-store', ...(cookies ? { 'Set-Cookie': cookies } : {}) });
    res.end();
  }
  async function handle(req, res, url, json) {
    switch (url.pathname) {
      case '/api/account':
        if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        return json(res, 200, { signedIn: Boolean(await owner(req)), loginAvailable: Boolean(provider) });
      case '/api/roster-admin/account':
        if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        return json(res, 200, { available: Boolean(adminKey && provider), authorized: await rosterAdmin(req) });
      case '/api/account/logout': {
        if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        if (!sameOrigin(req)) return json(res, 403, { error: '같은 사이트에서 다시 시도하세요.' });
        const token = read(req, authName);
        if (token) await store.removeSession(digest(token));
        res.setHeader('Set-Cookie', cookie(authName, '', 0));
        return json(res, 200, { signedIn: false });
      }
      case '/account/google/start': {
        if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        if (!sameOrigin(req)) return json(res, 403, { error: '같은 사이트에서 다시 시도하세요.' });
        const roster = url.searchParams.get('mode') === 'roster';
        if (!provider || (roster && !adminKey)) return json(res, 503, { error: 'Google 로그인이 아직 설정되지 않았습니다.' });
        if (await runtime.countFlows(now()) >= 1000) return json(res, 429, { error: '잠시 뒤 다시 시도하세요.' });
        const state = opaque(), nonce = opaque(), token = opaque();
        const { url: target, verifier } = await provider.start({ state, nonce, roster });
        await runtime.addFlow(digest(token), { state, nonce, verifier, roster, expires: now() + 10 * 60000 });
        res.setHeader('Set-Cookie', cookie(flowName, token, 600));
        return json(res, 200, { url: target });
      }
      case '/account/google/callback': {
        if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        const token = read(req, flowName), flow = token && await runtime.takeFlow(digest(token), now());
        const clear = cookie(flowName, '', 0);
        const code = url.searchParams.get('code');
        const dest = flow?.roster ? '/roster-admin.html' : '/builder.html';
        if (!provider || !flow || flow.state !== url.searchParams.get('state') || !code || code.length > 2048) {
          return redirect(res, dest + '?login=failed', clear);
        }
        try {
          const result = await provider.complete({ code, verifier: flow.verifier, nonce: flow.nonce });
          const sub = typeof result === 'string' ? result : result.sub;
          const canManage = flow.roster && Boolean(adminKey) && typeof result.verifiedEmail === 'string' && result.verifiedEmail.toLowerCase() === email;
          if (flow.roster && !canManage) return redirect(res, dest + '?login=denied', clear);
          const prior = read(req, authName);
          if (prior) await store.removeSession(digest(prior));
          const login = opaque();
          await store.prune(now());
          await store.addSession(digest(login), 'google:' + sub, now() + 7 * DAY, canManage ? adminKey : null);
          return redirect(res, dest, [clear, cookie(authName, login, 7 * DAY / 1000)]);
        } catch (_) { return redirect(res, dest + '?login=failed', clear); }
      }
      default:
        return json(res, 404, { error: '없는 경로입니다.' });
    }
  }
  return { handle, owner, rosterAdmin, sameOrigin };
}
module.exports = { createAuth, opaque };
