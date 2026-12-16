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
  assert.strictEqual(game.s.length, 4);
  assert.ok(B.checkAnswer(game.s[0], '12'));   // calc 6+4+2
  assert.ok(B.checkAnswer(game.s[1], '380'));  // code
  assert.ok(B.checkAnswer(game.s[2], '274'));  // hidden: 도구 공개 뒤 코드
  assert.ok(B.checkAnswer(game.s[3], ' 경기 ')); // word 정규화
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
    { bg: 'room-locker', lock: '코드판', type: 'board', clue: '이름 옆 숫자를 단서대로 배치하라. 첫 이름이 가장 크다.', hint: '힌트', names: ['네이비팀', '레드팀', '그린팀', '골드팀'], answer: '3801' },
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

test('기본 예시는 실제 구단명 없이 가상 팀명을 쓴다', () => {
  const text = JSON.stringify(B.defaultDraft());
  for (const real of ['삼성', '롯데', 'NC', '키움']) assert.ok(!text.includes(real), real + '가 기본 예시에 있으면 안 된다');
  assert.ok(text.includes('네이비팀'));
});

function hiddenDraft() {
  const draft = B.defaultDraft();
  draft.stages = [{
    bg: 'room-archive', lock: '기록함', type: 'hidden',
    clue: '기록 카드 뒷면에 희미한 자국이 있다. 알맞은 빛으로 비춰 숨은 메모를 확인하라.',
    hint: '보이지 않는 잉크를 드러내는 도구를 떠올리세요.',
    tool: 'uv', hiddenClue: 'UV 아래 메모: 골드팀 5점, 네이비팀 1점, 레드팀 9점. 순서대로 눌러라.',
    answer: '519',
  }];
  return draft;
}

test('hidden 틀 검증: 도구·숨은 단서·숫자 코드가 모두 필요하다', () => {
  assert.deepStrictEqual(B.validateDraft(hiddenDraft()).errors, []);
  const badTool = hiddenDraft(); badTool.stages[0].tool = 'hammer';
  assert.ok(B.validateDraft(badTool).errors.some(e => e.includes('도구')));
  const noClue = hiddenDraft(); noClue.stages[0].hiddenClue = '  ';
  assert.ok(B.validateDraft(noClue).errors.some(e => e.includes('숨은 단서')));
  const badCode = hiddenDraft(); badCode.stages[0].answer = '51';
  assert.ok(B.validateDraft(badCode).errors.some(e => e.includes('3~6자리')));
  const leak = hiddenDraft(); leak.stages[0].hiddenClue = '메모에 519라고 적혀 있다. 그대로 눌러라.';
  const v = B.validateDraft(leak);
  assert.ok(v.ok && v.warnings.some(w => w.includes('숨은 단서 안에 정답')));
});

test('hidden 왕복과 도구 공개 로직', () => {
  const game = B.decodeGame(B.encodeGame(B.draftToGame(hiddenDraft())));
  const st = game.s[0];
  assert.strictEqual(st.y, 'hidden');
  assert.strictEqual(st.tool, 'uv');
  assert.ok(st.hiddenClue.includes('골드팀'));
  assert.strictEqual(st.n, 3);
  // 틀린 도구: 안내만 있고 숨은 단서는 결과에 담기지 않는다
  const wrong = B.revealHidden(st, 'magnifier');
  assert.strictEqual(wrong.ok, false);
  assert.ok(wrong.message.includes('돋보기'));
  assert.ok(!JSON.stringify(wrong).includes('골드팀'));
  assert.strictEqual(B.revealHidden(st, 'hammer').ok, false);
  // 맞는 도구: 숨은 단서 공개, 그 뒤 코드 판정
  const right = B.revealHidden(st, 'uv');
  assert.strictEqual(right.ok, true);
  assert.strictEqual(right.hiddenClue, st.hiddenClue);
  assert.ok(B.checkAnswer(st, '519'));
  assert.ok(B.checkAnswer(st, ' 519 '));
  assert.ok(!B.checkAnswer(st, '591'));
  // hidden이 아닌 단계에는 공개할 것이 없다
  assert.strictEqual(B.revealHidden({ y: 'code' }, 'uv').ok, false);
});

test('hidden 데이터가 깨진 토큰은 거부한다', () => {
  const game = B.draftToGame(hiddenDraft());
  game.s[0].tool = 'hammer';
  assert.throws(() => B.decodeGame(B.encodeGame(game)));
  const game2 = B.draftToGame(hiddenDraft());
  game2.s[0].hiddenClue = '';
  assert.throws(() => B.decodeGame(B.encodeGame(game2)));
});

test('기존 g1 링크(hidden 없음)는 그대로 열린다', () => {
  // hidden 틀 도입 전 형태의 게임 데이터를 직접 만들어 구 링크를 흉내 낸다
  const salt = '0123456789abcdef';
  const legacy = {
    v: 1, t: '옛 게임', i: '인트로', m: 15, ib: 'room-locker', eb: 'room-dugout',
    s: [{ b: 'room-safe', l: '금고', y: 'code', c: '단서 문장입니다.', h: '힌트',
          a: B.hashAnswer('380', salt), k: salt, n: 3 }],
  };
  const game = B.decodeGame(B.encodeGame(legacy));
  assert.strictEqual(game.s.length, 1);
  assert.ok(B.checkAnswer(game.s[0], '380'));
  assert.ok(!B.checkAnswer(game.s[0], '381'));
});
