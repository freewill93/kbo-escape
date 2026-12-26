'use strict';
const { randomBytes, createHash } = require('node:crypto');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const opaque = () => randomBytes(32).toString('base64url');
const digest = token => createHash('sha256').update(token).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

function createAuth({ store, provider, origin, now = Date.now }) {
  const secure = origin.startsWith('https://');
  const authName = secure ? '__Host-kbo_login' : 'kbo_login';
  const flowName = secure ? '__Host-kbo_flow' : 'kbo_flow';
  const pending = new Map();
  const cookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  function read(req, name) {
    const value = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1);
    return value && TOKEN.test(value) ? value : null;
  }
  function owner(req) { const token = read(req, authName); return token ? store.owner(digest(token), now()) : undefined; }
  function sameOrigin(req) { return req.headers.origin === origin; }
  function redirect(res, location, cookies) {
    res.writeHead(303, { Location: location, 'Cache-Control': 'no-store', ...(cookies ? { 'Set-Cookie': cookies } : {}) });
    res.end();
  }
  async function handle(req, res, url, json) {
    switch (url.pathname) {
      case '/api/account':
        if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        return json(res, 200, { signedIn: Boolean(owner(req)), loginAvailable: Boolean(provider) });
      case '/api/account/logout': {
        if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        if (!sameOrigin(req)) return json(res, 403, { error: '같은 사이트에서 다시 시도하세요.' });
        const token = read(req, authName);
        if (token) store.removeSession(digest(token));
        res.setHeader('Set-Cookie', cookie(authName, '', 0));
        return json(res, 200, { signedIn: false });
      }
      case '/account/google/start': {
        if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        if (!sameOrigin(req)) return json(res, 403, { error: '같은 사이트에서 다시 시도하세요.' });
        if (!provider) return json(res, 503, { error: 'Google 로그인이 아직 설정되지 않았습니다.' });
        for (const [key, flow] of pending) if (flow.expires <= now()) pending.delete(key);
        if (pending.size >= 1000) return json(res, 429, { error: '잠시 뒤 다시 시도하세요.' });
        const state = opaque(), nonce = opaque(), token = opaque();
        const { url: target, verifier } = await provider.start({ state, nonce });
        pending.set(digest(token), { state, nonce, verifier, expires: now() + 10 * 60000 });
        res.setHeader('Set-Cookie', cookie(flowName, token, 600));
        return json(res, 200, { url: target });
      }
      case '/account/google/callback': {
        if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
        const token = read(req, flowName), key = token && digest(token), flow = key && pending.get(key);
        if (flow) pending.delete(key);
        const clear = cookie(flowName, '', 0);
        const code = url.searchParams.get('code');
        if (!provider || !flow || flow.expires <= now() || flow.state !== url.searchParams.get('state') || !code || code.length > 2048) {
          return redirect(res, '/builder.html?login=failed', clear);
        }
        try {
          const sub = await provider.complete({ code, verifier: flow.verifier, nonce: flow.nonce });
          const prior = read(req, authName);
          if (prior) store.removeSession(digest(prior));
          const login = opaque();
          store.prune(now());
          store.addSession(digest(login), 'google:' + sub, now() + 7 * DAY);
          return redirect(res, '/builder.html', [clear, cookie(authName, login, 7 * DAY / 1000)]);
        } catch (_) { return redirect(res, '/builder.html?login=failed', clear); }
      }
      default:
        return json(res, 404, { error: '없는 경로입니다.' });
    }
  }
  return { handle, owner, sameOrigin };
}
module.exports = { createAuth, opaque };
