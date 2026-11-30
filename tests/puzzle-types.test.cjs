const { test } = require('node:test');
const assert = require('node:assert/strict');
const Types = require('../js/puzzle-types.js');

const rngOf = (seed) => Gen().mulberry32(seed);
const Gen = () => require('../js/generator.js');

test('initialOf reads Hangul initials', () => {
  assert.equal(Types.initialOf('김유동'), 'ㄱㅇㄷ');
  assert.equal(Types.initialOf('박철순'), 'ㅂㅊㅅ');
  assert.equal(Types.initialOf('NC'), 'NC');
});

test('eight core types are available', () => {
  assert.ok(Types.TYPES.length >= 8);
  const ids = Types.TYPES.map(t => t.id).sort();
  assert.deepEqual(ids, ['chain', 'counting', 'elimination', 'initials', 'lookup', 'rearrange', 'sequence', 'substitution']);
});

for (const type of Types.TYPES) {
  test(`${type.name}: empty input is rejected with a message`, () => {
    const out = type.normalize({});
    assert.equal(out.ok, false);
    assert.ok(out.errors.length > 0);
    assert.ok(out.errors.every(e => typeof e === 'string' && e.length > 0));
  });

  test(`${type.name}: preset builds a first-stage puzzle solvable from visible clues`, () => {
    const preset = type.presets[0].input;
    const norm = type.normalize(preset);
    assert.equal(norm.ok, true, norm.errors.join(' / '));
    const stage = type.generate(norm.input, { rng: rngOf(7), stageNo: 1, hiddenNeeded: false });
    if (type.finalize) {
      const rows = [
        { key: '1982-삼성', code: '12', stage: 1 }, { key: '1995-롯데', code: '34', stage: 1 },
        { key: '2001-삼성', code: '56', stage: 1 }, { key: '두산', code: '78', stage: 1 }
      ];
      type.finalize(stage, { rng: rngOf(7), hiddenNeeded: false, codebookRows: () => rows });
    }
    const full = Types.solve(stage.puzzle, 'all');
    const vis = Types.solve(stage.puzzle, 'visible');
    assert.equal(full.determined, true, type.name + ' 정답이 하나가 아님');
    assert.deepEqual(full.candidates, [stage.answerTerms.join('|')]);
    assert.equal(vis.determined, true, type.name + ' 1단계는 보이는 단서로 풀려야 함');
    assert.deepEqual(vis.candidates, full.candidates);
  });

  test(`${type.name}: hidden note is required in a later stage`, () => {
    if (type.id === 'chain') return; // 사슬은 시작값만 숨기므로 아래에서 따로 본다
    const preset = type.presets[0].input;
    const norm = type.normalize(preset);
    const stage = type.generate(norm.input, { rng: rngOf(11), stageNo: 2, hiddenNeeded: true });
    if (type.id === 'lookup') {
      // 코드표가 있어야 조건이 만들어진다
      const rows = [{ key: '1982-삼성', code: '12', stage: 1 }, { key: '1995-롯데', code: '34', stage: 2 }, { key: '2001-삼성', code: '56', stage: 2 }];
      type.finalize(stage, { rng: rngOf(11), hiddenNeeded: true, codebookRows: () => rows });
      assert.ok(stage.hidden && stage.hidden.lines.length > 0);
      const full = Types.solve(stage.puzzle, 'all');
      assert.equal(full.determined, true);
      return;
    }
    if (type.id === 'substitution' || type.id === 'initials' || type.id === 'rearrange') {
      assert.ok(stage.hidden && stage.hidden.lines.length > 0, type.name + ' 쪽지 없음');
    }
    const vis = Types.solve(stage.puzzle, 'visible');
    const full = Types.solve(stage.puzzle, 'all');
    const leaked = vis.determined && vis.candidates.length === 1 && vis.candidates[0] === stage.answerTerms.join('|');
    assert.equal(leaked, false, type.name + ' 보이는 단서만으로 정답이 나옴');
    assert.equal(full.determined, true);
  });
}

test('chain: start value is hidden in later stages and shown in stage 1', () => {
  const type = Types.get('chain');
  const norm = type.normalize(type.presets[0].input);
  const first = type.generate(norm.input, { rng: rngOf(3), stageNo: 1, hiddenNeeded: false });
  assert.equal(first.puzzle.startHidden, false);
  assert.match(first.clues[0].lines[0], /2019/);
  const later = type.generate(norm.input, { rng: rngOf(3), stageNo: 2, hiddenNeeded: true });
  assert.equal(later.puzzle.startHidden, true);
  assert.ok(later.hidden);
  assert.equal(Types.solve(later.puzzle, 'visible').determined, false);
});

test('elimination: duplicate attribute values are rejected (조건이 하나로 정해지지 않음)', () => {
  const type = Types.get('elimination');
  const out = type.normalize({ candidates: '김유동|1982\n정수빈|1982\n오재일|2019\n박철순|1982', attribute: '연도' });
  assert.equal(out.ok, false);
  assert.ok(out.errors.some(e => e.includes('구분값')));
});

test('initials: roster with the same initials is rejected', () => {
  const type = Types.get('initials');
  const out = type.normalize({ names: '김유동\n김유단\n박철순\n오재일' });
  assert.equal(out.ok, false);
  assert.ok(out.errors.some(e => e.includes('초성')));
});

test('lookup: finalize builds a two-condition table lookup from the codebook', () => {
  const type = Types.get('lookup');
  const norm = type.normalize({ keys: '1982-삼성\n1995-롯데\n2001-삼성' });
  const stage = type.generate(norm.input, { rng: rngOf(5), stageNo: 2, hiddenNeeded: true });
  const rows = [
    { key: '1982-삼성', code: '12', stage: 1 }, { key: '1995-롯데', code: '34', stage: 2 },
    { key: '2001-삼성', code: '56', stage: 2 }, { key: '두산', code: '78', stage: 1 }
  ];
  type.finalize(stage, { rng: rngOf(5), hiddenNeeded: true, codebookRows: () => rows });
  const full = Types.solve(stage.puzzle, 'all');
  assert.equal(full.determined, true);
  assert.deepEqual(full.candidates, ['1982-삼성']);
  const vis = Types.solve(stage.puzzle, 'visible');
  assert.equal(vis.determined, false);
  assert.ok(stage.puzzle.filters[1].hidden);
  assert.ok(stage.puzzle.rows.length === 4);
});

test('counting: arithmetic follows the rule left to right', () => {
  const type = Types.get('counting');
  const norm = type.normalize({ records: '한국시리즈 우승|6\n영구결번|2\n박철순 승수|24', pattern: 'sub_add' });
  const stage = type.generate(norm.input, { rng: rngOf(9), stageNo: 1, hiddenNeeded: false });
  assert.equal(stage.puzzle.total, 6 - 2 + 24);
  assert.deepEqual(stage.answerTerms, [String(28)]);
});
