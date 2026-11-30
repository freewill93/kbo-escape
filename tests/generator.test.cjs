const { test } = require('node:test');
const assert = require('node:assert/strict');
const Gen = require('../js/generator.js');
const Ver = require('../js/verifier.js');
const Types = require('../js/puzzle-types.js');
const Official = require('../js/official-rooms.js');

const room = () => Gen.buildRoom(structuredClone(Official.SAMPLE_SPEC));
const status = (report) => Object.fromEntries(report.results.map(r => [r.id, r.pass]));

test('sample room builds into four sequential stages', () => {
  const r = room();
  assert.equal(r.ok, true, r.errors.join(' / '));
  assert.equal(r.room.stages.length, 4);
  assert.deepEqual(r.room.stages.map(s => s.type), ['elimination', 'sequence', 'rearrange', 'chain']);
  assert.deepEqual(r.room.stages.map(s => s.n), [1, 2, 3, 4]);
  assert.equal(r.room.attempts, 5);
});

test('generation is deterministic for the same seed', () => {
  const a = JSON.stringify(room().room);
  const b = JSON.stringify(room().room);
  assert.equal(a, b);
});

test('a different seed changes the lock codes', () => {
  const spec = structuredClone(Official.SAMPLE_SPEC);
  const other = structuredClone(spec); other.seed = spec.seed + 1;
  const a = Gen.buildRoom(spec).room.stages.map(s => s.lock.code).join('-');
  const b = Gen.buildRoom(other).room.stages.map(s => s.lock.code).join('-');
  assert.notEqual(a, b);
});

test('every lock code is built from the stage answers and the room codebook', () => {
  const r = room().room;
  for (const st of r.stages) {
    const parts = st.answer.terms.map(t => {
      const row = r.codebook.find(x => x.key === t);
      assert.ok(row, '코드표에 없는 정답: ' + t);
      return row.code;
    });
    assert.equal(st.lock.code, parts.join(''));
    assert.equal(st.lock.digits, st.lock.code.length);
  }
});

test('answer rows are revealed at their own stage, not earlier', () => {
  const r = room().room;
  for (const st of r.stages) {
    for (const term of st.answer.terms) {
      const row = r.codebook.find(x => x.key === term);
      assert.equal(row.stage, st.n, term + ' 코드가 앞 구역에 이미 열려 있음');
    }
  }
});

test('codebook codes are unique two-digit strings', () => {
  const r = room().room;
  const codes = r.codebook.map(x => x.code);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.every(c => /^\d{2}$/.test(c)));
});

test('no template placeholder survives generation', () => {
  const r = room().room;
  const text = JSON.stringify(r);
  assert.equal(text.includes('{{'), false);
  assert.equal(text.includes('undefined'), false);
});

test('verification passes all five checks for the official sample', () => {
  const r = room();
  const v = Ver.verifyRoom(r.room);
  assert.equal(v.ok, true, JSON.stringify(v.results.filter(x => !x.pass), null, 1));
  assert.deepEqual(status(v), { structure: true, uniqueness: true, sequential: true, hints: true, codebook: true });
  assert.equal(v.results.find(x => x.id === 'sequential').stages.length, 4);
});

test('solver returns the four lock codes in order', () => {
  const r = room().room;
  assert.deepEqual(Ver.solveRoom(r), r.stages.map(s => s.lock.code));
});

test('verifier rejects a stage whose decisive clue was left visible (uniqueness passes, sequence leaks)', () => {
  const r = structuredClone(room().room);
  const st = r.stages[1];
  st.puzzle.constraints.forEach(c => { c.hidden = false; });
  const v = Ver.verifyRoom(r);
  assert.equal(v.ok, false);
  assert.equal(status(v).uniqueness, true);
  assert.equal(status(v).sequential, false);
});

test('verifier rejects a stage with two possible answers', () => {
  const r = structuredClone(room().room);
  const st = r.stages[0];
  st.puzzle.exclude = st.puzzle.exclude.slice(0, 1);
  const v = Ver.verifyRoom(r);
  assert.equal(status(v).uniqueness, false);
});

test('verifier rejects hints that collapse to nothing', () => {
  const r = structuredClone(room().room);
  r.stages[2].hints = ['하나', '둘'];
  const v = Ver.verifyRoom(r);
  assert.equal(v.ok, false);
  assert.equal(status(v).hints, false);
});

test('verifier rejects an answer code that is already visible in an earlier zone', () => {
  const r = structuredClone(room().room);
  const row = r.codebook.find(x => x.key === r.stages[2].answer.terms[0]);
  row.stage = 1;
  const v = Ver.verifyRoom(r);
  assert.equal(status(v).sequential, false);
});

test('a duplicate answer term across stages is refused at build time', () => {
  const spec = structuredClone(Official.SAMPLE_SPEC);
  spec.stages[3] = { type: 'initials', input: { names: '김유동\n정수빈\n오재일\n박철순' } };
  const r = Gen.buildRoom(spec);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes('겹칩니다')));
});

test('a preset combination that collides on a term still builds or explains why not', () => {
  const spec = {
    title: '충돌 점검', team: 'doosan', difficulty: 'hard', author: '테스트', seed: 42,
    stages: [
      { type: 'elimination', input: Types.get('elimination').presets[0].input },
      { type: 'sequence', input: Types.get('sequence').presets[0].input },
      { type: 'counting', input: Types.get('counting').presets[0].input },
      { type: 'chain', input: Types.get('chain').presets[0].input }
    ]
  };
  const r = Gen.buildRoom(spec);
  assert.equal(r.ok, true, r.errors.join(' / '));
  assert.equal(Ver.verifyRoom(r.room).ok, true);
  assert.equal(r.room.attempts, 2);
});

test('invalid author input reports the stage and the type', () => {
  const spec = structuredClone(Official.SAMPLE_SPEC);
  spec.stages[1].input = { order: '1982\n1995' };
  const r = Gen.buildRoom(spec);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.startsWith('2단계 · 순서 논리')));
});
