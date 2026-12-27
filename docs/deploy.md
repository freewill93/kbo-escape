# Railway + MongoDB Atlas 배포 체크리스트

이 브랜치는 서버 코드를 제공합니다. 클라우드 계정, 결제, 도메인 또는 Google Cloud 프로젝트를 만들거나 변경하지 않습니다.

## 로컬과 운영 저장 방식

- Node 24 LTS 권장(최소 22.24). `npm ci` → `npm test` → `npm start`.
- 로컬 기본: `http://localhost:3000`. `MONGODB_URI` 없이 방과 로그인은 SQLite에 저장합니다. 본편과 공유 방 게임 진행 및 로그인 도중의 정보는 메모리에 있어 재시작하면 초기화됩니다. Google 설정 없이 본편은 플레이할 수 있지만 제작자 로그인은 꺼집니다.
- `MONGODB_URI`를 넣으면 방, 로그인, 진행 중인 Google 인증, 본편 및 공유 게임 진행이 MongoDB에 저장됩니다. MongoDB 연결이 안 되면 오류로 종료하며 SQLite로 몰래 되돌아가지 않습니다. 기존 SQLite 파일이나 배포 전 로그인 세션을 자동으로 옮기지 않습니다. 이미 SQLite에 운영 방이 있다면 먼저 별도 마이그레이션이 필요합니다.
- Atlas 모드에서 앱이 다시 시작돼도 서버 세션은 만료 시각까지 유지됩니다. 브라우저 새로고침 뒤에도 플레이 화면을 복원한다는 의미는 아닙니다. 게임 세션 수명은 2시간, 로그인 중간 정보는 10분, 로그인 쿠키는 7일입니다. MongoDB TTL 인덱스 삭제가 늦더라도 앱은 만료된 상태를 읽지 않습니다. 플레이 시간은 절대 서버 시각으로 계산하므로 재배포나 앱 슬립이 타이머를 멈추지 않습니다.

## 1. Atlas

1. 운영자 소유 Atlas 프로젝트와 클러스터를 준비합니다. 운영 DB(기본 `kbo_escape`)만 읽고 쓸 수 있는 전용 DB 사용자를 만드세요. 앱 시작 시 해당 DB에 인덱스를 생성할 권한이 필요합니다. 조직 관리자 권한은 앱에 주지 않습니다.
2. Atlas **Connect → Drivers**에서 `mongodb+srv://` 연결 문자열을 준비하세요. 사용자 이름과 비밀번호가 포함된 문자열 자체가 비밀입니다. Git, 이슈/PR, 로그 또는 채팅에 올리지 말고 Railway 변수에 등록하세요. 운영 DB의 읽기 권한을 분리하고, SQLite나 다른 환경과 섞지 마세요.
3. Atlas [IP 액세스 목록](https://www.mongodb.com/docs/atlas/security/ip-access-list/)에서 실제 Railway의 **송신 IP**를 허용해야 합니다. Railway가 문서화한 [고정 송신 IP](https://docs.railway.com/networking/static-outbound-ips)는 Pro 기능입니다. Free/Hobby에서 장기적으로 IP를 제한할 수 있다고 가정하지 말고, 배포 전에 사용할 네트워크 설정과 비용을 정하세요. 인터넷 전체 허용을 기본으로 설정하지 않습니다.
4. 백업·보존기간과 복구 경로를 정합니다. Atlas 무료 플랜이 운영 백업 요구를 충족하는지는 별도로 확인하고, 운영 전에 방의 백업 및 복구를 시험하세요.

## 2. Railway

1. Railway 계정에 GitHub를 연결하고 해당 저장소를 Railway GitHub App에 허용합니다. 공개 소스 주소를 복사해 연결하는 대신 비공개 전환 후에도 권한이 남는 연결 방식을 선택하세요. 배포할 브랜치와 자동 배포 여부를 확인합니다.
2. Node 24 LTS를 쓰고, 빌드에서 `npm ci`, 실행에서 `npm start`를 사용합니다. 아래 변수를 입력하고 Railway의 HTTPS 도메인을 생성 또는 연결하세요. `APP_ORIGIN`은 실제 플레이와 Google 로그인에 쓰는 주소여야 합니다.
3. Healthcheck Path는 `/healthz`로 설정합니다. 이 경로는 MongoDB에 실제로 접속할 수 있을 때 성공합니다. 초기 연결과 인덱스 생성이 끝나기 전에는 서버가 뜨지 않습니다. 처음에는 한 인스턴스로 운영하고 사용량·오류·콜드 스타트를 확인하세요.

| 환경변수 | 설정 |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | 최종 HTTPS 주소. 경로 및 뒤쪽 슬래시 없이 설정 |
| `MONGODB_URI` | 운영 Atlas 연결 문자열. Railway의 비밀 변수로 저장 |
| `MONGODB_DB` | 선택. 기본 `kbo_escape`. 앱 전용 DB 권한과 일치 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 운영자 소유 Google 웹 OAuth 클라이언트. Railway 변수에 저장 |
| `PORT` | Railway가 지정하는 값을 사용 |
| `HOST` | 앱의 운영 기본값 `0.0.0.0`을 그대로 사용 |
| `KBO_ROSTER_ADMIN_EMAIL` | 선택. 지정된 Google 관리자 주소 한 개. 미설정 시 명단 업데이트 비활성화 |
| `KBO_DB_PATH` | Atlas에서는 사용하지 않음. SQLite 운영 시 영구 디스크의 절대 경로 |

세션 서명용 별도 환경변수는 필요하지 않습니다. 쿠키의 임의 토큰은 서버에서 검증하고 저장소에는 로그인 토큰의 해시만 남깁니다. MongoDB 접속에 실패하거나 운영용 Google 설정이 비어 있으면 서버가 기동하지 않습니다.

## 3. Google 로그인 및 출시 시험

- 웹 OAuth 클라이언트의 승인된 리디렉션에 `APP_ORIGIN` + `/account/google/callback`을 정확히 등록합니다. 누구나 Google 계정으로 이용하려면 External 및 게시 상태를 확인하세요. 일반 제작자 로그인은 `openid`만 요청하고 [선수 명단 관리자 로그인](roster-data.md)에서는 별도로 `email`을 요청합니다. Google의 표시 이름/로고/도메인 검증 요구는 계정에서 확인합니다.
- 모바일과 데스크톱에서 실제 로그인, 취소, 로그아웃, 비공개 미리보기, 게스트 공유 방, 본편을 점검하세요. 재배포 뒤 같은 브라우저에서 열려 있던 판과 저장된 공유 링크가 그대로 동작하는지 확인하세요.
- 운영자 연락처, 유해 콘텐츠/권리 침해 신고 및 삭제, 계정 정보 삭제 요청, 호스트 로그 및 백업 보존기간을 정해 안내에 반영하세요. [콘텐츠 권리 점검](copyright-audit.md)의 남은 항목도 확인하세요.
- 무료 티어 적합 여부는 네트워크, 사용량, 복구 요구 및 대기 지연을 확인한 뒤 결정하세요. 저장소 공개 여부와 서비스 공개 여부는 별개입니다.

## 로컬 검증

기본 `npm test`는 SQLite 경로를 검사하고 선택적인 Mongo 통합 테스트는 건너뜁니다. 폐기 가능한 로컬 MongoDB 8.0 서버를 띄운 뒤 다음을 실행하면 Mongo 경로를 검사합니다. 실제 Atlas 주소는 이 테스트에 넣지 마세요.

```sh
KBO_TEST_MONGODB_URI=mongodb://127.0.0.1:27017 node --test tests/mongo.test.cjs
```

Chrome 스모크 테스트에는 실제 OAuth 연결이 필요 없습니다.

```sh
smoke_deps=$(mktemp -d)
npm install --prefix "$smoke_deps" playwright-core
NODE_PATH="$smoke_deps/node_modules" CHROME_BIN=/path/to/chrome node scripts/community-smoke.cjs
```

스크린샷을 남기려면 `SMOKE_SCREENSHOTS`에 저장 경로를 지정하세요. SQLite용 Render 수동 설정을 보려면 `render.yaml`을 참고하세요. 이 파일은 자동 리소스를 만들지 않습니다.
