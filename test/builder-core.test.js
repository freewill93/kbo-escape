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

test('기본 예시는 실제 구단명을 쓴다', () => {
  const text = JSON.stringify(B.defaultDraft());
  for (const real of ['삼성', '롯데', 'NC']) assert.ok(text.includes(real), real + '가 기본 예시에 있어야 한다');
  assert.ok(!text.includes('네이비팀'));
});

function hiddenDraft() {
  const draft = B.defaultDraft();
  draft.stages = [{
    bg: 'room-archive', lock: '기록함', type: 'hidden',
    clue: '기록 카드 뒷면에 희미한 자국이 있다. 알맞은 빛으로 비춰 숨은 메모를 확인하라.',
    hint: '보이지 않는 잉크를 드러내는 도구를 떠올리세요.',
    tool: 'uv', hiddenClue: 'UV 아래 메모: 키움 5점, 삼성 1점, 롯데 9점. 순서대로 눌러라.',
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
  assert.ok(st.hiddenClue.includes('키움'));
  assert.strictEqual(st.n, 3);
  // 틀린 도구: 안내만 있고 숨은 단서는 결과에 담기지 않는다
  const wrong = B.revealHidden(st, 'magnifier');
  assert.strictEqual(wrong.ok, false);
  assert.ok(wrong.message.includes('돋보기'));
  assert.ok(!JSON.stringify(wrong).includes('키움'));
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

/* ---------- 코드판 자동 생성 ---------- */
function autoBoardDraft(names) {
  const draft = B.defaultDraft();
  const stage = {
    bg: 'room-archive', lock: '코드판', type: 'board', clue: '', hint: '클루를 하나씩 대입해 보세요.',
    names: names || [...B.DEFAULT_BOARD_NAMES],
  };
  B.autoBoardStage(stage);
  draft.stages = [stage];
  return draft;
}
/* 생성기와 별개로, 공개 클루 문장 구조만으로 해를 세는 독립 검증(백트래킹). */
function bruteForceSolutions(names, clues) {
  const placement = {}; const used = new Set(); let count = 0; const found = [];
  const order = [...names].sort((a, b) =>
    clues.filter(c => [c.a, c.b, c.c].includes(b)).length -
    clues.filter(c => [c.a, c.b, c.c].includes(a)).length);
  (function bt(i) {
    if (count >= 2) return;
    if (i === order.length) {
      if (clues.every(c => B.CodeBoard.clueSatisfied(c, placement))) {
        count++; found.push(names.map(n => placement[n]).join(''));
      }
      return;
    }
    for (let d = 0; d <= 9; d++) {
      if (used.has(d)) continue;
      placement[order[i]] = d; used.add(d);
      const partialOk = clues.every(c => {
        const vars = [c.a, c.b, c.c].filter(Boolean);
        return !vars.every(v => placement[v] !== undefined) || B.CodeBoard.clueSatisfied(c, placement);
      });
      if (partialOk) bt(i + 1);
      delete placement[order[i]]; used.delete(d);
      if (count >= 2) return;
    }
  })(0);
  return { count, found };
}

test('코드판 자동 생성: 이름 10개, 클루 6~8장, 유일해 보장', () => {
  const draft = autoBoardDraft();
  const st = draft.stages[0];
  assert.strictEqual(st.names.length, 10);
  assert.ok(st.boardClues.length >= 6 && st.boardClues.length <= 8);
  assert.match(st.answer, /^[0-9]{10}$/);
  assert.strictEqual(new Set(st.answer.split('')).size, 10);
  assert.deepStrictEqual(B.validateDraft(draft).errors, []);
  const clues = B.CodeBoard.expandClues(st.names, st.boardClues);
  const brute = bruteForceSolutions(st.names, clues);
  assert.strictEqual(brute.count, 1, '클루를 만족하는 배치는 정확히 하나여야 한다');
  assert.strictEqual(brute.found[0], st.answer);
  // 어느 클루도 이름 하나의 숫자를 직접 말하지 않는다
  for (const c of clues) assert.ok(!/의 숫자는 [0-9]다/.test(c.text), c.text);
});

test('코드판 자동 생성: 이름 변경이 클루 문장에 반영된다', () => {
  const custom = ['가람', '나래', '다온', '라온', '마루', '바람', '사라', '아라', '자라', '차라'];
  const draft = autoBoardDraft(custom);
  const texts = B.boardClueTexts(draft.stages[0]);
  assert.ok(texts.some(t => custom.some(n => t.includes(n))));
  assert.ok(!texts.some(t => t.includes('박철순')));
  // 생성 뒤 이름을 바꿔도 인덱스 기반 클루라 문장만 새 이름으로 바뀐다
  draft.stages[0].names[0] = '새이름';
  const renamed = B.boardClueTexts(draft.stages[0]);
  assert.ok(!renamed.some(t => t.includes('가람')));
  assert.deepStrictEqual(B.validateDraft(draft).errors, []);
});

test('코드판 정답 배치를 바꾸면 클루를 재생성해 유일해를 유지한다', () => {
  const draft = autoBoardDraft();
  const st = draft.stages[0];
  st.answer = '9876543210';
  B.regenerateBoardClues(st);
  assert.strictEqual(st.answer, '9876543210');
  assert.deepStrictEqual(B.validateDraft(draft).errors, []);
  const clues = B.CodeBoard.expandClues(st.names, st.boardClues);
  assert.strictEqual(bruteForceSolutions(st.names, clues).found[0], '9876543210');
  // 재생성 없이 정답만 바꾸면 검증이 막는다
  st.answer = '0123456789';
  assert.ok(B.validateDraft(draft).errors.some(e => e.includes('자동 생성')));
});

test('자동 생성 코드판 공유 링크 왕복: 클루와 판정이 유지된다', () => {
  const draft = autoBoardDraft();
  const st = draft.stages[0];
  const token = B.encodeGame(B.draftToGame(draft));
  assert.ok(token.startsWith('g1.'));
  const game = B.decodeGame(token);
  assert.deepStrictEqual(game.s[0].names, st.names);
  assert.deepStrictEqual(game.s[0].bc, st.boardClues);
  assert.ok(B.checkAnswer(game.s[0], st.answer));
  assert.ok(!B.checkAnswer(game.s[0], st.answer.split('').reverse().join('')));
  const clues = B.CodeBoard.expandClues(game.s[0].names, game.s[0].bc);
  assert.strictEqual(clues.length, st.boardClues.length);
  const placement = {}; st.names.forEach((n, i) => placement[n] = Number(st.answer[i]));
  assert.ok(clues.every(c => B.CodeBoard.clueSatisfied(c, placement)));
});

test('기존 수동 코드판 g1 링크(bc 없음)는 그대로 열린다', () => {
  const salt = '0123456789abcdef';
  const legacy = {
    v: 1, t: '옛 코드판 게임', i: '인트로', m: 15, ib: 'room-locker', eb: 'room-dugout',
    s: [{ b: 'room-archive', l: '코드판', y: 'board', c: '단서대로 배치하라.', h: '힌트',
          names: ['삼성', '롯데', 'NC', '키움'],
          a: B.hashAnswer('3801', salt), k: salt, n: 4 }],
  };
  const game = B.decodeGame(B.encodeGame(legacy));
  assert.strictEqual(game.s[0].bc, undefined);
  assert.ok(B.checkAnswer(game.s[0], '3801'));
});

test('빌더 흐름: 이름 선택 -> 코드표 조합 -> 클루 -> 단계 이름 조합 활용', () => {
  const draft = B.defaultDraft();
  // 후보 풀에서 다른 이름 10개 선택
  draft.codeTable = { names: ['양의지', '김재호', '허경민', '박철순', '정수빈', '두산', 'LG', 'KT', 'SSG', '한화'], answer: '', clues: [] };
  assert.ok(B.validateDraft(draft).errors.some(e => e.includes('코드표')));
  B.autoCodeTable(draft);
  const texts = B.codeTableClueTexts(draft);
  assert.ok(texts.length >= 6 && texts.length <= 8);
  assert.strictEqual(B.CodeBoard.countSolutions(draft.codeTable.clues, 2), 1, '클루 유일해');
  const placement = {};
  draft.codeTable.names.forEach((n, i) => placement[n] = Number(draft.codeTable.answer[i]));
  assert.ok(B.CodeBoard.expandClues(draft.codeTable.names, draft.codeTable.clues)
    .every(c => B.CodeBoard.clueSatisfied(c, placement)), '클루가 정답 배치를 만족');
  // 단계 정답을 이름 조합으로 고르면 코드표 숫자로 변환된다
  draft.stages = [{
    bg: 'room-safe', lock: '금고', type: 'code',
    clue: '메모에 적힌 이름 세 개를 코드표 숫자로 바꿔라.', hint: '코드표를 조회하세요.',
    answer: '', answerNames: ['양의지', '두산', 'LG'],
    rewardTitle: '황동 열쇠', rewardBody: '금고 안 열쇠로 서랍을 열 수 있다.',
  }, {
    bg: 'room-archive', lock: '서랍', type: 'code',
    clue: '열쇠로 연 서랍 안 카드 숫자를 순서대로 눌러라.', hint: '카드 순서대로.',
    answer: '123', rewardTitle: '배지', rewardBody: '탈출했다.',
  }];
  assert.deepStrictEqual(B.validateDraft(draft).errors, []);
  const expected = B.namesToCode(draft, ['양의지', '두산', 'LG']);
  assert.strictEqual(expected.length, 3);
  const game = B.decodeGame(B.encodeGame(B.draftToGame(draft)));
  assert.deepStrictEqual(game.ct.names, draft.codeTable.names);
  assert.deepStrictEqual(game.ct.bc, draft.codeTable.clues);
  assert.strictEqual(game.ct.answer, undefined, '링크에 코드표 정답 배치가 들어가면 안 된다');
  assert.ok(B.checkAnswer(game.s[0], expected));
  assert.strictEqual(game.s[0].r.t, '황동 열쇠');
  assert.ok(game.s[0].r.b.includes('서랍'));
});

test('코드표 없는 옛 초안은 코드표 구성을 요구하고, ct 없는 옛 링크는 열린다', () => {
  const draft = B.defaultDraft();
  delete draft.codeTable;
  assert.ok(B.validateDraft(draft).errors.some(e => e.includes('코드표')));
  const salt = '0123456789abcdef';
  const legacy = { v: 1, t: '옛 게임', i: '', m: 15, ib: 'room-locker', eb: 'room-dugout',
    s: [{ b: 'room-safe', l: '금고', y: 'code', c: '단서', h: '', a: B.hashAnswer('380', salt), k: salt, n: 3 }] };
  const game = B.decodeGame(B.encodeGame(legacy));
  assert.strictEqual(game.ct, undefined);
  assert.ok(B.checkAnswer(game.s[0], '380'));
});

test('숫자 비교는 저장 형식과 상관없이 차이와 방향을 명확하게 표시한다', () => {
  const { expandClues, clarifyClue, clueSatisfied } = B.CodeBoard;
  const names = ['정수빈', '양의지'];
  const clues = expandClues(names, [[0, 0, 1], [2, 0, 1], [4, 0, 1, 3]]);
  assert.deepStrictEqual(clues.map(c => c.text), [
    '정수빈의 숫자는 홀수다.',
    '정수빈의 숫자는 양의지의 숫자보다 더 크다.',
    '정수빈의 숫자는 양의지의 숫자보다 3만큼 더 크다.',
  ]);
  for (const c of clues) {
    const stored = { ...c, text: '이전 표현' };
    const mapped = clarifyClue(stored);
    assert.deepStrictEqual(mapped, c);
    assert.strictEqual(stored.text, '이전 표현');
    assert.ok(clueSatisfied(mapped, { 정수빈: 7, 양의지: 4 }));
  }
  assert.strictEqual(clueSatisfied(clues[1], { 정수빈: 4, 양의지: 7 }), false);
  assert.strictEqual(clueSatisfied(clues[2], { 정수빈: 7, 양의지: 3 }), false);
});
