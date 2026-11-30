const { test } = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../js/room-model.js');
const Official = require('../js/official-rooms.js');
const Gen = require('../js/generator.js');

const sample = () => structuredClone(Official.SAMPLE_SPEC);

test('difficulty controls attempts: 하 5 · 중 3 · 상 2', () => {
  assert.equal(Model.difficulty('easy').attempts, 5);
  assert.equal(Model.difficulty('normal').attempts, 3);
  assert.equal(Model.difficulty('hard').attempts, 2);
});

test('official sample spec passes spec validation', () => {
  const ids = require('../js/puzzle-types.js').TYPES.map(t => t.id);
  assert.deepEqual(Model.validateSpec(sample(), ids), []);
});

test('spec needs four stages', () => {
  const s = sample();
  s.stages = s.stages.slice(0, 3);
  assert.ok(Model.validateSpec(s).some(e => e.includes('4')));
});

test('spec rejects unknown team and difficulty', () => {
  const a = sample(); a.team = 'unknown-team';
  const b = sample(); b.difficulty = 'insane';
  assert.ok(Model.validateSpec(a).length > 0);
  assert.ok(Model.validateSpec(b).length > 0);
});

test('spec rejects a type used twice', () => {
  const s = sample();
  s.stages[2].type = s.stages[0].type;
  assert.ok(Model.validateSpec(s).some(e => e.includes('같은 유형')));
});

test('spec rejects empty title and author', () => {
  const a = sample(); a.title = ' ';
  const b = sample(); b.author = '';
  assert.ok(Model.validateSpec(a).length > 0);
  assert.ok(Model.validateSpec(b).length > 0);
});

test('built sample room passes room validation', () => {
  const r = Gen.buildRoom(sample());
  assert.equal(r.ok, true, r.errors.join(' / '));
  assert.deepEqual(Model.validateRoom(r.room), []);
});

test('room validation catches a broken lock', () => {
  const room = structuredClone(Gen.buildRoom(sample()).room);
  room.stages[1].lock.digits = 3;
  assert.ok(Model.validateRoom(room).some(e => e.includes('자물쇠')));
});

test('room validation catches a stage without its reveal note', () => {
  const room = structuredClone(Gen.buildRoom(sample()).room);
  room.stages[2].hidden = null;
  assert.ok(Model.validateRoom(room).some(e => e.includes('쪽지')));
});
