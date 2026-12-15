#!/usr/bin/env python3
"""KBO 방탈출 v2 — 헤드리스 Chromium 실플레이 검증.

실제 `node server.js`를 임시 포트에 띄우고, 같은 시드로 만든 서버 판(코드·코드표)을
정답지로 삼아 인트로 → 코드판 배치 → 소품/도구(인벤토리) → 숨은 단서 →
4단계 자물쇠 해금 → 탈출 엔딩까지 UI로 직접 진행한다. 스크린샷은 results/에 남긴다.

실행: python3 tools/e2e_playwright.py
(의존성: 시스템에 이미 설치된 python playwright. 브라우저 라이브러리는 /workspace/.libs 사용)
"""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
NODE = os.environ.get('NODE_BIN', '/workspace/.runtime/node20/bin/node')
RESULTS = ROOT / 'results'
SEED = 'E2E123'
MINUTES = 20
PORTRAIT = {'width': 390, 'height': 844}
LANDSCAPE = {'width': 1280, 'height': 800}


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def start_server(port):
    env = dict(os.environ, PORT=str(port))
    proc = subprocess.Popen([NODE, 'server.js'], cwd=str(ROOT), env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    for _ in range(80):
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/healthz', timeout=1) as r:
                if json.loads(r.read()) == {'ok': True}:
                    return proc
        except Exception:
            time.sleep(0.2)
    raise RuntimeError('서버가 뜨지 않았습니다')


def puzzle(seed, minutes=MINUTES):
    """같은 시드로 서버가 만들 판을 미리 뽑아 정답지로 쓴다(같은 시드 = 같은 판)."""
    js = (
        "const m=require('./server.js');"
        f"const s=m.createSession({minutes},{json.dumps(seed)});"
        "console.log(JSON.stringify({seed:s.seed,codes:s.game.stages.map(x=>x.code),"
        "table:s.game.codeTable,roster:s.game.roster}));"
    )
    out = subprocess.check_output([NODE, '-e', js], cwd=str(ROOT), text=True)
    return json.loads(out.strip().splitlines()[-1])


def shot(page, name):
    RESULTS.mkdir(parents=True, exist_ok=True)
    path = RESULTS / f'{name}.png'
    page.screenshot(path=str(path))
    print(f'  📸 {path.relative_to(ROOT)}')
    return path


def wait_toasts(page, contains, timeout=8000):
    page.wait_for_function(
        "t => [...document.querySelectorAll('#toasts .toast')].some(e => e.textContent.includes(t))",
        arg=contains, timeout=timeout)


def start_game(page, url=None, minutes_label='보통 · 20분'):
    if url:
        page.goto(url)
    page.wait_for_selector('#intro')
    page.locator('.diff-btn', has_text=minutes_label).click()
    page.wait_for_selector('#intro.hidden', state='attached')
    page.wait_for_function("() => document.querySelector('#stageBadge').textContent.trim() === '1 / 4'")


def close_sheet(page):
    if page.locator('.modal.open').count():
        page.click('#sheetClose')
        page.wait_for_selector('.modal.open', state='detached')


def open_prop(page, label):
    page.locator(f'button.hot[aria-label="{label}"]').first.click()
    page.wait_for_selector('.modal.open')
    page.wait_for_timeout(320)


def equip(page, name):
    page.locator('.inv-item', has_text=name).first.click()
    page.wait_for_selector('.inv-item.on')
    page.wait_for_timeout(250)


def main():
    info = puzzle(SEED)
    codes = info['codes']
    table = info['table']
    print(f'시드 {info["seed"]} · 코드 {codes} · 코드표 {table}')

    port = free_port()
    proc = start_server(port)
    base = f'http://127.0.0.1:{port}'
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(args=['--no-sandbox'])
            ctx = browser.new_context(viewport=LANDSCAPE, locale='ko-KR',
                                      device_scale_factor=1)
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
            page.on('console', lambda m: errors.append(f'console.{m.type}: {m.text}')
                    if m.type == 'error' else None)

            # 1) 인트로 (가로)
            page.goto(f'{base}/?seed={SEED}&min={MINUTES}')
            page.wait_for_selector('#intro')
            assert page.input_value('#seedInput') == SEED, '주소의 시드가 인트로에 반영되지 않음'
            assert '같은 판' in page.inner_text('#seedHint')
            shot(page, '01-intro-landscape')

            # 2) 새 판 시작 + 시드 표시
            start_game(page, f'{base}/?seed={SEED}&min={MINUTES}')
            assert page.inner_text('#seedVal').strip() == SEED, '시드 칩이 표시되지 않음'
            shot(page, '02-scene-stage1')

            # 3) 소품 열기(신문 스크랩) → 도구 획득
            open_prop(page, '신문 스크랩 뭉치')
            assert page.locator('.doc-newspaper').count() or '신문' in page.inner_text('#sheetTitle')
            assert page.locator('.found-item').count(), '소품에서 도구가 나오지 않음'
            shot(page, '03-clue-newspaper')
            close_sheet(page)

            # 4) 인벤토리 장착 → 벽면 핫스팟 등장
            assert page.locator('.inv-item', has_text='확대경').count(), '확대경이 인벤토리에 없음'
            equip(page, '확대경')
            assert page.locator('button.hot.wall').count() >= 1, '도구 장착 후 벽면 핫스팟이 없음'
            assert '장착' in page.inner_text('#invHint')
            shot(page, '04-inventory-equipped')

            # 5) 엉뚱한 곳에 쓰면 아무 일도 없다
            page.locator('button.hot.wall').nth(0).click()
            wait_toasts(page, '확대경')
            page.wait_for_timeout(400)

            # 6) 포스터에 확대경 → 숨은 잔글씨 + 확인된 자리
            open_prop(page, '초성 포스터')
            page.click('#useHere')
            page.wait_for_selector('.modal.open')
            page.wait_for_function("() => document.querySelector('#sheetTitle').textContent.includes('귀퉁이')")
            assert '도구로 확인' in page.inner_text('#confirmed'), '확인된 자리가 표시되지 않음'
            shot(page, '05-hidden-reveal-magnifier')
            close_sheet(page)

            # 7) 코드판 배치 (탭 배치 UI로 10개 전부)
            page.click('#codeBtn')
            page.wait_for_selector('.code-layout')
            page.wait_for_timeout(450)
            shot(page, '06-codeboard')
            for name, digit in table.items():
                page.locator(f'.tray-tile[data-digit="{digit}"]').first.click()
                page.locator(f'.code-slot[data-name="{name}"]').first.click()
            page.wait_for_selector('.code-submit:not([disabled])')
            page.locator('.code-submit').click()
            page.wait_for_function(
                "() => document.querySelector('#sheetTitle').textContent.includes('배치 완료')", timeout=15000)
            shot(page, '07-codeboard-aligned')
            close_sheet(page)

            # 8) 메모장 (판 도중: HUD 메모 → 자동 저장 → 사이드 미리보기)
            page.click('#memoBtn')
            page.wait_for_selector('#memoArea')
            page.fill('#memoArea', '코드표: 박철순=3\n확인된 자리: 금고 3번째')
            page.wait_for_timeout(600)
            shot(page, '08-memo-pad')
            page.click('#memoDone')
            page.wait_for_timeout(300)
            assert '코드표' in page.inner_text('#memoPreview'), '메모가 저장/미리보기 되지 않음'

            # 9) 1단계 금고 다이얼
            page.locator('button.hot.lock[aria-label="금고 자물쇠"]').click()
            page.wait_for_selector('.dial-stage')
            page.wait_for_timeout(450)
            shot(page, '09-lock-dial')
            for ch in codes[0]:
                page.locator(f'.dial-num[data-n="{ch}"]').click()
                page.click('.dial-hub')
            page.wait_for_function("() => document.querySelector('#stageBadge').textContent.trim() === '2 / 4'",
                                   timeout=15000)
            shot(page, '10-unlock-stage2')

            # 9) 2단계 소품에서 UV 손전등 → 벽면 형광 글씨
            open_prop(page, '기록 좌표표')
            assert page.locator('.found-item').count(), 'UV 손전등을 얻지 못함'
            close_sheet(page)
            equip(page, 'UV 손전등')
            page.locator('button.hot.wall').nth(1).click()
            page.wait_for_function("() => document.querySelector('#sheetTitle').textContent.includes('형광')")
            shot(page, '11-hidden-reveal-uv')
            close_sheet(page)

            # 10) 2단계 서랍 휠
            page.locator('button.hot.lock[aria-label="서랍 자물쇠"]').click()
            page.wait_for_selector('.wheels')
            page.wait_for_timeout(450)
            shot(page, '12-lock-wheels')
            for i, ch in enumerate(codes[1]):
                up = int(ch)
                down = (10 - int(ch)) % 10
                for _ in range(min(up, down)):
                    dirn = '1' if up <= down else '-1'
                    page.locator(f'.wheel button[data-i="{i}"][data-dir="{dirn}"]').click()
            page.locator('[data-pull]').click()
            page.wait_for_function("() => document.querySelector('#stageBadge').textContent.trim() === '3 / 4'",
                                   timeout=15000)
            shot(page, '13-unlock-stage3')

            # 11) 3단계 소품에서 드라이버 → 캐비닛 뒤판 메모
            open_prop(page, '응원 깃발 줄')
            assert page.locator('.found-item').count(), '드라이버를 얻지 못함'
            close_sheet(page)
            equip(page, '일자 드라이버')
            walls = page.locator('button.hot.wall')
            walls.nth(2).click()
            page.wait_for_function("() => document.querySelector('#sheetTitle').textContent.includes('배전판')")
            shot(page, '14-hidden-reveal-driver')
            close_sheet(page)

            # 12) 3단계 캐비닛 키패드
            page.locator('button.hot.lock[aria-label="캐비닛 자물쇠"]').click()
            page.wait_for_selector('.keypad')
            page.wait_for_timeout(450)
            shot(page, '15-lock-cabinet')
            for ch in codes[2]:
                page.locator(f'.keypad button[data-k="{ch}"]').click()
            page.locator('.keypad button[data-k="입력"]').click()
            page.wait_for_function("() => document.querySelector('#stageBadge').textContent.trim() === '4 / 4'",
                                   timeout=15000)
            shot(page, '16-unlock-stage4')

            # 13) 4단계 출구 도어락 → 탈출
            page.locator('button.hot.lock[aria-label="출구 도어락 자물쇠"]').click()
            page.wait_for_selector('.keypad')
            page.wait_for_timeout(450)
            shot(page, '17-lock-door')
            for ch in codes[3]:
                page.locator(f'.keypad button[data-k="{ch}"]').click()
            page.locator('.keypad button[data-k="입력"]').click()
            page.wait_for_selector('#ending:not(.hidden)', timeout=15000)
            page.wait_for_timeout(900)
            assert '탈출 성공' in page.inner_text('#endingCard'), '승리 엔딩이 아님'
            assert SEED in page.inner_text('#endingCard'), '엔딩에 시드 공유 정보가 없음'
            shot(page, '18-ending-win')

            # 15) 세로 뷰포트 (회전 안내 → 세로 플레이)
            pctx = browser.new_context(viewport=PORTRAIT, locale='ko-KR', is_mobile=False)
            ppage = pctx.new_page()
            ppage.on('pageerror', lambda e: errors.append(f'portrait pageerror: {e}'))
            ppage.goto(f'{base}/?seed={SEED}')
            ppage.wait_for_selector('#rotate')
            assert ppage.locator('#rotate').is_visible(), '세로에서 회전 안내가 보이지 않음'
            shot(ppage, '19-portrait-rotate-notice')
            ppage.click('#rotateOk')
            ppage.wait_for_timeout(300)
            shot(ppage, '20-portrait-intro')
            # 회전 안내를 끈 뒤에는 다시 이동하지 않고 그 화면에서 시작한다(새로고침하면 안내가 되살아난다)
            start_game(ppage, None, '보통 · 20분')
            ppage.wait_for_timeout(900)
            shot(ppage, '21-portrait-play')
            pctx.close()
            ctx.close()
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    if errors:
        print('\n❌ 콘솔/페이지 오류:')
        for e in errors:
            print('  -', e)
        sys.exit(1)
    print('\n✅ 실플레이 검증 통과: 인트로 → 코드판 → 도구/숨은 단서 → 4단계 해금 → 엔딩')
    print(f'   스크린샷 {len(list(RESULTS.glob("*.png")))}장 · results/')


if __name__ == '__main__':
    main()
