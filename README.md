# KBO 방탈출: 두산 베어스 아카이브 룸

야구 기록과 방 안의 단서를 읽고 자물쇠를 여는 비공식 팬 제작 게임입니다.

- **본편** (`/`): 두산 베어스 아카이브 룸. 시드 공유, 소품, 도구, 메모, 코드판, 4개 자물쇠.
- **제작** (`/builder.html`): 브라우저에서 초안을 편집하고 Google 로그인으로 미리보기 또는 공유 방을 만듭니다. [제작 가이드](docs/game-builder.md)
- **공유** (`/play.html?room=…`): 링크를 받은 플레이어는 로그인 없이 접속합니다. 서버가 정답, 잠금, 힌트, 보상과 제한시간을 처리합니다. 한번 연 단서는 다시 볼 수 있습니다.

Node 24 권장(최소 22.24). `npm ci`, `npm test`, `npm start` 후 `http://localhost:3000`을 여세요. Google 설정 없이 본편은 동작하며 제작 계정은 비활성화됩니다. 로컬에서는 SQLite를 기본으로 쓰고, 운영에서 `MONGODB_URI`를 설정하면 Atlas에 방과 게임 진행을 저장합니다. [Railway + Atlas 배포와 출시 전 확인](docs/deploy.md), [콘텐츠 권리 점검](docs/copyright-audit.md).
