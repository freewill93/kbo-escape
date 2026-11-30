#!/usr/bin/env python3
"""KBO 방탈출 스테이지 메이커 — 로컬 HTTP + 헤드리스 Chromium 화면 검증.

준비:
    pip install playwright
    playwright install chromium
    # 리눅스에서 공유 라이브러리가 빠지면 playwright install-deps chromium

실행:
    python3 tools/verify-ui.playwright.py
스크린샷은 _shots/ 에 저장됩니다(저장소에는 올리지 않음).
"""
import http.server, socketserver, threading, functools, json, os, re, sys, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "_shots")
os.makedirs(SHOTS, exist_ok=True)

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

def serve():
    handler = functools.partial(Handler, directory=ROOT)
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, httpd.server_address[1]

results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + ((" · " + str(detail)) if detail else ""))

httpd, port = serve()
base = f"http://127.0.0.1:{port}/"
print("serving", base)

console_errors = []
with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: console_errors.append("pageerror: " + str(e)))

    # ---------- 1. 게시판 ----------
    page.goto(base, wait_until="load")
    page.wait_for_selector(".room-card")
    check("게시판 첫 진입 렌더", page.locator(".room-card").count() >= 2, page.locator(".room-card").count())
    check("상단 내비게이션 4개", page.locator(".nav a").count() == 4)
    check("게시판 필터 존재", page.locator("[data-filter=team]").count() == 1 and page.locator("[data-filter=source]").count() == 1)
    teams = page.locator(".room-card .team-badge").all_inner_texts()
    check("구단 배지 표시", any("두산" in t for t in teams), teams)
    srcs = page.locator(".room-card .src").all_inner_texts()
    check("출처 배지 표시(공식/저작자)", "공식 검증" in srcs, srcs)
    page.screenshot(path=f"{SHOTS}/01-board.png", full_page=True)

    # 필터 동작
    page.select_option("[data-filter=source]", "author")
    page.wait_for_timeout(120)
    check("저작자 필터(아직 저작자 방 없음) 안내", page.locator(".empty").count() == 1)
    page.select_option("[data-filter=source]", "all")
    page.wait_for_timeout(120)

    # ---------- 2. 공식 4단계 방 플레이 ----------
    page.click("a[href='#/play/official-doosan-last-envelope']")
    page.wait_for_selector(".stagebox")
    check("공식 방 1구역 표시", page.locator(".zonebar li.now").count() == 1 and "금속 금고" in page.inner_text(".zonebar li.now"), page.inner_text(".zonebar li.now").replace("\n"," "))
    check("코드표 노출", page.locator(".codebook table tr").count() >= 3)
    check("힌트 사다리 3단 버튼", page.locator(".hint-btn").count() == 3)
    check("쪽지(구역1) 없음", page.locator(".clue.reveal").count() == 0)

    codes = page.evaluate("KBOGenerator.buildRoom(KBOOfficial.SAMPLE_SPEC).room.stages.map(s=>s.lock.code)")
    check("공식 방 코드 4개 산출", len(codes) == 4, codes)

    # 오답 → 시도 감소
    for d in codes[0][:-1]:
        page.click(f"[data-act=key][data-v='{d}']")
    wrong = (codes[0][0] if False else None)
    # 틀린 코드 입력: 마지막 자리를 +1
    last = str((int(codes[0][-1]) + 1) % 10)
    page.click(f"[data-act=key][data-v='{last}']")
    page.click("[data-act=enter]")
    page.wait_for_timeout(150)
    tries_txt = page.inner_text(".kp-head .tries")
    check("오답 시 남은 시도 감소", "남은 시도 4" in tries_txt, tries_txt)
    check("오답 메시지", "맞지 않습니다" in page.inner_text(".kp-msg"), page.inner_text(".kp-msg"))

    # 정답 입력 → 2구역, 쪽지 노출
    for d in codes[0]:
        page.click(f"[data-act=key][data-v='{d}']")
    page.click("[data-act=enter]")
    page.wait_for_selector(".stagebox[data-stage='2']")
    check("1구역 클리어 후 2구역", "잠긴 서랍" in page.inner_text(".zonebar li.now"), page.inner_text(".zonebar li.now").replace("\n"," "))
    check("2구역 쪽지 노출", page.locator(".clue.reveal").count() == 1, page.inner_text(".clue.reveal h3"))
    check("1구역 해금 표시", page.locator(".zonebar li.done").count() == 1)
    page.screenshot(path=f"{SHOTS}/02-stage2.png", full_page=True)

    # 힌트 열기
    page.click(".hint-btn")
    page.wait_for_timeout(120)
    check("힌트 1단 열림", page.locator(".hint.on .hint-txt").count() == 1)

    # 나머지 구역 클리어
    for i in range(1, 4):
        page.wait_for_selector(f".stagebox[data-stage='{i+1}']")
        for d in codes[i]:
            page.click(f"[data-act=key][data-v='{d}']")
        page.click("[data-act=enter]")
        page.wait_for_timeout(350)
    page.wait_for_selector(".win")
    check("4단계 클리어 → 탈출 성공", "탈출 성공" in page.inner_text(".win h1"))
    check("승리 화면 코드 사슬 4개", page.locator(".chain li").count() == 4)
    page.screenshot(path=f"{SHOTS}/03-win.png", full_page=True)

    # ---------- 3. 신고 모달 ----------
    page.goto(base + "#/board", wait_until="load")
    page.wait_for_selector(".room-card")
    page.click("a[href='#/play/official-doosan-last-envelope']")
    page.wait_for_selector(".stagebox")
    page.click("[data-act=report]")
    page.wait_for_selector(".sheet")
    check("신고 모달 열림", page.locator("[data-reason]").count() == 1)
    page.fill("[data-detail]", "검증용 신고 메모")
    page.click("[data-act=send-report]")
    page.wait_for_timeout(300)
    check("신고 접수 토스트", page.locator(".toast").count() >= 1, page.inner_text("#toasts") if page.locator("#toasts").count() else "")
    reports = page.evaluate("JSON.parse(localStorage.getItem('kbo.reports.v1')||'[]')")
    check("신고 어댑터 기록", len(reports) == 1 and reports[0]["reason"], reports[:1])

    # ---------- 4. 방 만들기 마법사 ----------
    page.goto(base + "#/make", wait_until="load")
    page.wait_for_selector(".wizard-card")
    page.evaluate("localStorage.removeItem('kbo.draft.v1')")
    page.goto(base + "#/make", wait_until="load")
    page.wait_for_selector(".wizard-card")
    check("마법사 1단계", "기본 설정" in page.inner_text(".steps li.now"))
    page.fill("[data-f=title]", "검증용 기록실")
    page.fill("[data-f=author]", "테스터")
    page.click(".radio-row .radio:nth-child(2)")
    page.wait_for_timeout(100)
    page.click("[data-act=next]")
    page.wait_for_selector(".edit")
    check("마법사 2단계 · 단계 편집 4개", page.locator(".edit").count() == 4)

    # 각 단계 예시 채우기
    for i in range(4):
        page.click(f"[data-preset='{i}']")
        page.wait_for_timeout(80)
    page.screenshot(path=f"{SHOTS}/04-maker-step2.png", full_page=True)
    page.click("[data-act=next]")
    page.wait_for_selector(".verify", timeout=8000)
    check("자동 생성·검증 통과", "pass" in page.get_attribute(".verify", "class"), page.inner_text(".verify"))
    checks = page.locator(".checks .check").count()
    check("검증 항목 5개", checks == 5, checks)
    page.screenshot(path=f"{SHOTS}/05-maker-step3.png", full_page=True)
    page.click("[data-act=next]")
    page.wait_for_selector(".sharebox")
    share = page.input_value("[data-share-input]")
    check("공유 링크 발급(#room=)", "#room=" in share, share[:80])
    page.click("[data-act=publish]")
    page.wait_for_timeout(400)
    check("게시 완료 표시", page.locator(".publish .ok").count() == 1, page.inner_text(".publish")[:120])
    page.screenshot(path=f"{SHOTS}/06-maker-step4.png", full_page=True)

    rooms = page.evaluate("JSON.parse(localStorage.getItem('kbo.rooms.v1')||'[]')")
    check("게시판 저장소에 방 1개", len(rooms) == 1 and rooms[0]["id"], rooms[0]["id"] if rooms else None)

    # 미리 플레이
    page.click("[data-act=preview-play]")
    page.wait_for_selector(".stagebox")
    check("미리보기 플레이 진입", "미리보기" in page.inner_text(".ph-mid"))
    page.screenshot(path=f"{SHOTS}/07-preview-play.png", full_page=True)

    # 게시한 방이 게시판에 나타나고 id로 열린다
    page.goto(base + "#/board", wait_until="load")
    page.wait_for_selector(".room-card")
    page.wait_for_timeout(350)
    check("게시판 카드 3개(공식2+저작자1)", page.locator(".room-card").count() == 3, page.locator(".room-card").count())
    check("저작자 방 카드 출처 배지", page.locator(".src.author").count() == 1, page.locator(".src.author").all_inner_texts())
    page.goto(base + "#/play/" + rooms[0]["id"], wait_until="load")
    page.wait_for_selector(".stagebox")
    check("게시한 방을 id로 열기", "검증용 기록실" in page.inner_text(".ph-mid h1"))
    page.goto(base + "#/make", wait_until="load")
    page.wait_for_selector(".wizard-card")
    page.wait_for_timeout(200)
    check("마법사 재진입 시 4단계 복원", page.locator("[data-act=preview-play]").count() == 1, page.inner_text(".steps li.now"))

    # ---------- 5. 공유 링크를 새 컨텍스트(로그인·저장 없음)에서 플레이 ----------
    ctx2 = browser.new_context(viewport={"width": 420, "height": 900})
    p2 = ctx2.new_page()
    p2.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    p2.on("pageerror", lambda e: console_errors.append("pageerror: " + str(e)))
    p2.goto(share, wait_until="load")
    p2.wait_for_selector(".stagebox")
    check("공유 링크만으로 플레이(계정 없음)", "검증용 기록실" in p2.inner_text(".ph-mid h1"))
    check("저작자 입력 배지 표시", p2.locator(".src.author").count() >= 1, p2.locator(".src.author").all_inner_texts())
    stored = p2.evaluate("localStorage.getItem('kbo.rooms.v1')")
    check("공유 링크 플레이어에 방 저장 없음", stored is None, stored)
    codes2 = p2.evaluate("KBOGenerator.buildRoom(KBOShare.parseHash(location.hash).spec).room.stages.map(s=>s.lock.code)")
    for i, code in enumerate(codes2):
        p2.wait_for_selector(f".stagebox[data-stage='{i+1}']")
        for d in code:
            p2.click(f"[data-act=key][data-v='{d}']")
        p2.click("[data-act=enter]")
        p2.wait_for_timeout(300)
    p2.wait_for_selector(".win")
    check("공유 링크로 4단계 클리어", "탈출 성공" in p2.inner_text(".win h1"))
    p2.screenshot(path=f"{SHOTS}/08-shared-mobile-win.png", full_page=True)

    # ---------- 5b. 시도 소진 → 잠금 · 재도전 ----------
    ctx4 = browser.new_context(viewport={"width": 900, "height": 900})
    p5 = ctx4.new_page()
    p5.on("pageerror", lambda e: console_errors.append("pageerror(lock): " + str(e)))
    p5.goto(base + "#/play/official-doosan-last-envelope", wait_until="load")
    p5.wait_for_selector(".stagebox")
    wrong = "00" if codes[0] != "00" else "11"
    for _ in range(5):
        for d in wrong:
            p5.click(f"[data-act=key][data-v='{d}']")
        p5.click("[data-act=enter]")
        p5.wait_for_timeout(120)
    check("시도 소진 시 잠금 패널", p5.locator(".lockpanel").count() == 1, p5.inner_text(".lockpanel h3") if p5.locator(".lockpanel").count() else "")
    check("잠금 시 키패드 숨김", p5.locator(".keypad").count() == 0)
    p5.click("[data-act=restart]")
    p5.wait_for_timeout(250)
    check("재도전 시 처음 구역·시도 회복", "남은 시도 5" in p5.inner_text(".kp-head"), p5.inner_text(".kp-head").replace("\n", " "))
    p5.screenshot(path=f"{SHOTS}/12-lock-restart.png")

    # ---------- 6. 기존 두산 프로토타입 ----------
    page3 = ctx.new_page()
    page3.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page3.on("pageerror", lambda e: console_errors.append("pageerror: " + str(e)))
    page3.goto(base + "doosan.html", wait_until="load")
    page3.wait_for_selector("#introCard .btn")
    check("두산 프로토타입 진입", "두산" in page3.title(), page3.title())
    page3.click("#introCard [data-act=start]")
    page3.wait_for_timeout(200)
    page3.click("[data-obj=safe]")
    page3.wait_for_selector("#kp-safe")
    for d in "054":
        page3.click(f"#kp-safe [data-act=key][data-v='{d}']")
    page3.click("#kp-safe [data-act=enter]")
    page3.wait_for_timeout(300)
    page3.keyboard.press("Escape")
    check("두산 금고 054 열림", page3.locator(".pill.done").count() >= 1, page3.locator(".pill.done").count())
    page3.click("[data-obj=drawer]")
    page3.wait_for_selector("#kp-drawer")
    for d in "356":
        page3.click(f"#kp-drawer [data-act=key][data-v='{d}']")
    page3.click("#kp-drawer [data-act=enter]")
    page3.wait_for_timeout(300)
    page3.keyboard.press("Escape")
    page3.click("[data-obj=exit]")
    page3.wait_for_selector("#kp-exit")
    for d in "2122":
        page3.click(f"#kp-exit [data-act=key][data-v='{d}']")
    page3.click("#kp-exit [data-act=enter]")
    page3.wait_for_timeout(500)
    check("두산 방 3단계 탈출 성공", page3.locator("#win.on").count() == 1, page3.inner_text("#winLead")[:40])
    page3.screenshot(path=f"{SHOTS}/09-doosan-win.png", full_page=True)
    check("두산 방에서 게시판 복귀 링크", page3.locator(".go-hub").count() == 1)

    # ---------- 7. 모바일 게시판/플레이 화면 ----------
    ctx3 = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    p4 = ctx3.new_page()
    p4.on("pageerror", lambda e: console_errors.append("pageerror(mobile): " + str(e)))
    p4.goto(base, wait_until="load")
    p4.wait_for_selector(".room-card")
    p4.screenshot(path=f"{SHOTS}/10-board-mobile.png", full_page=True)
    p4.click("a[href='#/play/official-doosan-last-envelope']")
    p4.wait_for_selector(".stagebox")
    p4.screenshot(path=f"{SHOTS}/11-play-mobile.png", full_page=True)
    check("모바일 플레이 화면 렌더", p4.locator(".keypad").count() == 1)

    browser.close()

httpd.shutdown()
check("콘솔 에러 0건", len(console_errors) == 0, console_errors[:5])
fails = [r for r in results if not r[1]]
print(f"\n{len(results)-len(fails)}/{len(results)} passed")
sys.exit(1 if fails else 0)
