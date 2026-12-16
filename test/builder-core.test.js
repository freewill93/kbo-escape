'use strict';
const test = require('node:test');
const assert = require('node:assert');
const B = require('../js/builder-core.js');

test('기본 예시 초안은 검증을 통과한다', () => {
  const v = B.validateDraft(B.defaultDraft());
  assert.deepStrictEqual(v.errors, []);
});

test('공유 토큰 왕복과 정답 해시 판정', () => {
  const draft = B.defaultDraft();
  const token = B.encodeGame(B.draftToGame(draft));
  assert.ok(token.startsWith('g1.'));
  assert.ok(!token.includes('380'), '정답 원문이 토큰에 그대로 보이면 안 된다');
  const game = B.decodeGame(token);
  assert.strictEqual(game.t, draft.title);
  assert.strictEqual(game.s.length, 3);
  assert.ok(B.checkAnswer(game.s[0], '12'));   // calc 6+4+2
  assert.ok(B.checkAnswer(game.s[1], '380'));  // code
  assert.ok(B.checkAnswer(game.s[2], ' 경기 ')); // word 정규화
  assert.ok(!B.checkAnswer(game.s[1], '381'));
});

test('계산식 파서는 안전하게 평가한다', () => {
  assert.strictEqual(B.evalExpression('54-22-24'), 8);
  assert.strictEqual(B.evalExpression('(6+4)*2'), 20);
  assert.strictEqual(B.evalExpression('process.exit()'), null);
  assert.strictEqual(B.evalExpression('1;2'), null);
  assert.strictEqual(B.evalExpression(''), null);
});

test('코드판/선택지 검증과 판정', () => {
  const draft = B.defaultDraft();
  draft.stages = [
    { bg: 'room-locker', lock: '코드판', type: 'board', clue: '이름 옆 숫자를 단서대로 배치하라. 첫 이름이 가장 크다.', hint: '힌트', names: ['삼성', '롯데', 'NC', '키움'], answer: '3801' },
    { bg: 'room-dugout', lock: '선택', type: 'choice', clue: '마지막 아웃을 잡는 포지션은?', hint: '힌트', choices: ['투수', '포수'], correctIndex: 1 },
  ];
  assert.deepStrictEqual(B.validateDraft(draft).errors, []);
  const game = B.decodeGame(B.encodeGame(B.draftToGame(draft)));
  assert.ok(B.checkAnswer(game.s[0], '3801'));
  assert.ok(!B.checkAnswer(game.s[0], '3081'));
  assert.ok(B.checkAnswer(game.s[1], '1'));
  assert.ok(!B.checkAnswer(game.s[1], '0'));
});

test('잘못된 설정은 오류로 막는다', () => {
  const draft = B.defaultDraft();
  draft.stages[0].expression = '6++';
  draft.stages[1].answer = '12';
  draft.stages[1].clue = '';
  const v = B.validateDraft(draft);
  assert.ok(!v.ok);
  assert.ok(v.errors.length >= 3);
});

test('단서 속 정답과 힌트 없음은 경고한다', () => {
  const draft = B.defaultDraft();
  draft.stages = [{ bg: 'room-safe', lock: '금고', type: 'code', clue: '메모에 380이라고 적혀 있다.', hint: '', answer: '380' }];
  const v = B.validateDraft(draft);
  assert.ok(v.ok);
  assert.ok(v.warnings.length >= 2);
});

test('깨진 토큰은 거부한다', () => {
  assert.throws(() => B.decodeGame('hello'));
  assert.throws(() => B.decodeGame('g1.!!!'));
});
