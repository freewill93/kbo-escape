/* KBO 방탈출 · 공식 콘텐츠 — 기존 두산 베어스 프로토타입과 v2 4단계 공식 샘플 방의 저작 명세. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KBOOfficial = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* 두산 베어스 기록실 · 4단계 공식 샘플
     소거 추리 → 순서 논리 → 재배열 규칙 → 연결 사슬 (기획서 2장의 첫 종이 방 후보 조합)
     사실은 저장소 README에 정리된 두산 기록에서 가져왔다. */
  var SAMPLE_SPEC = {
    schema: "kbo-escape.spec",
    v: 1,
    id: "official-doosan-last-envelope",
    title: "기록실의 마지막 봉투",
    subtitle: "두산 베어스 · 4단계 공식 샘플",
    team: "doosan",
    difficulty: "easy",
    author: "KBO 방탈출 공식",
    source: "official",
    seed: 19821122,
    intro: "두산 베어스 기록실에 갇혔다. 금고에서 시작해 마지막 봉투까지, 네 개의 자물쇠를 차례로 열어라.",
    stages: [
      {
        type: "elimination",
        title: "금고 안의 이름",
        input: {
          candidates: "김유동|1982 한국시리즈 MVP\n정수빈|2015 한국시리즈 MVP\n오재일|2019 한국시리즈 MVP\n박철순|1982 정규리그 MVP",
          attribute: "수상 경력"
        }
      },
      {
        type: "sequence",
        title: "우승 연도 카드",
        input: { order: "1982\n1995\n2001\n2015", ask: "3" }
      },
      {
        type: "rearrange",
        title: "봉투 속 네 숫자",
        input: { chars: "1982", ask: "2" }
      },
      {
        type: "chain",
        title: "마지막 봉투의 사슬",
        input: { start: "2019", link1: "한국시리즈 우승 상대|키움", link2: "한국시리즈 MVP|오재일" }
      }
    ]
  };

  /* 기존 3단계 프로토타입(doosan.html) — 게시판 카드로만 안내한다. */
  var CLASSIC = {
    kind: "classic",
    id: "doosan-archive",
    title: "두산 베어스 · 아카이브 룸",
    subtitle: "1982–2019 · 기존 3단계 프로토타입",
    team: "doosan",
    difficulty: "easy",
    stages: 3,
    source: "official",
    href: "doosan.html",
    note: "금고 → 서랍 → 출구 도어락, 손으로 고른 단서 3단계"
  };

  return { SAMPLE_SPEC: SAMPLE_SPEC, CLASSIC: CLASSIC };
});
