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
