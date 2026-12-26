(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KboRoster = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const TEAMS = Object.freeze({ kia: 'KIA 타이거즈', kt: 'KT 위즈', lg: 'LG 트윈스', nc: 'NC 다이노스', ssg: 'SSG 랜더스',
    doosan: '두산 베어스', lotte: '롯데 자이언츠', samsung: '삼성 라이온즈', kiwoom: '키움 히어로즈', hanwha: '한화 이글스' });
  const sourceHosts = new Set(['ko.wikipedia.org', 'en.wikipedia.org', 'www.wikidata.org']);
  const isName = /^(?:\p{L}|\p{M})[\p{L}\p{M} .’'·-]{0,19}$/u;
  function validate(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || typeof snapshot.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.asOf) ||
        !Array.isArray(snapshot.teams) || snapshot.teams.length !== Object.keys(TEAMS).length) throw Error('날짜와 10개 구단이 모두 필요합니다.');
    const date = new Date(snapshot.asOf + 'T00:00:00Z');
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== snapshot.asOf) throw Error('명단 기준 날짜를 확인하세요.');
    const seen = new Set();
    const teams = snapshot.teams.map(team => {
      if (!team || typeof team.id !== 'string' || !Object.hasOwn(TEAMS, team.id) || seen.has(team.id)) throw Error('구단 ID가 올바르지 않거나 중복됩니다.');
      seen.add(team.id);
      const label = TEAMS[team.id];
      if (!Array.isArray(team.names) || team.names.length < 10 || team.names.length > 120 || team.names.some(name => typeof name !== 'string')) throw Error(label + ': 이름을 10~120개 입력하세요.');
      const names = team.names.map(n => n.normalize('NFC').trim().replace(/ +/g, ' '));
      if (names.some(n => !isName.test(n) || n !== n.replace(/[ .’'·-]+$/, '')) || new Set(names.map(n => n.toLowerCase())).size !== names.length) throw Error(label + ': 이름 형식 또는 중복을 확인하세요.');
      if (!Array.isArray(team.sources) || team.sources.length < 2 || team.sources.length > 4 || new Set(team.sources).size !== team.sources.length) throw Error(label + ': 서로 다른 재사용 가능 출처 링크 2개 이상이 필요합니다.');
      const sources = team.sources.map(source => {
        if (typeof source !== 'string' || source.length > 600) throw Error(label + ': 출처 URL이 올바르지 않습니다.');
        let u; try { u = new URL(source); } catch (_) { throw Error(label + ': 출처 URL이 올바르지 않습니다.'); }
        if (u.protocol !== 'https:' || !sourceHosts.has(u.hostname) || u.username || u.password || u.port || !/^\/(wiki\/[^/]+|w\/index\.php)$/.test(u.pathname) ||
            (u.pathname === '/w/index.php' && !/^\d+$/.test(u.searchParams.get('oldid') || ''))) throw Error(label + ': Wikipedia 또는 Wikidata 문서 링크를 사용하세요.');
        return u.href;
      });
      if (new Set(sources.map(s => new URL(s).hostname)).size < 2) throw Error(label + ': 서로 다른 출처를 확인하세요.');
      return { id: team.id, names, sources };
    });
    return { asOf: snapshot.asOf, license: 'CC-BY-SA-4.0', teams };
  }
  function sample(names, limit = 16, rng = Math.random) {
    const xs = [...names];
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [xs[i], xs[j]] = [xs[j], xs[i]];
    }
    return xs.slice(0, limit);
  }
  return { TEAMS, validate, sample };
});
