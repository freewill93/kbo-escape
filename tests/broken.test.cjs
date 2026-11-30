'use strict';
// 일부러 망가뜨린 방을 검증기가 반드시 거절하는지 확인한다. (순차 의존 / 유일성)
const test = require('node:test');
const assert = require('node:assert');
const g = require('../prototype/generator.cjs');

function baseRoom() {
  const res = g.generateRooms({ team: 'doosan', count: 1, seed: 42 });
  const r = (res.rooms || res)[0];
  return r.room || r;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const codes = (rep) => rep.errors.map((e) => e.code);

test('원본 방은 통과', () => assert.strictEqual(g.validateRoom(baseRoom()).ok, true));

test('순차 의존 위반(3단계 소품을 전부 구역 1로)', () => {
  const r = clone(baseRoom());
  r.stages[2].props.forEach((p) => { p.zone = 1; });
  assert.ok(codes(g.validateRoom(r)).includes('SEQ_DEPENDENCY'));
});

test('정답 변조(4단계 answer)', () => {
  const r = clone(baseRoom());
  const a = r.stages[3].answer;
  r.stages[3].answer = String((+a + 1) % 1000).padStart(a.length, '0');
  const c = codes(g.validateRoom(r));
  assert.ok(c.includes('ANSWER_UNIQUE') || c.includes('CODETABLE'));
});

test('유일성 위반(결정 제약 하나를 지우되 소품 id는 유지: 후보 2개 이상)', () => {
  const res = [];
  for (let n = 1; n <= 4; n++) {
    const r = clone(baseRoom());
    const s = r.stages[n - 1];
    if (!s.puzzle.constraints.length) continue;
    s.puzzle.constraints.pop();
    const rep = g.validateRoom(r);
    res.push(rep.ok);
    assert.strictEqual(rep.ok, false, `stage ${n}: 제약을 지웠는데 통과`);
  }
  assert.ok(res.length > 0);
});
