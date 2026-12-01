'use strict';
/** 생성기 v1 테스트 — node --test tests/generator.test.cjs */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { generateRooms, validateRoom, IMPLEMENTED_TYPES, liarClaimHolds, REARRANGE_RULES } = require('../prototype/generator.cjs');
const { createFactPool, VERIFICATION_GRADES } = require('../prototype/factpool.cjs');

const REPO_ROOT = path.join(__dirname, '..');

test('같은 시드는 같은 방을 만든다 (재현성)', () => {
  const a = generateRooms({ team: 'doosan', seed: 42, count: 2 });
  const b = generateRooms({ team: 'doosan', seed: 42, count: 2 });
  assert.deepEqual(a.failures, []);
  assert.equal(JSON.stringify(a.rooms), JSON.stringify(b.rooms));
  // 앞쪽 방은 count와 무관하게 동일해야 한다
  const c = generateRooms({ team: 'doosan', seed: 42, count: 3 });
  assert.equal(JSON.stringify(c.rooms.slice(0, 2)), JSON.stringify(a.rooms));
});

test('시드 42로 10방 연속 생성·검증 통과', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 10 });
  assert.deepEqual(failures, []);
  assert.equal(rooms.length, 10);
  for (const room of rooms) {
    const report = validateRoom(room);
    assert.deepEqual(report.errors, [], `seed=${room.seed}: ${JSON.stringify(report.errors)}`);
  }
});

test('모든 방이 4단계·힌트 3단·코드표 경유를 충족한다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 10 });
  assert.deepEqual(failures, []);
  const codesSeenAcrossRooms = new Set();
  for (const room of rooms) {
    assert.equal(room.version, 2);
    assert.equal(room.difficulty, 'easy');
    assert.equal(room.attemptLimit, 5);
    assert.equal(room.stages.length, 4);
    assert.deepEqual(room.stages.map((s) => s.unlock), ['safe', 'drawer', 'cabinet', 'exit']);
    // 유형 11 미사용 + 한 방의 4단계 유형은 구현 유형 중 서로 다른 4종이다
    const typeIds = room.stages.map((s) => s.typeId);
    for (const id of typeIds) assert.ok(id !== 11 && IMPLEMENTED_TYPES.includes(id));
    assert.equal(new Set(typeIds).size, 4, '한 방의 4단계 유형은 서로 달라야 한다');
    // 코드표: 값 중복 없음, 정답은 반드시 코드표 조회 결과
    const codes = Object.values(room.codeTable);
    assert.equal(new Set(codes).size, codes.length);
    assert.equal(codes.length, 6);
    for (const stage of room.stages) {
      assert.deepEqual(stage.hints.map((h) => h.tier), [1, 2, 3]);
      assert.ok(stage.hints.every((h) => h.text.trim().length > 0));
      assert.equal(stage.puzzle.resolve.kind, 'codetable');
      assert.ok(codes.includes(stage.answer), `stage ${stage.n} answer ${stage.answer}는 코드표 값이어야 한다`);
      assert.ok(stage.props.some((p) => p.kind === 'codetable'), '코드표 소품이 방 안에 있어야 한다');
    }
    // 한 방 안의 4개 자물쇠 정답 코드는 서로 겹치지 않는다
    assert.equal(new Set(room.stages.map((s) => s.answer)).size, 4);
    for (const code of codes) codesSeenAcrossRooms.add(code);
  }
});

test('코드표 값은 사실의 자연 수치(연도·순위·기록 값·연도 끝자리)와 겹치지 않는다', () => {
  const pool = createFactPool({ team: 'doosan' });
  const forbidden = pool.forbiddenNumbers();
  const { rooms } = generateRooms({ team: 'doosan', seed: 42, count: 10 });
  for (const room of rooms) {
    for (const code of Object.values(room.codeTable)) {
      const n = parseInt(code, 10);
      assert.ok(!forbidden.has(n), `코드 ${code}가 사실 유래 숫자와 겹친다`);
    }
  }
});

test('순차 의존 위반 방을 만들면 검증기가 잡아낸다', () => {
  const { rooms } = generateRooms({ team: 'doosan', seed: 42, count: 1 });
  const room = rooms[0];
  assert.deepEqual(validateRoom(room).errors, []);

  // 3단계의 결정 정보(구역 3 소품)를 구역 1로 옮겨 "구역 1~2만으로 정답 확정" 위반을 만든다
  const stage = room.stages[2];
  const decidingProps = stage.props.filter(
    (p) => stage.puzzle.constraints.some((c) => c.prop === p.id) && p.zone === stage.n
  );
  assert.ok(decidingProps.length >= 1, '3단계는 구역 3에 결정 정보 소품을 가져야 한다');
  for (const p of decidingProps) p.zone = 1;

  const report = validateRoom(room);
  assert.ok(
    report.errors.some((e) => e.code === 'SEQ_DEPENDENCY' && e.stage === 3),
    `순차 의존 위반이 잡혀야 한다: ${JSON.stringify(report.errors)}`
  );
});

test('힌트 사다리가 깨진 방은 검증기가 잡아낸다', () => {
  const { rooms } = generateRooms({ team: 'doosan', seed: 7, count: 1 });
  const room = rooms[0];
  room.stages[0].hints.splice(1, 1); // 2단 힌트 제거
  const report = validateRoom(room);
  assert.ok(report.errors.some((e) => e.code === 'HINTS'), JSON.stringify(report.errors));
});

test('유형 11을 핵심 자물쇠에 쓰면 검증기가 잡아낸다', () => {
  const { rooms } = generateRooms({ team: 'doosan', seed: 7, count: 1 });
  const room = rooms[0];
  room.stages[0].typeId = 11;
  const report = validateRoom(room);
  assert.ok(report.errors.some((e) => e.code === 'TYPE_BANNED'), JSON.stringify(report.errors));
});

test('코드표를 우회한 정답은 검증기가 잡아낸다', () => {
  const { rooms } = generateRooms({ team: 'doosan', seed: 7, count: 1 });
  const room = rooms[0];
  const stage = room.stages[0];
  const outsider = '000';
  assert.ok(!Object.values(room.codeTable).includes(outsider));
  stage.answer = outsider;
  const report = validateRoom(room);
  assert.ok(report.errors.some((e) => e.code === 'CODETABLE'), JSON.stringify(report.errors));
});

test('factsUsed에 verification과 source.url이 기록된다', () => {
  const { rooms } = generateRooms({ team: 'doosan', seed: 42, count: 10 });
  for (const room of rooms) {
    for (const stage of room.stages) {
      assert.ok(stage.factsUsed.length >= 1, `stage ${stage.n}: factsUsed가 비어 있다`);
      for (const f of stage.factsUsed) {
        assert.equal(typeof f.id, 'number');
        assert.ok(VERIFICATION_GRADES.includes(f.verification), `알 수 없는 등급: ${f.verification}`);
        assert.match(f.source, /^https?:\/\//);
      }
    }
  }
});

test('유형 1(거짓말쟁이) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const liarStages = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 1).map((s) => ({ room, stage: s }))
  );
  assert.ok(liarStages.length >= 1, '10방 중 적어도 하나는 유형 1을 포함해야 한다');
  for (const { room, stage } of liarStages) {
    assert.equal(stage.puzzle.format, 'liar');
    const cands = stage.puzzle.candidates;
    assert.equal(Object.keys(stage.puzzle.statements).length, cands.length);
    const refCs = stage.puzzle.constraints.filter((c) => c.kind === 'referenceFact');
    assert.equal(refCs.length, 1, '기준 카드 제약은 정확히 하나');
    // 기준 카드 소품은 반드시 그 단계 구역에 있다(순차 의존의 결정 정보)
    const refProp = stage.props.find((p) => p.id === refCs[0].prop);
    assert.ok(refProp, '기준 카드 소품이 있어야 한다');
    assert.equal(refProp.zone, stage.n);
    // 기준 사실 아래 거짓 문장은 정확히 하나이고 그것이 열쇠 항목이다
    const liars = cands.filter((it) => !liarClaimHolds(stage.puzzle.statements[it], refCs[0].fact));
    assert.deepEqual(liars, [stage.puzzle.resolve.keyItem]);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 4(모순 찾기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages4 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 4).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages4.length >= 1, '10방 중 적어도 하나는 유형 4를 포함해야 한다');
  for (const { room, stage } of stages4) {
    assert.equal(stage.puzzle.format, 'contradiction');
    const cands = stage.puzzle.candidates;
    assert.equal(Object.keys(stage.puzzle.recordA).length, cands.length);
    const rbCs = stage.puzzle.constraints.filter((c) => c.kind === 'recordB');
    assert.equal(rbCs.length, 1, '장부 B 제약은 정확히 하나');
    const bProp = stage.props.find((p) => p.id === rbCs[0].prop);
    assert.ok(bProp, '장부 B 소품이 있어야 한다');
    assert.equal(bProp.zone, stage.n);
    // 두 장부가 다른 항목은 정확히 하나이고 그것이 열쇠 항목이다
    const diffs = cands.filter((it) => {
      const ea = stage.puzzle.recordA[it];
      const eb = rbCs[0].entries[it];
      return !ea || !eb || ea.season !== eb.season || ea.rank !== eb.rank;
    });
    assert.deepEqual(diffs, [stage.puzzle.resolve.keyItem]);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 6(조건 표 맞추기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages6 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 6).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages6.length >= 1, '10방 중 적어도 하나는 유형 6을 포함해야 한다');
  for (const { room, stage } of stages6) {
    assert.equal(stage.puzzle.format, 'gridmatch');
    const cands = stage.puzzle.candidates;
    assert.equal(stage.puzzle.seasons.length, cands.length);
    assert.ok(stage.puzzle.constraints.length >= 1, '배정 단서가 있어야 한다');
    // 전체 단서를 적용하면 대상 시즌 봉투가 하나로 확정된다
    const { solveStage } = require('../prototype/generator.cjs');
    const full = solveStage(stage, stage.n);
    assert.deepEqual(full.items, [stage.puzzle.resolve.keyItem]);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 7(초성 복원) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages7 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 7).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages7.length >= 1, '10방 중 적어도 하나는 유형 7을 포함해야 한다');
  for (const { room, stage } of stages7) {
    assert.equal(stage.puzzle.format, 'choseong');
    const cands = stage.puzzle.candidates;
    assert.equal(Object.keys(stage.puzzle.personCards).length, cands.length);
    const hintCs = stage.puzzle.constraints.filter((c) => c.kind === 'choseongMatch');
    assert.equal(hintCs.length, 1, '초성 카드 제약은 정확히 하나');
    const hintProp = stage.props.find((p) => p.id === hintCs[0].prop);
    assert.ok(hintProp, '초성 카드 소품이 있어야 한다');
    assert.equal(hintProp.zone, stage.n);
    const { solveStage } = require('../prototype/generator.cjs');
    assert.deepEqual(solveStage(stage, stage.n).items, [stage.puzzle.resolve.keyItem]);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 9(첫소리 모으기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages9 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 9).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages9.length >= 1, '10방 중 적어도 하나는 유형 9를 포함해야 한다');
  for (const { room, stage } of stages9) {
    assert.equal(stage.puzzle.format, 'firstsounds');
    assert.ok(stage.puzzle.nameList.length >= 2, '선수 카드가 2장 이상이어야 한다');
    const ruleCs = stage.puzzle.constraints.filter((c) => c.kind === 'firstSounds');
    assert.equal(ruleCs.length, 1, '규칙 카드 제약은 정확히 하나');
    const ruleProp = stage.props.find((p) => p.id === ruleCs[0].prop);
    assert.ok(ruleProp, '규칙 카드 소품이 있어야 한다');
    assert.equal(ruleProp.zone, stage.n);
    const { solveStage } = require('../prototype/generator.cjs');
    assert.deepEqual(solveStage(stage, stage.n).items, [stage.puzzle.resolve.keyItem]);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 10(한자 숫자 읽기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages10 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 10).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages10.length >= 1, '10방 중 적어도 하나는 유형 10을 포함해야 한다');
  for (const { room, stage } of stages10) {
    assert.equal(stage.puzzle.format, 'hanja');
    const list = stage.puzzle.list;
    assert.ok(list.length >= 2, '기록 카드가 2장 이상이어야 한다');
    assert.equal(Object.keys(stage.puzzle.cards).length, list.length);
    const ruleCs = stage.puzzle.constraints.filter((c) => c.kind === 'hanjaRule');
    assert.equal(ruleCs.length, 1, '읽기 규칙 제약은 정확히 하나');
    const ruleProp = stage.props.find((p) => p.id === ruleCs[0].prop);
    assert.ok(ruleProp, '읽기 규칙 소품이 있어야 한다');
    assert.equal(ruleProp.zone, stage.n);
    // 합계 계산이 규칙대로 열쇠 항목을 가리킨다
    const sum = list.reduce((acc, it) => acc + stage.puzzle.cards[it].rank, 0);
    const k = ((sum - 1) % list.length) + 1;
    assert.equal(list[k - 1], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 13(치환 암호) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages13 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 13).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages13.length >= 1, '25방 중 적어도 하나는 유형 13을 포함해야 한다');
  for (const { room, stage } of stages13) {
    assert.equal(stage.puzzle.format, 'substitution');
    const noteCs = stage.puzzle.constraints.filter((c) => c.kind === 'cipherText');
    assert.equal(noteCs.length, 1, '암호문 제약은 정확히 하나');
    const noteProp = stage.props.find((p) => p.id === noteCs[0].prop);
    assert.ok(noteProp, '암호문 소품이 있어야 한다');
    assert.equal(noteProp.zone, stage.n);
    // 아이콘 ↔ 숫자 일대일 대응
    const digits = Object.values(stage.puzzle.mapping).map((m) => m.digit);
    assert.equal(new Set(digits).size, digits.length, '서로 다른 아이콘이 같은 숫자를 가리키면 안 된다');
    // 암호문 해독 결과가 열쇠 항목의 코드와 같다
    const code = noteCs[0].icons.map((icon) => String(stage.puzzle.mapping[icon].digit)).join('');
    assert.equal(code, room.codeTable[stage.puzzle.resolve.keyItem]);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 14(좌표 읽기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages14 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 14).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages14.length >= 1, '25방 중 적어도 하나는 유형 14를 포함해야 한다');
  for (const { room, stage } of stages14) {
    assert.equal(stage.puzzle.format, 'coordinate');
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'coordinate');
    assert.equal(clueCs.length, 1, '좌표 카드 제약은 정확히 하나');
    const clueProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(clueProp, '좌표 카드 소품이 있어야 한다');
    assert.equal(clueProp.zone, stage.n);
    const { season, col } = clueCs[0];
    const idx = stage.puzzle.cols.indexOf(col);
    assert.equal(stage.puzzle.grid[season][idx], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 15(재배열 규칙) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages15 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 15).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages15.length >= 1, '25방 중 적어도 하나는 유형 15를 포함해야 한다');
  for (const { room, stage } of stages15) {
    assert.equal(stage.puzzle.format, 'rearrange');
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'rearrange');
    assert.equal(clueCs.length, 1, '재배열 규칙 제약은 정확히 하나');
    const ruleProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(ruleProp, '재배열 규칙 카드 소품이 있어야 한다');
    assert.equal(ruleProp.zone, stage.n);
    const { rule, target } = clueCs[0];
    const permuted = REARRANGE_RULES[rule].apply(stage.puzzle.initialOrder);
    assert.equal(permuted[target - 1], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 17(불일치 찾기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages17 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 17).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages17.length >= 1, '25방 중 적어도 하나는 유형 17을 포함해야 한다');
  for (const { room, stage } of stages17) {
    assert.equal(stage.puzzle.format, 'mismatch');
    const { listA, listB } = stage.puzzle;
    assert.equal(listA.length, listB.length, '두 명단 길이가 같아야 한다');
    const diffs = listA.map((it, i) => (it !== listB[i] ? i : -1)).filter((i) => i >= 0);
    assert.equal(diffs.length, 1, '다른 자리는 정확히 하나');
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'mismatch');
    assert.equal(clueCs.length, 1, '쪽지 제약은 정확히 하나');
    const clueProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(clueProp, '쪽지 소품이 있어야 한다');
    assert.equal(clueProp.zone, stage.n);
    const answerItem = clueCs[0].side === 'A' ? listA[diffs[0]] : listB[diffs[0]];
    assert.equal(stage.puzzle.resolve.keyItem, answerItem);
    assert.equal(room.codeTable[answerItem], stage.answer);
  }
});

test('유형 18(세기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages18 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 18).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages18.length >= 1, '25방 중 적어도 하나는 유형 18을 포함해야 한다');
  for (const { room, stage } of stages18) {
    assert.equal(stage.puzzle.format, 'counttags');
    const { board, tags } = stage.puzzle;
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'counttags');
    assert.equal(clueCs.length, 1, '쪽지 제약은 정확히 하나');
    const clueProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(clueProp, '쪽지 소품이 있어야 한다');
    assert.equal(clueProp.zone, stage.n);
    const count = board.filter((it) => tags[it] === clueCs[0].color).length;
    assert.ok(count >= 1 && count <= board.length, '개수가 자리 범위 안이어야 한다');
    assert.equal(board[count - 1], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 16(뒤집기·거울·겹치기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages16 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 16).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages16.length >= 1, '25방 중 적어도 하나는 유형 16을 포함해야 한다');
  for (const { room, stage } of stages16) {
    assert.equal(stage.puzzle.format, 'mirror');
    const { board, entries, slots } = stage.puzzle;
    assert.equal(entries.length, board.length, '유리판 글자 수가 항목 수와 같아야 한다');
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'mirror');
    assert.equal(clueCs.length, 1, '규칙 카드 제약은 정확히 하나');
    const clueProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(clueProp, '규칙 카드 소품이 있어야 한다');
    assert.equal(clueProp.zone, stage.n);
    const idx = slots.findIndex((s) => s.digit === clueCs[0].digit);
    assert.ok(idx >= 0, '규칙 카드의 끝자리 자리가 있어야 한다');
    assert.equal(board[idx], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 20(연결 사슬) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages20 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 20).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages20.length >= 1, '25방 중 적어도 하나는 유형 20을 포함해야 한다');
  for (const { room, stage } of stages20) {
    assert.equal(stage.puzzle.format, 'chain');
    const { board, slots } = stage.puzzle;
    assert.equal(slots.length, board.length, '사슬판 자리 수가 항목 수와 같아야 한다');
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'chain');
    assert.equal(clueCs.length, 1, '사슬 규칙 카드 제약은 정확히 하나');
    const clueProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(clueProp, '사슬 규칙 카드 소품이 있어야 한다');
    assert.equal(clueProp.zone, stage.n);
    // 사슬을 직접 따라가면 resolve.keyItem에 도착해야 한다
    let idx = clueCs[0].start - 1;
    const visited = new Set([idx]);
    for (let k = 0; k < clueCs[0].steps; k++) {
      const d = slots[idx].digit;
      assert.ok(d >= 1 && d <= board.length, '끝자리가 자리 범위 안이어야 한다');
      idx = d - 1;
      if (k < clueCs[0].steps - 1) {
        assert.ok(!visited.has(idx), '사슬이 지나간 자리를 다시 밟으면 안 된다');
        visited.add(idx);
      }
    }
    assert.ok(!visited.has(idx), '사슬 도착 자리가 시작·경유 자리와 겹치면 안 된다');
    assert.equal(board[idx], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 8(이중 읽기) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages8 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 8).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages8.length >= 1, '25방 중 적어도 하나는 유형 8을 포함해야 한다');
  for (const { room, stage } of stages8) {
    assert.equal(stage.puzzle.format, 'doubleread');
    const { board, terms } = stage.puzzle;
    assert.equal(terms.length, board.length, '용어 낙서 수가 항목 수와 같아야 한다');
    for (const t of terms) {
      assert.equal(t.readings.length, 2, '용어마다 뜻이 정확히 2개');
      const [a, b] = t.readings;
      assert.notEqual(a.value, b.value, `용어 "${t.term}"의 두 뜻은 다른 수를 내야 한다`);
      for (const r of t.readings) assert.ok(r.value >= 1 && r.value <= board.length);
    }
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'doubleread');
    assert.equal(clueCs.length, 1, '그림 카드 제약은 정확히 하나');
    const clueProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(clueProp, '그림 카드 소품이 있어야 한다');
    assert.equal(clueProp.zone, stage.n);
    const row = terms.find((t) => t.term === clueCs[0].term);
    assert.ok(row, '그림 카드의 용어가 용어판에 있어야 한다');
    const value = row.readings[clueCs[0].reading].value;
    assert.equal(board[value - 1], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('유형 19(소리 조작) 단계는 구조와 유일성을 갖춘다', () => {
  const { rooms, failures } = generateRooms({ team: 'doosan', seed: 42, count: 25 });
  assert.deepEqual(failures, []);
  const stages19 = rooms.flatMap((room) =>
    room.stages.filter((s) => s.typeId === 19).map((s) => ({ room, stage: s }))
  );
  assert.ok(stages19.length >= 1, '25방 중 적어도 하나는 유형 19를 포함해야 한다');
  for (const { room, stage } of stages19) {
    assert.equal(stage.puzzle.format, 'soundops');
    const { board, seq, soundMap } = stage.puzzle;
    assert.equal(seq.length, board.length, '박자열 길이가 항목 수와 같아야 한다');
    assert.ok(seq.every((s) => soundMap[s] !== undefined), '박자열의 소리는 대조표에 있어야 한다');
    const vals = Object.values(soundMap).sort((a, b) => a - b);
    assert.deepEqual(vals, [1, 2, 3, 4, 5, 6], '소리 대조표는 1~6의 순열이어야 한다');
    const clueCs = stage.puzzle.constraints.filter((c) => c.kind === 'soundops');
    assert.equal(clueCs.length, 1, '재생 규칙 카드 제약은 정확히 하나');
    const clueProp = stage.props.find((p) => p.id === clueCs[0].prop);
    assert.ok(clueProp, '재생 규칙 카드 소품이 있어야 한다');
    assert.equal(clueProp.zone, stage.n);
    // 규칙대로 직접 재생하면 resolve.keyItem에 도착해야 한다
    let eff = seq.slice();
    if (clueCs[0].mode === 'reverse') eff = eff.reverse();
    else if (clueCs[0].mode === 'slow') eff = seq.flatMap((s) => [s, s]);
    const value = soundMap[eff[clueCs[0].k - 1]];
    assert.equal(board[value - 1], stage.puzzle.resolve.keyItem);
    assert.equal(room.codeTable[stage.puzzle.resolve.keyItem], stage.answer);
  }
});

test('verification 등급 옵션이 사실 풀을 제한한다', () => {
  const pool = createFactPool({ team: 'doosan', allowedVerifications: ['corroborated'] });
  assert.ok(pool.facts.length > 0);
  assert.ok(pool.facts.every((f) => f.verification === 'corroborated'));
  assert.throws(() => createFactPool({ team: 'doosan', allowedVerifications: ['bogus'] }), /알 수 없는 verification 등급/);
});

test('CLI generate는 10방을 저장하고 exit 0으로 끝난다', { timeout: 120000 }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kbo-escape-gen-'));
  try {
    const outDir = path.join(tmp, 'rooms');
    const stdout = execFileSync(
      process.execPath,
      ['prototype/generator.cjs', 'generate', '--team', 'doosan', '--count', '10', '--seed', '42', '--out', outDir],
      { cwd: REPO_ROOT, encoding: 'utf8' }
    );
    assert.match(stdout, /통과 10\/10/);
    const files = fs.readdirSync(outDir).filter((f) => /^room-\d{3}\.json$/.test(f)).sort();
    assert.equal(files.length, 10);
    assert.equal(files[0], 'room-001.json');
    const room = JSON.parse(fs.readFileSync(path.join(outDir, files[0]), 'utf8'));
    assert.equal(room.version, 2);
    assert.equal(room.team, 'doosan');
    assert.equal(room.stages.length, 4);
    assert.deepEqual(validateRoom(room).errors, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI는 존재하지 않는 팀에서 exit 1로 실패한다', () => {
  assert.throws(() =>
    execFileSync(
      process.execPath,
      ['prototype/generator.cjs', 'generate', '--team', 'nonsense', '--count', '1', '--seed', '1', '--out', path.join(os.tmpdir(), 'kbo-escape-gen-fail')],
      { cwd: REPO_ROOT, encoding: 'utf8' }
    )
  );
});
