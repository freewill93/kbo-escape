'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('세로 모드를 막는 가로 안내가 없다', () => {
  assert.ok(!read('v2.html').includes('가로로 돌려주세요'));
  assert.ok(!read('css/v2.css').includes('body:not(.portrait-ok) #rotate'));
  assert.match(read('css/v2.css'), /orientation:portrait/);
  assert.match(read('css/v2.css'), /safe-area-inset-bottom/);
  assert.match(read('css/v2.css'), /overflow-x:hidden/);
});

test('난이도는 선택 후 시작 버튼으로 시작한다 (쉬움 25분 선택 가능)', () => {
  const html = read('v2.html');
  assert.match(html, /data-min="25" aria-pressed="false">쉬움/);
  assert.match(html, /id="startBtn"/);
  const js = read('js/v2.js');
  assert.match(js, /b\.onclick =\s*\n?\s*\(\) => selectDifficulty\(\+b\.dataset\.min\)/);
  assert.match(js, /\$\('#startBtn'\)\.onclick = \(\) => newGame\(selectedMinutes/);
  assert.ok(!js.includes("newGame(+b.dataset.min"));
});
