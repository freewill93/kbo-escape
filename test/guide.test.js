'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('가이드: 지금 할 일 하나만 안내하고 코드표는 작게 한 화면', () => {
  const js = read('js/v2.js');
  assert.match(js, /1단계 · 코드표 맞추기/);
  assert.match(js, /2단계 · 단서 보기/);
  assert.match(js, /3단계 · 자물쇠 열기/);
  assert.doesNotMatch(js, /storyPlaque/);
  const html = read('v2.html');
  assert.match(html, /guide-steps/);
  assert.match(html, /<details class="card more-card">/);
  const css = read('css/v2.css');
  assert.match(css, /\.code-slot\{width:36px;height:36px/);
  const server = read('server.js');
  assert.doesNotMatch(server, /자리 숫자를 모두 더하고/);
  assert.doesNotMatch(server, /횟수와 홈구장 연도의 끝자리를 더하고/);
  assert.doesNotMatch(server, /chapters\[\d\]\.body/);
});

test('클루 전체 표시: 한 장씩 열지 않고 전부 한 화면에', () => {
  const deck = read('js/clue-deck.js');
  assert.doesNotMatch(deck, /다음 클루 열기/);
  assert.match(deck, /clues\.forEach/);
  assert.match(deck, /전부 표시/);
  const css = read('css/clue-deck.css');
  assert.match(css, /@media\(max-width:760px\)[\s\S]*\.clue-deck-list\{grid-template-columns:1fr 1fr/);
  const v2 = read('css/v2.css');
  assert.match(v2, /\.code-side\{min-height:0;overflow-y:auto/);
  // 모바일 겹침 수정: 클루 영역이 코드판 경계에서 잘리지 않게
  // 클루 전체를 압축해 한 화면에 넣고 넘치면 시트 전체가 스크롤한다.
  assert.match(v2, /\.sheet\.code-sheet \.code-side\{min-height:0;overflow:visible/);
  assert.match(v2, /\.sheet\.code-sheet \.sheet-b\{display:block;overflow-y:auto/);
  assert.match(v2, /\.sheet\.code-sheet \.clue-deck \.clue-card\{padding:3px 5px;font-size:11px/);
});
