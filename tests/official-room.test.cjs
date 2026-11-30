const { test } = require('node:test');
const assert = require('node:assert/strict');
const Official = require('../js/official-rooms.js');
const Gen = require('../js/generator.js');
const Ver = require('../js/verifier.js');

test('official sample keeps the four planned puzzle types in order', () => {
  const room = Gen.buildRoom(structuredClone(Official.SAMPLE_SPEC)).room;
  assert.deepEqual(room.stages.map(s => s.typeName), ['소거 추리', '순서 논리', '재배열 규칙', '연결 사슬']);
});

test('official sample answers trace back to the Doosan records in README', () => {
  const room = Gen.buildRoom(structuredClone(Official.SAMPLE_SPEC)).room;
  assert.deepEqual(room.stages[0].answer.terms, ['김유동']);   // 1982 한국시리즈 MVP
  assert.deepEqual(room.stages[1].answer.terms, ['2001']);     // 세 번째 우승 연도
  assert.deepEqual(room.stages[3].answer.terms, ['키움', '오재일']); // 2019 상대·MVP
  assert.equal(room.stages[3].answer.code.length, 4);
});

test('official sample is badged as verified official content', () => {
  const room = Gen.buildRoom(structuredClone(Official.SAMPLE_SPEC)).room;
  assert.equal(room.source, 'official');
  assert.equal(room.author.kind, 'official');
  assert.ok(room.stages.every(s => s.source === 'official'));
});

test('official sample passes every verification check', () => {
  const room = Gen.buildRoom(structuredClone(Official.SAMPLE_SPEC)).room;
  const v = Ver.verifyRoom(room);
  assert.equal(v.ok, true, JSON.stringify(v.results.filter(r => !r.pass), null, 1));
});

test('classic prototype card points at the untouched Doosan page', () => {
  assert.equal(Official.CLASSIC.href, 'doosan.html');
  assert.equal(Official.CLASSIC.stages, 3);
  assert.equal(Official.CLASSIC.source, 'official');
});
