const { test } = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../prototype/puzzle-types.json');
const {validateCatalog, curationState} = require('../prototype/catalog.cjs');
const clone = () => structuredClone(catalog);
test('20 proposals have complete design fields', () => assert.deepEqual(validateCatalog(catalog), []));
test('all decisions stay pending, Phase 1 is not complete', () => {
  const state = curationState(catalog);
  assert.equal(state.valid, true); assert.equal(state.ready, false); assert.equal(state.pending.length, 20);
});
test('duplicate IDs fail', () => { const c=clone(); c[1].id=1; assert.ok(validateCatalog(c).includes('duplicate id')); });
test('missing entry fails', () => assert.ok(validateCatalog(catalog.slice(1)).length));
test('out of range ID fails', () => { const c=clone();c[0].id=21;assert.ok(validateCatalog(c).length); });
test('unknown status fails', () => {const c=clone();c[0].status='approved-by-ai';assert.ok(validateCatalog(c).length);});
test('recorded decisions need a note', () => {const c=clone();c[0].status='adopt';assert.ok(validateCatalog(c).includes('decision note required'));});
test('a complete annotated sample can pass the curation gate', () => {
 const c=clone();c.forEach(x=>{x.status='hold';x.decisionNote='Test-only decision fixture';});
 assert.equal(curationState(c).ready,true);
 assert.equal(curationState(catalog).ready,false);
});
test('type 11 cannot become a core lock', () => {const c=clone();c[10].coreEligible=true;assert.ok(validateCatalog(c).length);});
test('other language types are not silently banned', () => assert.equal(catalog[6].coreEligible,true));
test('hint ladder needs exactly three non-empty levels', () => {const c=clone();c[0].hintLadder=['x',''];assert.ok(validateCatalog(c).length);});
test('missing uniqueness review plan fails', () => {const c=clone();delete c[0].uniquenessCheck;assert.ok(validateCatalog(c).length);});
test('non-array input fails closed', () => assert.deepEqual(validateCatalog(null),['catalog must be an array']));
test('non-object row fails closed', () => {const c=clone();c[0]=null;assert.equal(curationState(c).ready,false);});
