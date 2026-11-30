# KBO 방탈출 v2 · 스테이지 메이커 (`feat/stage-maker`)

누구나 자기 KBO 지식으로 4단계 방탈출을 만들고, 게시판에 올리고, 링크 하나로 공유하는 기능입니다.
기획서 v2(2~6장, 9장 결정)와 게시판형 요구를 정적 GitHub Pages 환경에서 끝까지 동작하도록 구현했습니다.

- 게시판: `index.html` (첫 진입)
- 기존 두산 아카이브 룸 프로토타입: `doosan.html` (엔진·팀 데이터·이미지 그대로, 상단 고정 링크만 추가)
- 공식 4단계 샘플: `기록실의 마지막 봉투` — 소거 추리 → 순서 논리 → 재배열 규칙 → 연결 사슬

## 파일

| 파일 | 역할 |
| --- | --- |
| `js/room-model.js` | 구단 10팀, 난이도(하 5회·중 3회·상 2회), 저작 명세(spec)와 방(room) 검사 |
| `js/puzzle-types.js` | 자동 생성 가능한 8종 유형. `normalize` → `generate` → (필요 시) `finalize` → `solve` |
| `js/generator.js` | spec → room. 시드 기반 결정적 생성, 방 전용 코드표, 잠금 코드 조립, 힌트·규칙 치환 |
| `js/verifier.js` | 정답 유일성·순차 의존성·힌트 사다리·코드표 검사 |
| `js/share.js` | `#room=…` 공유 링크 인코딩/디코딩(base64url) |
| `js/store.js` | 방 저장·신고 어댑터. localStorage ↔ REST(`KBO_CONFIG.apiBase`) |
| `js/official-rooms.js` | 공식 샘플 방 저작 명세, 기존 프로토타입 카드 정보 |
| `js/app.js` | 라우터(`#/board`, `#/make`, `#/play/<id>`, `#room=…`), 토스트, 시트, 신고 |
| `js/ui-board.js` | 게시판: 카드, 구단·출처 필터, 링크 복사, 신고 |
| `js/ui-maker.js` | 4단계 마법사: 기본 설정 → 유형·정보 → 자동 생성·검증 → 미리보기·게시·공유 |
| `js/ui-player.js` | 순차 개방 플레이어: 구역 단서·코드표·시도 제한·힌트 사다리·신고 |
| `css/app.css` | 앱 스타일(모바일 우선, 어두운 기록실 톤) |
| `tests/*.test.cjs` | 모델·유형·생성기·검증기·공유·공식 방 테스트 80개 |

## 방 모델

저작 명세(spec)는 마법사 입력만 담고, 방(room)은 같은 spec·seed로 언제나 같은 결과가 나오는 생성물입니다.
그래서 공유 링크에는 방 전체가 아니라 spec만 들어갑니다.

```
spec: { title, team, difficulty, author, seed, stages[4]: { type, input } }
room: { schema, id, title, team, difficulty, attempts, seed, source,
        codebook[{key, code, stage}],
        stages[4]: { n, type, typeName, unlock, scene, clues[], hidden,
                     rule, question, puzzle, hints[3], answer{terms, code}, lock{code, digits} } }
```

- `codebook`은 방 전용 표입니다. 정답 단어 → 두 자리 코드이며, 코드는 `seed`로 섞어 실제 등번호·연도와 무관합니다.
  각 줄은 `stage`가 되어 그 구역에 도달해야 보입니다.
- `stages[n].hidden`은 **앞 자물쇠를 열어야 나오는 쪽지**입니다. 2~4단계는 이 쪽지 없이는 정답이 정해지지 않습니다.
- 잠금 코드 = 정답 단어들의 코드를 이어 붙인 값(2자리, 연결 사슬은 4자리).

## 생성 파이프라인

1. `validateSpec` — 제목·구단·난이도·제작자·4단계·유형 중복 검사
2. 단계마다 `type.normalize(input)` — 저작 입력 검사(예: 구분값 중복, 초성 중복, 숫자 형식)
3. `type.generate(input, ctx)` — 보이는 단서와 `hidden` 쪽지를 나눠 만든다. `ctx.hiddenNeeded`는 2단계부터 참
4. 같은 정답 단어가 두 단계에 쓰이면 거부 — 코드가 같아져 뒷 단계가 앞 구역 코드표로 풀리기 때문
5. 코드표 생성 — 단계별 정답 줄 + 잡음 줄, 코드 중복 없이 섞어 배정
6. `type.finalize` — 코드표가 있어야 조건을 만들 수 있는 유형(코드표 조회)과 사슬형 코드 확인
7. 잠금 코드 조립, 힌트·규칙의 `{{ANSWER}}`·`{{CODE}}` 치환
8. `validateRoom` — 플레이에 필요한 값이 다 있는지
9. `verifyRoom` — 아래 네 가지 검사

## 자동 검증이 보장하는 것 / 보장하지 않는 것

검사는 각 유형이 함께 정의한 `solve(puzzle, level)`을 씁니다.
`level='all'`은 쪽지까지 본 상태, `'visible'`은 현재 구역에서 눈에 보이는 단서만 본 상태입니다.

| 검사 | 방법 | 보장하는 것 |
| --- | --- | --- |
| 정답 유일성 | 후보·순열·조건을 모두 열거해 `all`에서 답이 하나이고 정답과 일치 | 그 퍼즐 모델 안에서 답이 하나 |
| 순차 의존성 | `visible`만으로는 답이 정해지지 않거나 다른 답이 나와야 함(1단계 예외). 정답 코드표 줄이 해당 구역에서 처음 열려야 함 | 앞 구역 정보만으로 뒷 단계를 풀 수 없음 |
| 힌트 사다리 | 3단이 모두 있고 3단이 정답 단어나 코드에 닿음 | 힌트 3단 존재 |
| 방 전용 코드표 | 두 자리 코드가 서로 다르고, 정답 줄이 해당 단계에 배정 | 상식(등번호·연도)으로 코드를 맞힐 수 없음 |

**보장하지 않는 것**

- 저작자가 넣은 KBO 사실의 진위(공식 방은 저장소에 정리된 기록만 사용, 저작자 방은 저작자 책임)
- 사람이 실제로 몇 분에 푸는지, 막히는 지점
- 단서가 실제 기록일 때 팬이 순서·정답을 바로 아는 지름길 — 코드표가 최종 코드는 막지만, 단서 자체를 아는 것은 막지 못합니다.
- 정적 사이트이므로 정답이 클라이언트 코드/데이터에 있다는 점(치팅 방지는 서버가 붙어야 가능)

## 공유 링크

```
https://freewill93.github.io/kbo-escape/#room=<base64url(JSON spec)>
```

- 받은 사람은 계정·저장 없이 바로 플레이합니다(방은 링크를 열 때 같은 시드로 재생성).
- 공식 샘플 spec 기준 약 1.5KB. 게시하지 않아도 링크만으로 공유할 수 있습니다.
- 링크가 잘리면 복구되지 않습니다. 짧은 링크·서버 저장은 Phase 5 백엔드 몫입니다.

## 저장·신고 어댑터

지금은 브라우저 localStorage로 동작합니다.

| 키 | 내용 |
| --- | --- |
| `kbo.rooms.v1` | 게시한 방 `{ id, spec, publishedAt }` (최근 60개) |
| `kbo.reports.v1` | 신고 `{ roomId, roomTitle, team, reason, detail, at, mode }` (최근 100개) |
| `kbo.author.v1` | 마지막으로 쓴 제작자 이름 |
| `kbo.draft.v1` | 마법사 임시 저장 |

서버가 준비되면 `window.KBO_CONFIG = { apiBase: "https://…/api" }`만 넣으면 같은 화면이 REST로 붙습니다.

```
GET  {apiBase}/rooms            → [{ id, spec, publishedAt }]
POST {apiBase}/rooms            ← { id, spec, publishedAt }
POST {apiBase}/reports          ← { roomId, roomTitle, team, reason, detail, at }
```

- 계정(구글·카카오 로그인)과 신고 검토·패널티는 서버에서 처리합니다. 지금 화면은 제작자 이름만 받습니다.
- 신고 기록에는 보낸 사람 식별자를 넣지 않습니다. 방 저작자 이름은 방 데이터에 들어 있습니다.

## 유형 8종

| id | 이름 | 기획서 번호 | 저작 입력 | 숨기는 결정 정보 |
| --- | --- | --- | --- | --- |
| `elimination` | 소거 추리 | 2 | 후보 4명 + 구분값 | 마지막 조건 카드 |
| `sequence` | 순서 논리 | 3 | 카드 4장 순서 + 물을 자리 | 가운데 순서 화살표 |
| `counting` | 기록 셈 | 5 | 기록 3개 + 계산 규칙 | 마지막 기록 숫자 |
| `initials` | 초성 복원 | 7 | 명단(첫 줄이 정답) | 명단 두 장 |
| `lookup` | 코드표 조회 | 12 | 코드표에 넣을 줄 3개 | 두 번째 조건 |
| `substitution` | 치환 암호 | 13 | 숨길 단어 | 치환표 한 줄 |
| `rearrange` | 재배열 규칙 | 15 | 글자 4개 | 두 번째 규칙 카드 |
| `chain` | 연결 사슬 | 20 | 시작값 + 관계 2개 | 봉투 겉면의 시작값 |

난센스 유형(기획서 11번 등)은 자동 생성 대상에서 뺐습니다(기획서 9장: 맛보기 전용).

## 실행과 검사

```bash
node --test tests/*.test.cjs     # 80 tests
node --check js/app.js           # 모든 js 파일 구문 검사
```

로컬 확인은 저장소 루트에서 정적 서버를 띄우고 `index.html`을 엽니다.

```bash
python3 -m http.server 8080
```

헤드리스 Chromium으로 게시판 → 공식 방 4단계 클리어 → 신고 → 마법사 생성·검증 → 게시 → 공유 링크(새 컨텍스트, 저장 없음)로 4단계 클리어 → 기존 두산 방 3단계 클리어까지 39개 항목과 콘솔 에러 0건을 확인했습니다(검증 스크립트는 저장소 밖 작업 폴더에서 실행).

## 남은 일 (Phase 5)

- 구글·카카오 로그인, 서버 저장·공유 링크 단축, 신고 검토·패널티·이의제기
- 방 수정·삭제, 인기순/최신순, 플레이 기록·통계
- 공식 방을 `kbo-data` 주간 수집과 연결(지금은 README에 정리된 기록을 손으로 옮김)
