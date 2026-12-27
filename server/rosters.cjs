'use strict';
const { validate } = require('../js/roster-core.js');
const rosterDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Seoul' });
const seed = validate(require('../assets/data/kbo-rosters.json'));
function createRosters({ store, auth, now = Date.now }) {
  return async (req, res, url, json, read) => {
    if (url.pathname === '/api/rosters') {
      if (req.method !== 'GET') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
      return json(res, 200, await store.getRoster() || seed);
    }
    if (req.method !== 'POST') return json(res, 405, { error: '허용되지 않은 메서드입니다.' });
    if (!auth.sameOrigin(req) || !(await auth.rosterAdmin(req))) return json(res, 403, { error: '명단 관리자만 갱신할 수 있습니다.' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'JSON 요청이 필요합니다.' });
    let snapshot;
    try { snapshot = validate(await read(req)); } catch (e) { return json(res, 422, { error: /^[\x00-\x7F]+$/.test(e.message) ? '명단 JSON 파일을 확인하세요.' : e.message }); }
    const today = rosterDate.format(now());
    if (snapshot.asOf > today) return json(res, 422, { error: '명단 기준 날짜는 오늘보다 늦을 수 없습니다.' });
    await store.setRoster(snapshot);
    return json(res, 200, snapshot);
  };
}
module.exports = { createRosters };
