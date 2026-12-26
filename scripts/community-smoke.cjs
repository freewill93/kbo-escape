const assert = require('node:assert/strict');
const { createApp } = require('../server.js');
const { defaultDraft } = require('../js/builder-core.js');
const { chromium } = require('playwright-core');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const host = '127.0.0.1', port = Number(process.env.SMOKE_PORT || 14028);
const origin = `http://${host}:${port}`;
const screenshots = process.env.SMOKE_SCREENSHOTS;
if (screenshots) mkdirSync(screenshots, { recursive: true });
const capture = (page, name) => screenshots && page.screenshot({ path: join(screenshots, name) });
const app = createApp({origin, provider:{
  async start({state,nonce}) { return {url: `${origin}/account/google/callback?state=${state}&code=local-test`,verifier:nonce}; },
  async complete({code,verifier,nonce}) { assert.equal(code,'local-test'); assert.equal(verifier,nonce); return 'test-creator'; },
}});
(async()=>{
 await new Promise((r, reject) => { app.once('error', reject); app.listen(port, host, r); });
 const browser = await chromium.launch({executablePath: process.env.CHROME_BIN || undefined});
 try {
 const maker=await browser.newPage({viewport:{width:1300,height:850}}), errors=[];
 maker.on('pageerror',e=>errors.push(e.message));
 await maker.goto(origin+'/builder.html');
 await maker.getByRole('button',{name:'Google로 로그인'}).click();
 await maker.waitForFunction(() => document.querySelector('#accountStatus')?.textContent.includes('Google 로그인 완료'), null, {timeout:5000}).catch(async e=>{console.log(maker.url(),await maker.locator('#accountStatus').textContent().catch(()=>null));throw e;});
 await maker.locator('#resetBtn').click();
 await maker.locator('#title').fill('우리 방 탈출 테스트');
 await capture(maker, 'kbo-maker.png');
 maker.once('dialog',d=>d.accept());
 await maker.locator('#publishBtn').click();
 await maker.locator('#myRooms a').waitFor();
 const link=await maker.locator('#myRooms a').getAttribute('href');
 assert.match(link,/\/play\.html\?room=/);
 const guest=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 guest.on('pageerror',e=>errors.push(e.message));
 await guest.goto(link); await guest.getByRole('heading',{name:'우리 방 탈출 테스트'}).waitFor();
 await guest.locator('#startBtn').click();
 const draft=defaultDraft();
 for(const [i,d] of [...draft.codeTable.answer].entries()) { await guest.locator(`[data-tile="${d}"]`).click(); await guest.locator(`[data-slot="${i}"]`).click(); }
 await guest.locator('#boardSubmit').click();
 await guest.getByRole("button",{name:"메모"}).click(); await guest.locator("#memoText").fill("첫 단서: 금고"); await guest.locator("#memoDialog button").click();
 await guest.locator('#hintBtn').click();
 await guest.getByText(draft.stages[0].hint,{exact:true}).waitFor();
 const code=async digits=>{ for(const n of digits) await guest.locator(`[data-k="${n}"]`).click(); await guest.locator('[data-k="입력"]').click(); };
 await code('12'); await guest.locator('#nextStageBtn').click();
 await guest.locator('[data-revisit="0"]').click(); await guest.getByRole('dialog').waitFor();
 await capture(guest, 'kbo-revisit.png');
 await guest.getByRole('button',{name:'닫기'}).click();
 await code('380'); await guest.locator('#nextStageBtn').click();
 await guest.locator('[data-tool="driver"]').click(); await guest.locator('#hiddenClueBox').waitFor();
 await capture(guest, 'kbo-guest.png');
 await code('274'); await guest.locator('#nextStageBtn').click();
 await guest.locator('#wordInput').fill('경기'); await guest.locator('#wordSubmit').click();
 await guest.getByRole('heading',{name:'탈출 성공! 🎉'}).waitFor();
 await capture(guest, 'kbo-victory.png');
 assert.deepEqual(errors,[]);
 console.log('Browser passed: creator login with test provider, publish, mobile guest, board, hint, prior clue, tool, victory.');
 } finally { await browser.close(); app.close(); }
})().catch(e=>{app.close();console.error(e);process.exitCode=1;});
