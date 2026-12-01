'use strict';
/** v2 플레이어 코어 로직 테스트 — node --test tests/v2core.test.cjs */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateRooms } = require('../prototype/generator.cjs');
const V2 = require('../js/v2core.cjs');

function makeRoom() {
  const { rooms, failures } = generateRooms({ team: 'doosan', count: 1, seed: 42 });
  assert.deepEqual(failures, []);
  return rooms[0];
}

test('게임 시작: 1단계·구역 1만 열려 있고 코드표가 보인다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  assert.equal(g.current, 0);
  assert.equal(g.zonesOpen, 1);
  const props = V2.visibleProps(g);
  assert.ok(props.length >= 1);
  assert.ok(props.every((p) => p.zone === 1), '구역 1 소품만 보여야 한다');
  assert.ok(props.some((p) => p.kind === 'codetable'), '방 코드표가 처음부터 보여야 한다');
  // 구역 2+의 결정 소품은 아직 보이지 않는다
  const stage2 = room.stages[1];
  const zone2Ids = stage2.props.filter((p) => p.zone >= 2).map((p) => p.id);
  assert.ok(zone2Ids.length >= 1, '테스트 전제: 2단계는 구역 2+ 소품이 있어야 한다');
  assert.ok(!props.some((p) => zone2Ids.includes(p.id)), '구역 2 소품은 잠겨 있어야 한다');
});

test('정답을 맞히면 다음 단계로 넘어가고 다음 구역이 열린다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  const r = V2.submitAnswer(g, room.stages[0].answer, 1000);
  assert.equal(r.result, 'correct');
  assert.equal(r.nextStage, 2);
  assert.equal(g.zonesOpen, 2);
  assert.equal(g.current, 1);
  const props = V2.visibleProps(g);
  assert.ok(props.some((p) => p.zone === 2), '구역 2 소품이 열려야 한다');
  // id 중복(코드표)은 한 번만 나온다
  const ids = props.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, '소품 id 중복 노출 없이 하나씩만');
});

test('4단계를 모두 열면 탈출한다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  for (let i = 0; i < 4; i++) {
    const r = V2.submitAnswer(g, room.stages[i].answer, 1000 + i);
    assert.equal(r.result, 'correct');
  }
  assert.equal(g.escaped, true);
  assert.equal(g.zonesOpen, 4);
  assert.equal(V2.submitAnswer(g, '000', 2000).result, 'escaped');
});

test('오답 4회까지는 잠금 없이 남은 횟수를 알려 준다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  const wrong = room.stages[0].answer === '000' ? '001' : '000';
  for (let k = 1; k <= 4; k++) {
    const r = V2.submitAnswer(g, wrong, 1000);
    assert.equal(r.result, 'wrong');
    assert.equal(r.attemptsLeft, 5 - k);
  }
  assert.equal(g.lockedUntil[0], 0);
});

test('오답 5회 누적: 60초 입력 잠금 + 힌트 1단 자동 공개, 잠금 후 오답은 다시 센다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  const wrong = room.stages[0].answer === '000' ? '001' : '000';
  let r = null;
  for (let k = 1; k <= 5; k++) r = V2.submitAnswer(g, wrong, 1000);
  assert.equal(r.result, 'locked');
  assert.equal(r.remainingMs, 60000);
  assert.equal(r.autoHint, true);
  assert.equal(g.hints[0], 1, '힌트 1단이 자동 공개되어야 한다');
  // 잠금 중 제출은 locked
  const during = V2.submitAnswer(g, room.stages[0].answer, 1000 + 30000);
  assert.equal(during.result, 'locked');
  assert.ok(during.remainingMs > 0 && during.remainingMs <= 60000);
  // 잠금이 풀린 뒤에는 오답을 다시 센다
  const after = V2.submitAnswer(g, wrong, 1000 + 61000);
  assert.equal(after.result, 'wrong');
  assert.equal(after.attemptsLeft, 4);
  // 잠금 후에도 정답은 열린다
  const ok = V2.submitAnswer(g, room.stages[0].answer, 1000 + 62000);
  assert.equal(ok.result, 'correct');
});

test('이미 힌트 1단을 연 뒤 5회 오답이면 autoHint는 false지만 잠금은 걸린다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  V2.requestHint(g); // 1단 선공개
  const wrong = room.stages[0].answer === '000' ? '001' : '000';
  let r = null;
  for (let k = 1; k <= 5; k++) r = V2.submitAnswer(g, wrong, 1000);
  assert.equal(r.result, 'locked');
  assert.equal(r.autoHint, false);
  assert.equal(g.hints[0], 1);
});

test('힌트는 1·2·3단 순서대로만 공개되고 3단 뒤에는 null', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  const h1 = V2.requestHint(g);
  const h2 = V2.requestHint(g);
  const h3 = V2.requestHint(g);
  assert.deepEqual([h1.tier, h2.tier, h3.tier], [1, 2, 3]);
  assert.equal(h1.text, room.stages[0].hints[0].text);
  assert.equal(h3.text, room.stages[0].hints[2].text);
  assert.equal(V2.requestHint(g), null);
});

test('단계 상태 요약: 잠금·남은 횟수·힌트 진행을 담는다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  const wrong = room.stages[0].answer === '000' ? '001' : '000';
  for (let k = 1; k <= 5; k++) V2.submitAnswer(g, wrong, 1000);
  const st = V2.stageStatus(g, 1000 + 10000);
  assert.equal(st.length, 4);
  assert.equal(st[0].active, true);
  assert.equal(st[0].locked, true);
  assert.equal(st[0].remainingMs, 50000);
  assert.equal(st[0].attemptsLeft, 5); // 잠금과 함께 오답 카운트는 초기화됐다
  assert.equal(st[0].hintsRevealed, 1);
  assert.equal(st[0].hintsTotal, 3);
  assert.equal(st[1].active, false);
  assert.equal(st[1].solved, false);
});

test('출처 상태: 각 단계의 사실에 검증 등급 라벨과 출처 url이 붙는다', () => {
  const room = makeRoom();
  const g = V2.createGame(room);
  for (let i = 0; i < 4; i++) {
    const facts = V2.factsStatus(g, i);
    assert.ok(facts.length >= 1, `stage ${i + 1}은 사실을 써야 한다`);
    for (const f of facts) {
      assert.ok(f.label && f.label.length > 0);
      assert.match(f.source, /^https?:\/\//);
    }
  }
});

test('CSS: hidden 속성이 표시 규칙에 지지 않도록 [hidden] 보호 규칙이 있다 (회귀: 승리 화면이 항상 위에 뜨던 문제)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');
  assert.ok(/\[hidden\]\s*\{[^}]*display\s*:\s*none\s*!important/.test(css),
    'style.css에 [hidden]{display:none!important} 규칙이 있어야 한다');
});
