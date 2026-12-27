'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('코드판 화면에 구단 기록 명판이 있다', () => {
  const js = read('js/v2.js');
  assert.match(js, /function storyPlaque\(story\)/);
  assert.match(js, /story\.archive/);
  assert.match(js, /story\.stadium/);
  // 배치 화면과 확정 코드표 양쪽에 명판
  assert.strictEqual((js.match(/storyPlaque\(data\.story\)/g) || []).length, 2);
  // 이름 옆 벽 기록판 순서
  assert.match(js, /벽 기록판 \$\{i \+ 1\}번째/);
  const css = read('css/v2.css');
  assert.match(css, /\.story-plaque\{/);
  assert.match(css, /-webkit-line-clamp:2/);
});
