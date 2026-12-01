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

test('유형 1 문장 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 1 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 72 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 1)) found = r;
  }
  assert.ok(found, '시드 42~71 중 유형 1 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 1);
  const listProp = s.props.find((p) => p.kind === 'list');
  // 문장의 첫 숫자를 바꾼다(구조화된 statements는 그대로)
  listProp.content = listProp.content.replace(/\d/, (d) => String(9 - Number(d)));
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 4 장부 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 4 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 72 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 4)) found = r;
  }
  assert.ok(found, '시드 42~71 중 유형 4 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 4);
  // 장부 B 소품 본문의 첫 숫자를 바꾼다(구조화된 entries는 그대로)
  const bId = s.puzzle.constraints.find((c) => c.kind === 'recordB').prop;
  const bProp = s.props.find((p) => p.id === bId);
  bProp.content = bProp.content.replace(/\d/, (d) => String(9 - Number(d)));
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 6 배정 단서 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 6 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 72 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 6)) found = r;
  }
  assert.ok(found, '시드 42~71 중 유형 6 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 6);
  // 단서 메모 소품 본문의 첫 숫자를 바꾼다(구조화된 constraints는 그대로)
  const clueId = s.puzzle.constraints[0].prop;
  const clueProp = s.props.find((p) => p.id === clueId);
  clueProp.content = clueProp.content.replace(/\d/, (d) => String(9 - Number(d)));
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 7 초성 카드 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 7 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 72 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 7)) found = r;
  }
  assert.ok(found, '시드 42~71 중 유형 7 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 7);
  // 선수 카드 목록 소품의 선수 이름 하나를 바꾼다(구조화된 personCards는 그대로)
  const listProp = s.props.find((p) => p.kind === 'list');
  listProp.content = listProp.content.replace(/— [가-힣]{2,4} 선수 카드/, '— 홍길동 선수 카드');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 9 선수 카드 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 9 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 72 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 9)) found = r;
  }
  assert.ok(found, '시드 42~71 중 유형 9 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 9);
  // 선수 카드 목록 소품의 이름 하나를 바꾼다(구조화된 nameList는 그대로)
  const listProp = s.props.find((p) => p.kind === 'list');
  listProp.content = listProp.content.replace(/· 1\. [가-힣]{2,4}/, '· 1. 홍길동');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 10 기록 카드 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 10 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 72 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 10)) found = r;
  }
  assert.ok(found, '시드 42~71 중 유형 10 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 10);
  // 기록 카드 소품의 한자 숫자 하나를 바꾼다(구조화된 cards는 그대로)
  const listProp = s.props.find((p) => p.kind === 'list');
  const swap = { '一': '二', '二': '三', '三': '四', '四': '五', '五': '六', '六': '七', '七': '八', '八': '九', '九': '十', '十': '一' };
  listProp.content = listProp.content.replace(/第([一二三四五六七八九十])位/, (m, d) => `第${swap[d]}位`);
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 13 암호문 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 13 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 13)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 13 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 13);
  // 암호문 소품 본문의 첫 아이콘을 바꾼다(구조화된 constraints는 그대로)
  const noteId = s.puzzle.constraints.find((c) => c.kind === 'cipherText').prop;
  const noteProp = s.props.find((p) => p.id === noteId);
  noteProp.content = noteProp.content.replace(/암호문: \S/, '암호문: ⭐');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 14 좌표 카드 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 14 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 14)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 14 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 14);
  // 좌표 카드 소품 본문의 열 글자를 바꾼다(구조화된 constraints는 그대로)
  const clueId = s.puzzle.constraints.find((c) => c.kind === 'coordinate').prop;
  const clueProp = s.props.find((p) => p.id === clueId);
  clueProp.content = clueProp.content.replace(/(가|나|다)열을 읽어라/, '마열을 읽어라');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 15 재배열 규칙 카드 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 15 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 15)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 15 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 15);
  // 규칙 카드 소품 본문의 '몇 번째' 숫자를 바꾼다(구조화된 constraints는 그대로)
  const ruleId = s.puzzle.constraints.find((c) => c.kind === 'rearrange').prop;
  const ruleProp = s.props.find((p) => p.id === ruleId);
  ruleProp.content = ruleProp.content.replace(/[0-9]번째 항목의 코드표/, '9번째 항목의 코드표');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 17 쪽지 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 17 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 17)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 17 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 17);
  // 쪽지 소품 본문의 명단 쪽(A/B)을 바꾼다(구조화된 constraints는 그대로)
  const clueId = s.puzzle.constraints.find((c) => c.kind === 'mismatch').prop;
  const clueProp = s.props.find((p) => p.id === clueId);
  clueProp.content = clueProp.content.replace(/그 자리의 [AB] 명단/, '그 자리의 C 명단');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 18 쪽지 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 18 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 18)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 18 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 18);
  // 쪽지 소품 본문의 꼬리표 색을 바꾼다(구조화된 constraints는 그대로)
  const clueId = s.puzzle.constraints.find((c) => c.kind === 'counttags').prop;
  const clueProp = s.props.find((p) => p.id === clueId);
  clueProp.content = clueProp.content.replace('빨간 꼬리표가 붙은', '초록 꼬리표가 붙은');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 16 규칙 카드 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 16 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 16)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 16 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 16);
  // 규칙 카드 소품 본문의 끝자리 숫자를 바꾼다(구조화된 constraints는 그대로)
  const clueId = s.puzzle.constraints.find((c) => c.kind === 'mirror').prop;
  const clueProp = s.props.find((p) => p.id === clueId);
  clueProp.content = clueProp.content.replace(/끝자리가 [0-9]인/, '끝자리가 99인');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 20 규칙 카드 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 20 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 20)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 20 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 20);
  // 규칙 카드 소품 본문의 시작 자리 숫자를 바꾼다(구조화된 constraints는 그대로)
  const clueId = s.puzzle.constraints.find((c) => c.kind === 'chain').prop;
  const clueProp = s.props.find((p) => p.id === clueId);
  clueProp.content = clueProp.content.replace(/자리 [0-9]에서 시작해/, '자리 9에서 시작해');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 8 용어판 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 8 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 8)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 8 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 8);
  // 용어판 소품 본문의 첫 해석 값을 바꾼다(구조화된 terms는 그대로)
  const termsProp = s.props.find((p) => p.title === '용어판');
  termsProp.content = termsProp.content.replace(/→ [0-9]/, '→ 9');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유형 19 녹음기 텍스트 변조(구조는 그대로, 소품 본문만 손댐)는 PROP_TEXT로 잡는다', () => {
  // 유형 19 단계를 가진 방을 찾는다
  let found = null;
  for (let seed = 42; seed < 92 && !found; seed++) {
    const res = g.generateRooms({ team: 'doosan', count: 1, seed });
    const r = (res.rooms || [])[0];
    if (r && r.stages.some((s) => s.typeId === 19)) found = r;
  }
  assert.ok(found, '시드 42~91 중 유형 19 방이 있어야 한다');
  const r = clone(found);
  const s = r.stages.find((st) => st.typeId === 19);
  // 녹음기 소품 본문의 첫 대조표 값을 바꾼다(구조화된 soundMap은 그대로)
  const recProp = s.props.find((p) => p.title === '녹음기');
  recProp.content = recProp.content.replace(/→ [0-9]/, '→ 9');
  const rep = g.validateRoom(r);
  assert.ok(codes(rep).includes('PROP_TEXT'), JSON.stringify(rep.errors));
});

test('유일성 위반(결정 제약 하나를 지우되 소품 id는 유지: 후보 2개 이상)', () => {
  // 단계마다 제약을 하나씩 지워 본다. 중복 제약이 있는 단계는 하나를 지워도 여전히
  // 유일할 수 있으므로, "어느 단계든 제거 하나가 반드시 잡힌다"를 확인한다.
  const caught = [];
  for (let n = 1; n <= 4; n++) {
    const s = baseRoom().stages[n - 1];
    for (let k = 0; k < s.puzzle.constraints.length; k++) {
      const r = clone(baseRoom());
      r.stages[n - 1].puzzle.constraints.splice(k, 1);
      if (!g.validateRoom(r).ok) { caught.push({ stage: n, removed: k }); break; }
    }
  }
  assert.ok(caught.length > 0, '어떤 단계에서도 제약 제거가 잡히지 않았다');
});
