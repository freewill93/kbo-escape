'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { genGame, genCodeBoard, TEAM_OPTIONS } = require('../server.js');
const { TEAM_STORIES, historyEntries } = require('../server/team-stories.cjs');
const CodeBoard = require('../js/codeboard-core.js');

test('두산 외 구단 코드표는 선수 6명과 구단 역사 항목 4개가 섞인다', () => {
  for (const t of TEAM_OPTIONS.filter(x => x.id !== 'doosan')) {
    const g = genGame('mixed-board-1', t.id);
    const history = historyEntries(TEAM_STORIES[t.id]);
    assert.equal(g.entries.length, 10, t.id);
    assert.equal(g.categories.filter(c => c === 'player').length, 6, t.id);
    assert.equal(g.categories.filter(c => c === 'history').length, 4, t.id);
    g.entries.forEach((e, i) => {
      if (g.categories[i] === 'history') assert.ok(history.includes(e), `${t.id} ${e}`);
      else assert.ok(!history.includes(e), `${t.id} ${e}`);
    });
    // 벽 기록판 순서에도 선수와 역사가 섞여 보인다
    const rosterKinds = g.roster.map(n => g.categories[g.entries.indexOf(n)]);
    assert.ok(rosterKinds.includes('player') && rosterKinds.includes('history'), t.id);
    // 클루가 정답 배치를 만족한다
    const board = genCodeBoard(g, 'mixed-board-1');
    assert.ok(board.clues.every(c => CodeBoard.clueSatisfied(c, g.codeTable,
      new Set(g.entries.filter((e, i) => g.categories[i] !== 'player')))), t.id);
  }
});

test('두산 코드표는 선수 6명과 상대 팀 4개가 섞인다', () => {
  const g = genGame('mixed-board-1', 'doosan');
  assert.equal(g.categories.filter(c => c === 'player').length, 6);
  assert.equal(g.categories.filter(c => c === 'team').length, 4);
});

test('역사 항목 예시: 롯데는 창단·사직·갈매기·1992년 우승', () => {
  assert.deepEqual(historyEntries(TEAM_STORIES.lotte),
    ['1982년 창단', '부산 사직야구장', '갈매기 상징', '1992년 우승']);
  assert.deepEqual(historyEntries(TEAM_STORIES.kiwoom),
    ['2008년 창단', '서울 고척 스카이돔', '영웅 상징', '2022년 준우승']);
});
