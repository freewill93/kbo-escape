const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { createApp, genGame } = require('../server.js');

const seed = 'clarity-check';
const app = createApp();
(async () => {
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const session = page.waitForResponse(r => r.url().endsWith('/api/session') && r.status() === 201);
    await page.goto(`http://127.0.0.1:${app.address().port}/v2.html?seed=${seed}&min=25`);
    await session;
    await page.locator('#codeBtn').click();
    const deck = page.locator('#codeClueDeck');
    const card = deck.locator('.clue-card');
    const next = deck.getByRole('button', { name: '다음 클루 열기' });
    const index = n => deck.getByRole('button', { name: `클루 ${n} 다시 보기`, exact: true });
    await card.waitFor();
    assert.equal(await card.count(), 1);
    assert.equal(await index(2).count(), 0);
    await next.focus();
    await page.keyboard.press('Enter');
    assert.equal(await next.evaluate(el => el === document.activeElement), true);
    for (let n = 2; n < 5; n++) await next.click();
    assert.equal(await card.count(), 1);
    assert.ok((await card.innerText()).includes('김영신의 숫자는 삼성의 숫자보다 3만큼 더 크다.'));
    await page.locator('#sheetClose').click();
    await page.locator('#codeBtn').click();
    await index(5).waitFor();
    assert.equal(await index(5).getAttribute('aria-current'), 'true');
    await index(1).click();
    assert.match(await card.innerText(), /김유동의 숫자는 짝수다/);
    await index(5).click();
    if (process.env.SMOKE_SCREENSHOTS) {
      mkdirSync(process.env.SMOKE_SCREENSHOTS, { recursive: true });
      await page.evaluate(() => document.fonts.ready);
      await page.locator('.sheet.code-sheet').screenshot({ path: join(process.env.SMOKE_SCREENSHOTS, 'kbo-builtin-clue-deck.png') });
    }
    await next.click();
    await next.click();
    assert.ok((await card.innerText()).includes('김유동의 숫자는 오재일의 숫자보다 더 크다.'));
    await next.click();
    assert.equal(await next.count(), 0);
    assert.equal(await card.count(), 1);
    await index(1).click();
    const { codeTable } = genGame(seed);
    for (const [name, digit] of Object.entries(codeTable)) {
      await page.locator(`.tray-tile[data-digit="${digit}"]`).click();
      await page.locator(`.code-slot[data-name="${name}"]`).click();
    }
    assert.equal(await card.count(), 1);
    assert.match(await deck.locator('.clue-deck-progress').innerText(), /8개 성립/);
    await page.locator('.code-submit').click();
    await page.locator('#sheetTitle').getByText('코드표 확정', { exact: false }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Browser passed: built-in reveal, keyboard, revisit after closing, comparisons, and correct placement.');
  } finally { await browser.close(); app.close(); }
})().catch(e => { app.close(); console.error(e); process.exitCode = 1; });
