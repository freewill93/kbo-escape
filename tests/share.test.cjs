const { test } = require('node:test');
const assert = require('node:assert/strict');
const Share = require('../js/share.js');
const Official = require('../js/official-rooms.js');
const Gen = require('../js/generator.js');

const spec = () => structuredClone(Official.SAMPLE_SPEC);

test('spec round-trips through the share payload including Korean text', () => {
  const payload = Share.encode(spec());
  assert.match(payload, /^[A-Za-z0-9_-]+$/);
  const back = Share.decode(payload);
  assert.deepEqual(back, spec());
});

test('share link carries the payload in the hash', () => {
  const link = Share.link(spec(), 'https://freewill93.github.io/kbo-escape/');
  assert.ok(link.startsWith('https://freewill93.github.io/kbo-escape/#room='));
  const parsed = Share.parseHash(link.split('#')[1]);
  assert.equal(parsed.view, 'shared');
  assert.equal(parsed.spec.title, '기록실의 마지막 봉투');
});

test('a share link rebuilds exactly the same room on the other side', () => {
  const a = Gen.buildRoom(spec()).room;
  const parsed = Share.parseHash(Share.link(spec(), 'https://x/').split('#')[1]);
  const b = Gen.buildRoom(parsed.spec).room;
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('share payload stays short enough for a URL', () => {
  const payload = Share.encode(spec());
  assert.ok(payload.length < 3000, 'payload ' + payload.length);
});

test('routes and broken payloads fall back safely', () => {
  assert.equal(Share.parseHash('').view, 'board');
  assert.equal(Share.parseHash('#/make').view, 'make');
  assert.equal(Share.parseHash('#/play/u-abc').id, 'u-abc');
  const broken = Share.parseHash('#room=%%%not-base64');
  assert.equal(broken.view, 'board');
  assert.ok(broken.error);
});
