'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { server } = require('../server.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

let base;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});

test('쿠팡 배너는 HTML에 인라인 스크립트 없이 한 자리만 두고 js/partners.js로 붙인다', () => {
  const html = read('v2.html');
  assert.doesNotMatch(html, /<script[^>]+ads-partners\.coupang\.com/);
  assert.doesNotMatch(html, /new\s+PartnersCoupang/);
  assert.strictEqual((html.match(/id="partnersSlot"/g) || []).length, 1);
  assert.strictEqual((html.match(/id="partnersBanner"/g) || []).length, 1);
  assert.strictEqual((html.match(/id="endingPartnersAnchor"/g) || []).length, 1);
  assert.strictEqual((html.match(/js\/partners\.js/g) || []).length, 1);
  assert.ok(html.includes('이 배너는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받을 수 있습니다.'));
});

test('js/partners.js는 g.js를 한 번만 불러 한 컨테이너에 위젯을 붙인다', () => {
  const js = read('js/partners.js');
  assert.match(js, /https:\/\/ads-partners\.coupang\.com\/g\.js/);
  assert.match(js, /id:\s*1073081/);
  assert.match(js, /trackingCode:\s*'AF5516464'/);
  assert.match(js, /template:\s*'carousel'/);
  assert.match(js, /container:\s*banner/);
  assert.match(js, /if\s*\(started\)\s*return/);
  // g.js는 один 번만 주입한다
  assert.strictEqual((js.match(/SCRIPT_URL/g) || []).length, 2);
});

test('CSP는 쿠팡 리다이렉트 호스트만 최소 허용하고 script-src에 unsafe-inline·해시를 쓰지 않는다', async () => {
  const res = await fetch(base + '/');
  assert.strictEqual(res.status, 200);
  const csp = res.headers.get('content-security-policy') || '';
  const scriptSrc = (csp.match(/script-src ([^;]+)/) || [])[1] || '';
  assert.strictEqual(scriptSrc.trim(), "'self' https://ads-partners.coupang.com https://partners.coupangcdn.com");
  assert.doesNotMatch(scriptSrc, /unsafe-inline|unsafe-eval|sha256-/);
  const frameSrc = (csp.match(/frame-src ([^;]+)/) || [])[1] || '';
  assert.strictEqual(frameSrc.trim(), 'https://ads-partners.coupang.com');
  const connectSrc = (csp.match(/connect-src ([^;]+)/) || [])[1] || '';
  assert.ok(connectSrc.includes('https://logs-partners.coupang.com'));
  assert.ok(!connectSrc.includes('*.coupang.com'));
  const imgSrc = (csp.match(/img-src ([^;]+)/) || [])[1] || '';
  assert.ok(imgSrc.includes('https://logs-partners.coupang.com'));
  assert.ok(!imgSrc.includes('*.coupangcdn.com'));
  assert.ok(!csp.includes('unsafe-eval'));
});

test('partners.js는 서버 정적 경로로 제공된다', async () => {
  const res = await fetch(base + '/js/partners.js');
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /javascript/);
});
