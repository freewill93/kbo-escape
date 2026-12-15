# 배포 & 공동 테스트 안내 — 아카이브 룸 v2 (feat/escape-polish)

이 문서는 세 가지만 다룬다.
1. 로컬에서 바로 실행하기
2. 무료 호스팅(Render)에 올려 가족이 폰으로 접속하기
3. 같은 판(시드)으로 함께 테스트하기

---

## 1. 로컬 실행 (의존성 없음)

```bash
cd kbo-escape
node server.js                 # Node 18+ , npm install 불필요
# 브라우저: http://localhost:3000/         → v2 화면
#          http://localhost:3000/index.html → 기존 두산 편 프로토타입
#          http://localhost:3000/healthz    → {"ok":true}
```

- 포트 변경: `PORT=8080 node server.js`
- 세션은 **서버 메모리**에만 있다. 서버를 껐다 켜면 진행 중인 판은 사라진다(새 판 시작 필요).
- 정답 판정·시도 제한·페널티·도구 사용·숨은 단서 공개는 전부 서버가 한다.
  브라우저에는 열린 구역의 단서 본문과 이미 드러난 숨은 단서만 내려간다.

### 검사(테스트)

```bash
node --test tests/             # 카탈로그 14 + 서버/시나리오 16 = 30개
```

`tests/server.test.cjs`가 확인하는 것: 헬스체크·정적 서빙, 시드 재현(코드·코드표·코드판 클루·숨은 단서),
도구 획득/장착/사용, 잠긴 구역 거부, 코드판 배치 판정, 4단계 전 구간 클리어, 오답 잠금.

### 실플레이 자동 검증(헤드리스 Chromium)

```bash
python3 tools/e2e_playwright.py          # 스크린샷은 results/ 에 저장
```

필요한 것: Python 3 + Playwright(`pip install playwright && playwright install chromium`). Node 경로가 다르면
`NODE_BIN=/usr/local/bin/node python3 tools/e2e_playwright.py` 처럼 넘긴다.

인트로 → 코드판 배치 → 소품·도구 → 숨은 단서 → 다이얼/휠/키패드 4단계 → 탈출 엔딩 → 세로 화면까지
UI로 직접 진행한다. 같은 시드로 서버가 만든 판을 정답지로 쓰므로 코드가 바뀌어도 그대로 돈다.

---

## 2. Render 무료 배포

### 준비물
- GitHub 저장소 `freewill93/kbo-escape` (이 브랜치 `feat/escape-polish`가 푸시되어 있어야 한다)
- Render 계정(무료) — GitHub 로그인

### 절차 (웹 대시보드)

1. https://dashboard.render.com → **New +** → **Blueprint**
2. 저장소 `freewill93/kbo-escape` 선택 → 브랜치는 `feat/escape-polish` (Blueprint 파일의 `branch` 값)
3. Render가 `render.yaml`을 읽어 서비스(`kbo-escape-v2`, Free, Singapore)를 만든다 → **Apply**
4. 첫 배포가 끝나면 주소가 나온다: `https://kbo-escape-v2.onrender.com` (이름을 바꾸면 주소도 바뀐다)
5. 확인:
   - `https://<서비스>.onrender.com/healthz` → `{"ok":true}`
   - `https://<서비스>.onrender.com/` → 인트로 화면
6. 이후 `feat/escape-polish`에 푸시하면 자동 재배포된다(autoDeploy 기본값).

Blueprint 없이 손으로 만들 경우 같은 값으로 **New + → Web Service**를 만들면 된다.

| 항목 | 값 |
| --- | --- |
| Runtime | Node |
| Branch | `feat/escape-polish` |
| Build Command | `true` (무동작 — 의존성 0). `npm install --omit=dev`로 바꿔도 같다 |
| Start Command | `node server.js` |
| Health Check Path | `/healthz` |
| Instance Type | Free |

### 무료 플랜에서 알아 둘 것
- **15분 무접속이면 잠들고, 다음 접속에 1분 안팎** 걸린다(첫 접속이 느린 이유). 배포 직후·테스트 전에 한 번 열어 두면 좋다.
- 서버가 재시작/슬립하면 **메모리 세션이 사라진다** → 진행 중이던 판은 이어지지 않는다. 게임은 20분 안에 끝나므로 보통 문제되지 않지만, 중간에 잠들면 새 판을 시작해야 한다.
- 파일 시스템은 임시다(이 게임은 파일을 쓰지 않는다).
- 세션 ID가 평문으로 오가지 않도록 HTTPS 주소로 접속한다(Render는 기본 HTTPS).

---

## 3. 같은 판으로 함께 테스트 (시드)

- 새 판을 시작하면 HUD 왼쪽에 **시드**(예: `E2E123`)가 표시된다. 누르면 공유 링크가 복사된다.
- 공유 링크 형태: `https://<주소>/?seed=E2E123&min=20`
  - `seed` : 같은 시드 = 같은 코드표·같은 퍼즐·같은 숨은 단서(자물쇠를 열 때 나오는 새 코드판 순서까지 같다)
  - `min`  : 25 / 20 / 15 (난이도·제한시간)
- 인트로 화면의 **시드 코드** 칸에 직접 넣어도 된다. 비우면 서버가 새 시드를 만든다.
- 엔딩 화면에서 `↺ 같은 시드로 다시`(같은 판 재도전) / `🎲 새 시드로 새 판`(완전히 새 판)을 고를 수 있다.
- 시드는 정답을 담고 있지 않다. 퍼즐을 재현하는 값일 뿐이고, 판정은 여전히 서버가 한다.

### 가족과 함께 굴리는 방식(권장)
1. 아빠: 새 시드로 한 판 → 엔딩에서 링크 복사 → 가족에게 카톡
2. 지후: 링크로 접속 → 같은 판을 각자 풀이 → 누가 덜 막히는지 비교
3. 코드·퍼즐을 고칠 때: `feat/escape-polish`에서 작업 → `node --test tests/` → `python3 tools/e2e_playwright.py` → 푸시(자동 배포)

---

## 4. 문제가 생기면

| 증상 | 확인 |
| --- | --- |
| 첫 접속이 1분 넘게 걸림 | 무료 인스턴스 슬립 → 정상. 한 번 더 새로고침 |
| "세션을 찾을 수 없습니다" | 서버 재시작/슬립으로 세션 소멸 → 새 판 시작 |
| `/healthz`가 4xx·5xx | Render 로그 확인. `healthCheckPath`가 `/healthz`인지, Start Command가 `node server.js`인지 |
| 배포가 "빌드 실패"로 멈춤 | `buildCommand`가 `true`인지 확인(빈 문자열은 검증에서 막칠 수 있다). 그래도 안 되면 `npm install --omit=dev`로 바꾼다 |
| 코드판 타일이 안 보임 | 브라우저 폭이 좁으면 세로 스크롤이 생긴다(팝업 안에서 스크롤). 가로 화면 권장 |
