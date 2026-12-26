'use strict';
const assert = require('node:assert/strict');
const { createApp } = require('../server.js');
const { chromium } = require('playwright-core');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const port = Number(process.env.SMOKE_PORT || 14029);
const origin = `http://127.0.0.1:${port}`;
const screenshots = process.env.SMOKE_SCREENSHOTS;
if (screenshots) mkdirSync(screenshots, { recursive: true });
const adminEmail = 'roster-owner@example.test';
const app = createApp({ origin, adminEmail, provider: {
  async start({ state, nonce }) { return { url: `${origin}/account/google/callback?state=${state}&code=local-test`, verifier: nonce }; },
  async complete({ code }) { assert.equal(code, 'local-test'); return { sub: 'test-admin', verifiedEmail: adminEmail }; },
} });
async function run() {
  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(port, '127.0.0.1', resolve); });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
  try {
    const desktop = await browser.newPage({ viewport: { width: 1240, height: 880 } });
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const errors = [];
    for (const page of [desktop, mobile]) page.on('pageerror', e => errors.push(e.message));
    await desktop.goto(origin + '/builder.html');
    await desktop.locator('#rosterTeam').selectOption('lg');
    await desktop.locator('#rosterCandidates button').first().waitFor();
    const teams = await (await desktop.request.get(origin + '/api/rosters')).json();
    const selectedBefore = await desktop.locator('#rosterSelected button').allTextContents();
    const candidateNames = async (page) => (await page.locator('#rosterCandidates button').allTextContents()).map(x => x.replace(/^✓ /, ''));
    const lg = await candidateNames(desktop);
    assert.equal(lg.length, 16); assert.equal(new Set(lg).size, 16);
    assert.ok(lg.every(n => teams.teams.find(t => t.id === 'lg').names.includes(n)));
    await desktop.locator('#rerollRoster').click();
    assert.deepEqual(await desktop.locator('#rosterSelected button').allTextContents(), selectedBefore);
    await desktop.locator('#rosterTeam').selectOption('samsung');
    assert.ok((await candidateNames(desktop)).every(n => teams.teams.find(t => t.id === 'samsung').names.includes(n)));
    assert.equal(selectedBefore.length, 0);
    await desktop.getByRole('button', { name: '후보 10명 선택' }).click();
    assert.equal(await desktop.locator('#rosterSelected button').count(), 10);
    await desktop.locator('#rosterSelected button').first().click();
    await desktop.getByPlaceholder('직접 이름 추가 (예: 우리 팀 주장)').fill('우리 팀 주장');
    await desktop.getByRole('button', { name: '이름 추가' }).click();
    await desktop.getByRole('button', { name: /코드표 조합 \+ 클루 카드 자동 생성/ }).click();
    await desktop.getByText('3) 미리보기 — 정답 배치').waitFor();
    if (screenshots) await desktop.locator('#toasts .toast').last().waitFor({ state: 'hidden' });
    if (screenshots) await desktop.locator('section.card').filter({ has: desktop.locator('#codeTableBox') }).screenshot({ path: join(screenshots, 'kbo-roster-desktop.png') });
    await mobile.goto(origin + '/builder.html');
    await mobile.locator('#rosterTeam').selectOption('nc');
    await mobile.locator('#rosterCandidates button').first().waitFor();
    assert.ok((await candidateNames(mobile)).every(n => teams.teams.find(t => t.id === 'nc').names.includes(n)));
    if (screenshots) {
      await mobile.locator('#rosterTeam').evaluate(e => e.parentElement.scrollIntoView({ block: 'start' }));
      await mobile.screenshot({ path: join(screenshots, 'kbo-roster-mobile.png') });
    }
    await desktop.goto(origin + '/roster-admin.html');
    await desktop.getByRole('button', { name: 'Google 관리자 로그인' }).click();
    await desktop.locator('#adminPanel').waitFor();
    const next = structuredClone(teams); next.teams.find(t => t.id === 'nc').names[0] = '테스트선수';
    await desktop.locator('#adminFile').setInputFiles({ name: 'roster.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(next)) });
    await desktop.getByText(/NC 다이노스 [0-9]+명/).waitFor();
    if (screenshots) await desktop.screenshot({ path: join(screenshots, 'kbo-roster-admin.png') });
    desktop.once('dialog', dialog => dialog.accept());
    await desktop.getByRole('button', { name: '명단 저장' }).click();
    await desktop.getByText('명단을 저장했습니다. 새로 연 제작기에 적용됩니다.').waitFor();
    assert.ok((await (await mobile.request.get(origin + '/api/rosters')).json()).teams.find(t => t.id === 'nc').names.includes('테스트선수'));
    assert.deepEqual(errors, []);
    console.log('Browser passed: desktop/mobile team candidates, manual names, playable table, admin preview and saved update.');
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => app.close());
