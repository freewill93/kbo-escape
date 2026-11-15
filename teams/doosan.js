/* KBO 방탈출 · 두산 베어스 편 — 팀/회차 데이터. 엔진(js/engine.js)이 이 객체를 읽어 방을 구성한다.
   새 구단 편은 이 파일과 같은 형태의 데이터 + 이미지 자산으로 추가한다. */
window.KBO_TEAM = (function () {
  "use strict";

  var CODES = { safe: "054", drawer: "356", exit: "2122" };
  var LEN = { safe: 3, drawer: 3, exit: 4 };

  var TITLES = {
    jersey: "유니폼 액자", plaque: "영구결번 안내판", trophies: "트로피 선반",
    safe: "금속 금고", drawer: "책상 잠긴 서랍", radio: "빈티지 라디오",
    poster: "초성 헌정 포스터", news: "신문 스크랩", exit: "출구 도어락",
    book: "『1982–2019 베어스 아카이브』", tape: "응원 방송 카세트테이프",
    compare: "가사 대조", hints: "힌트"
  };
  var SUBS = {
    jersey: "벽에 걸린 액자 · 앞면과 안쪽 라벨",
    plaque: "액자 아래 황동 명판 · 영구결번",
    trophies: "선반 위 명판 여섯 개",
    safe: "책상 위 · 세 자리",
    drawer: "책상 아래 · 세 자리",
    radio: "책상 왼쪽 · 카세트 슬롯",
    poster: "게시판에 붙은 팬 제작 포스터",
    news: "게시판 · 오래된 신문 스크랩",
    exit: "방의 유일한 문 · 네 자리",
    book: "금고에서 꺼낸 책자 · 두 장",
    tape: "서랍에서 꺼낸 테이프",
    compare: "책자 2장과 라디오 방송을 소절별로",
    hints: "단계별 1 · 2 · 3"
  };


  var KS = [
    { year: 1982, opp: "삼성" },
    { year: 1995, opp: "롯데" },
    { year: 2001, opp: "삼성" },
    { year: 2015, opp: "삼성" },
    { year: 2016, opp: "NC" },
    { year: 2019, opp: "키움" }
  ];

  var PLAQUES = [
    { year: 1995, x: 8.3, y: 54.4, r: -2 },
    { year: 2019, x: 19.5, y: 54.0, r: 2 },
    { year: 2001, x: 29.1, y: 54.4, r: -1 },
    { year: 1982, x: 41.5, y: 53.6, r: 2 },
    { year: 2016, x: 54.9, y: 54.6, r: -3 },
    { year: 2015, x: 69.9, y: 55.0, r: -2 }
  ];

  var VERSES = [
    { n: 1, print: ["푸른 하늘 아래 모여", "목소리 높이 외치네"], air: ["푸른 하늘 아래 모여", "목소리 높이 외치네"] },
    { n: 2, print: ["넘어간 공은 별이 되고", "남은 땀방울 빛나네"], air: ["넘어간 공은 별이 되고", "그날의 함성 빛나네"] },
    { n: 3, print: ["이기는 날도 지는 날도", "우리는 함께 서 있네"], air: ["이기는 날도 지는 날도", "우리는 함께 서 있네"] },
    { n: 4, print: ["다시 봄이 오면", "같은 자리에서 외치리"], air: ["다시 봄이 오면", "같은 자리에서 외치리"] }
  ];

  var HINTS = {
    1: [
      "액자 속 유니폼에는 이름만 남아 있다. 액자를 뒤집어 안쪽을 볼 수 있지 않을까?",
      "안쪽 라벨의 태그 규칙은 ‘영구결번 번호를 세 자리로, 빈 앞자리는 0’. 영구결번 안내판에서 그 이름의 번호를 찾아라.",
      "안내판에서 Y.S.KIM = 54. 세 자리로 만들면 금고 번호는 054."
    ],
   2: [
      "금고에서 꺼낸 책자 1장의 메모를 다시 읽어라. ‘우승의 해만 골라, 몇 번째 우승인지 시간순으로’.",
      "티켓 네 장 중 우승은 세 장(2001·2016·2019). 트로피 선반의 명판 여섯 개를 연도순으로 세워 순번을 매겨라.",
      "1982·1995·2001·2015·2016·2019 순서이므로 2001은 3번째, 2016은 5번째, 2019는 6번째. 서랍 번호는 356."
    ],
    3: [
      "테이프를 라디오에 넣고, 책자 2장의 인쇄 가사와 방송 가사를 소절별로 맞춰 봐라.",
      "인쇄와 방송이 다른 소절은 2절. 초성 포스터에서 2절의 헌정자 ㅂㅊㅅ을 찾아라.",
      "ㅂㅊㅅ = 박철순, 등번호 21. 신문 스크랩의 22연승을 뒤에 붙이면 출구 번호는 2122."
    ]
  };



  var IMAGES = {
    room: "assets/rooms/room.jpg",
    door: "assets/rooms/door.jpg",
    jersey: "assets/rooms/jersey.jpg",
    safeCrop: "assets/rooms/safe-crop.jpg",
    safeOpen: "assets/rooms/safe-open.jpg",
    desk: "assets/rooms/desk.jpg",
    trophy: "assets/rooms/trophy.jpg",
    radio: "assets/rooms/radio.jpg",
    doorCrop: "assets/rooms/door-crop.jpg"
  };

  var META = {
    id: "doosan",
    docTitle: "두산 베어스 · 아카이브 룸 — KBO 방탈출 프로토타입",
    brandHtml: '두산 베어스<span class="sub-t"> · 아카이브 룸</span>',
    subLine: "KBO 방탈출 프로토타입 · 1982–2019",
    stages: ["금고", "서랍", "출구"],
    sceneAria: "따뜻한 스탠드 조명이 켜진 야구 팬의 방. 벽에 유니폼 액자와 트로피 선반, 게시판, 책상 위 금속 금고와 라디오, 오른쪽에 출구 문이 보인다."
  };

  var HOTSPOTS = [
    { obj: "trophies", x: 4, y: 3, w: 32, h: 17, chip: "🏆 트로피 선반", aria: "트로피 선반 살펴보기" },
    { obj: "jersey", x: 36, y: 6, w: 23, h: 39, chip: "🧥 유니폼 액자", aria: "유니폼 액자 살펴보기" },
    { obj: "plaque", x: 37, y: 39.5, w: 11, h: 6.5, chip: "🏅 영구결번 안내판", aria: "영구결번 안내판 살펴보기" },
    { obj: "poster", x: 60.5, y: 14, w: 8, h: 20, chip: "📌 초성 포스터", aria: "초성 포스터 살펴보기" },
    { obj: "news", x: 69, y: 14, w: 14, h: 20, chip: "📰 신문 스크랩", aria: "신문 스크랩 살펴보기" },
    { obj: "safe", x: 35.5, y: 46, w: 19, h: 28, chip: "🔐 금속 금고", aria: "금고 살펴보기" },
    { obj: "radio", x: 0.5, y: 29, w: 12, h: 20, chip: "📻 라디오", aria: "라디오 살펴보기" },
    { obj: "drawer", x: 11, y: 57, w: 14, h: 10, chip: "🗄️ 잠긴 서랍", aria: "잠긴 서랍 살펴보기" },
    { obj: "exit", x: 87, y: 36, w: 9, h: 12, chip: "🚪 출구 도어락", aria: "출구 도어락 살펴보기" }
  ];

  var GRID = [
    { obj: "jersey", icon: "🧥", label: "유니폼 액자" },
    { obj: "plaque", icon: "🏅", label: "영구결번 안내판" },
    { obj: "trophies", icon: "🏆", label: "트로피 선반" },
    { obj: "safe", icon: "🔐", label: "금속 금고" },
    { obj: "drawer", icon: "🗄️", label: "잠긴 서랍" },
    { obj: "radio", icon: "📻", label: "라디오" },
    { obj: "poster", icon: "📌", label: "초성 포스터" },
    { obj: "news", icon: "📰", label: "신문 스크랩" },
    { obj: "exit", icon: "🚪", label: "출구 도어락" }
  ];

  var STAGE_TEXT = {
    "1": { t: "금고를 열어라", d: "방 안의 단서를 조합해 3자리 번호를 찾아라." },
    "2": { t: "잠긴 서랍을 열어라", d: "책자의 기록과 트로피 선반을 견줘 3자리를 만들어라." },
    "3": { t: "출구 도어락을 열어라", d: "테이프와 포스터, 신문 스크랩을 겹쳐 4자리를 만들어라." },
    done: { t: "탈출했다", d: "언제든 방으로 돌아가 기록을 다시 볼 수 있다.", badge: "완료" }
  };

  var REWARDS = {
    safe: "금고가 열렸다 · 『1982–2019 베어스 아카이브』 획득",
    drawer: "서랍이 열렸다 · 응원 방송 카세트테이프 획득"
  };

  var INVENTORY = {
    book: { icon: "📕", label: "1982–2019<br>아카이브 책자" },
    tape: { icon: "📼", label: "응원 방송<br>카세트테이프" }
  };

  var INTRO_HTML = `
    <div class="kicker">KBO 방탈출 · 두산 베어스 편</div>
    <h1>아카이브 룸<br><em>1982–2019</em></h1>
    <p class="lead">문이 잠긴 야구 팬의 방에서 눈을 떴다. 출구 도어락은 네 자리. 금고에서 시작해 서랍, 그리고 문까지 — 방 안의 기록을 겹쳐야 빠져나갈 수 있다. 퀴즈가 아니라 방탈출이다. 단서를 찾고, 조합하라.</p>
    <div class="chips">
      <span>3단계 · 금고 → 서랍 → 출구</span>
      <span>10–20분</span>
      <span>정답은 방 안의 기록에만 있다</span>
    </div>
    <div class="facts">
      <div class="fh">이 방에 붙은 실제 기록</div>
      <ul>
        <li>영구결번 <b>21 박철순</b> · <b>54 김영신(Y.S.KIM)</b> — KBO 최초 영구결번, 1986 추모</li>
        <li>한국시리즈 우승 <b>6회</b> — 1982(삼성) 1995(롯데) 2001(삼성) 2015(삼성) 2016(NC) 2019(키움), 2020은 NC에 준우승</li>
        <li>1982년 박철순 <b>24승 4패 · 22연승 · 정규리그 MVP</b></li>
        <li>한국시리즈 MVP — 김유동(1982) · 정수빈(2015) · 오재일(2019)</li>
      </ul>
      <div class="fn">게임 속 숫자는 모두 이 기록에서만 나옵니다. 이미지는 AI 생성 일러스트, 글자 단서는 HTML로 그렸습니다.</div>
    </div>
    <div class="foot">
      <button class="btn primary" data-act="start" style="font-size:16px;padding:12px 24px">방에 들어가기 →</button>
      <span class="dim">소리가 켜져 있습니다.</span>
    </div>`;

  var WIN = {
    lead: "문이 열리고 복도의 빛이 쏟아진다. 1982년부터 2019년까지, 여섯 개의 별이 길을 열었다.",
    chain: [
      { cn: "1 · 금고", cv: "054", cd: "Y.S.KIM = 54 → 세 자리" },
      { cn: "2 · 서랍", cv: "356", cd: "2001=3 · 2016=5 · 2019=6" },
      { cn: "3 · 출구", cv: "2122", cd: "박철순 21 + 22연승" }
    ]
  };


  var PANELS = {

    jersey: function (S, IMG, A) {
      var back = S.jerseyBack;
      return '' +
        '<div class="flipwrap"><div class="flip' + (back ? " back" : "") + '">' +
          '<div class="face frontf">' +
            '<img src="' + IMG.jersey + '" alt="액자에 걸린 크림색 유니폼. 가슴에 Y.S.KIM 명찰이 있고 등번호 자리는 비어 있다.">' +
            '<div class="plate">Y.S.KIM</div>' +
            '<div class="numghost"><span>뜯겨 나간 자리</span></div>' +
          '</div>' +
          '<div class="face backf">' +
            '<div class="lining">' +
              '<div class="leather"><span>안쪽 라벨</span><b>1986 추모 · KBO 최초 영구결번</b></div>' +
              '<div class="tagbox"><div class="tag-h">태그 규칙</div>' +
                '<p>영구결번 번호를 <b>세 자리</b>로 적는다.</p>' +
                '<p>빈 앞자리는 <b>0</b>으로 채운다.</p>' +
                '<p class="tiny" style="color:#8a6a37;margin-top:4px">예 · 7 → 007</p>' +
              '</div>' +
              '<div class="stitch">두산 베어스 팬 기증 · 액자 뒷면</div>' +
            '</div>' +
          '</div>' +
        '</div></div>' +
        '<button class="btn primary wide" data-act="flip" style="margin-top:14px">' + (back ? "앞면으로 되돌리기" : "유니폼 뒤집기") + '</button>' +
        '<p class="note">' + (back
          ? '안쪽 라벨은 이름이 아니라 <b>1986 추모 · KBO 최초 영구결번</b>. 옆에 달린 태그가 번호를 세 자리로 적으라고 말한다. 이제 이 이름이 누구인지 찾으면 된다.'
          : '가슴에는 <b>Y.S.KIM</b>만 남아 있고, 등번호가 있던 자리는 오려져 있다. 액자를 열어 안쪽을 볼 수 있을 것 같다.') + '</p>';
    },

    plaque: function (S, IMG, A) {
      return '' +
        '<div class="brass">' +
          '<div class="brass-head">영구결번 · RETIRED NUMBERS</div>' +
          '<div class="brass-row"><span class="bnum">21</span><span class="bname">박철순</span></div>' +
          '<div class="brass-row"><span class="bnum">54</span><span class="bname">김영신<span class="beng">Y.S.KIM</span></span></div>' +
          '<div class="brass-foot">KBO 최초 영구결번 · 1986 추모</div>' +
        '</div>' +
        '<p class="note">액자 아래에 붙은 황동 명판. 구단이 영구결번으로 남긴 두 사람의 등번호가 적혀 있다. 세 자리 규칙이 붙은 건 금고뿐인데, 이 방의 번호는 대개 이 명판에서 시작한다.</p>';
    },

    trophies: function (S, IMG, A) {
      var list = PLAQUES.map(function (p) {
        return '<button class="tpl" data-act="plaque" data-year="' + p.year + '" style="left:' + p.x + '%;top:' + p.y + '%;--r:' + p.r + 'deg">' + p.year + '</button>';
      }).join("");
      return '' +
        '<div class="trophy-wrap"><img src="' + IMG.trophy + '" alt="벽 선반 위에 놓인 여섯 개의 황동 명판과 트로피">' + list + '</div>' +
        '<p class="note">선반에는 기념품이 뒤섞여 있다. 그중 <b>우승 명판은 여섯 개</b>이고, <b>기증받은 순서</b>대로 걸려 있어 연도가 뒤죽박죽이다. 숫자를 누르면 상대 팀이 보인다.</p>' +
        '<div class="plaque-info" id="plaqueInfo">명판을 눌러 확인해 보세요.</div>';
    },

    safe: function (S, IMG, A) {
      if (S.safe) {
        return '' +
          '<div class="shot wide"><img src="' + IMG.safeOpen + '" alt="열린 금고 안의 가죽 책자와 낡은 티켓 뭉치"></div>' +
          '<div class="reward"><div class="rw-ico">📕</div><div><b>『1982–2019 베어스 아카이브』</b><div class="dim">책자 1권 · 인벤토리에 보관됨</div></div></div>' +
          '<button class="btn primary wide" data-act="book" style="margin-top:12px">책자 펼치기</button>' +
          '<p class="note">금고 안에는 가죽 책자와 낡은 티켓 뭉치가 들어 있었다. 책자에는 두 장의 기록이 붙어 있다.</p>';
      }
      return '' +
        '<div class="shot compact"><img src="' + IMG.safeCrop + '" alt="책상 위 오래된 금속 금고"></div>' +
        '<p class="note">다이얼은 없다. 대신 작은 숫자 키패드가 붙어 있고, <b>세 자리</b>를 받는다.</p>' +
        A.keypad("safe", "금고 키패드");
    },

    drawer: function (S, IMG, A) {
      if (S.drawer) {
        return '' +
          '<div class="shot wide"><img src="' + IMG.desk + '" alt="열린 서랍 옆 책상 위의 스코어북과 신문 스크랩, 카세트테이프"></div>' +
          '<div class="reward"><div class="rw-ico">📼</div><div><b>응원 방송 카세트테이프</b><div class="dim">라디오에 넣어 재생할 수 있다 · 인벤토리에 보관됨</div></div></div>' +
          '<button class="btn primary wide" data-act="tape" style="margin-top:12px">테이프 살펴보기</button>' +
          '<p class="note">서랍을 열자 테이프 한 개와, 책상 위 기록들이 한눈에 들어왔다. 라디오에 넣어야 할 것 같다.</p>';
      }
      return '' +
        '<div class="shot wide compact"><img src="' + IMG.desk + '" alt="책상 아래 잠긴 서랍과 손잡이 옆 키패드"></div>' +
        '<p class="note">책상 아래 서랍. 손잡이 옆에 <b>세 자리</b> 키패드가 붙어 있다.</p>' +
        A.keypad("drawer", "서랍 키패드");
    },

    radio: function (S, IMG, A) {
      var head = '<div class="shot wide"><img src="' + IMG.radio + '" alt="책상 위 빈티지 라디오. 아래쪽에 카세트 슬롯이 있다."></div>';
      if (!S.drawer) {
        return head + '<p class="note">카세트 슬롯이 비어 있다. 라디오는 켜지지만 <b>테이프가 없으면</b> 아무것도 나오지 않는다.</p>';
      }
      var controls;
      if (!S.tapeInserted) {
        controls = '<div class="slotline"><span class="dim">슬롯이 비어 있다. 테이프를 넣어라.</span>' +
          '<button class="btn primary sm" data-act="insert">테이프 넣기</button></div>';
      } else {
        controls = '<div class="slotline"><span class="tapechip"><span class="tc">📼</span>응원 방송 테이프 · 삽입됨</span>' +
          '<span style="display:flex;gap:6px"><button class="btn primary sm" id="playBtn" data-act="play">▶ 재생</button>' +
          '<button class="btn sm" data-act="compare">가사 대조</button></span></div>';
      }
      var subs = '<div class="subs" id="subs">' + (S.playing ? '<p class="sub-empty">…테이프가 돌아간다</p>' : (S.tapePlayed ? A.allAir() : '<p class="sub-empty">재생을 누르면 방송 가사가 자막으로 나온다</p>')) + '</div>' +
        '<div class="nowplay"><span class="eq"><i></i><i></i><i></i><i></i></span><span id="nowv">' + (S.playing ? "재생 중" : (S.tapePlayed ? "재생 완료" : "대기")) + '</span></div>';
      return head + '<div class="radio-ui">' + controls + subs + '</div>' +
        '<p class="note">테이프에는 응원가 네 소절이 담겨 있다. <b>책자 2장의 인쇄 가사</b>와 소절별로 맞춰 보라.</p>';
    },

    tape: function (S, IMG, A) {
      return '' +
        '<div class="shot wide"><img src="' + IMG.desk + '" alt="책상 위 카세트테이프"></div>' +
        '<div class="reward"><div class="rw-ico">📼</div><div><b>응원 방송 카세트테이프</b><div class="dim">A면 · 응원가 4소절 방송 녹음</div></div></div>' +
        '<p class="note">손글씨 라벨이 붙어 있다. <b>“응원 방송 A면 — 네 소절.”</b> 라디오에 넣어야 들을 수 있다.</p>' +
        '<button class="btn primary wide" data-act="goRadio" style="margin-top:12px">라디오로 가기</button>';
    },

    poster: function (S, IMG, A) {
      return '' +
        '<div class="poster">' +
          '<div class="ph">팬 제작 · 헌정 포스터</div>' +
          '<h3>네 소절, 네 사람</h3>' +
          '<div class="pv"><span class="pn">1절</span><span class="pc">ㄱㅇㄷ</span></div>' +
          '<div class="pv"><span class="pn">2절</span><span class="pc">ㅂㅊㅅ</span></div>' +
          '<div class="pv"><span class="pn">3절</span><span class="pc">ㅈㅅㅂ</span></div>' +
          '<div class="pv"><span class="pn">4절</span><span class="pc">ㅇㅈㅇ</span></div>' +
          '<div class="pf">초성은 그 소절을 이어 부른 사람의 이름 첫소리.<br>세 사람은 한국시리즈 MVP, 한 사람은 영구결번.</div>' +
        '</div>' +
        '<p class="note">응원가 네 소절에는 각각 헌정자가 붙어 있다. 이름은 초성으로만 적혀 있다. 단서를 붙여 하나씩 풀어 보라.</p>';
    },

    news: function (S, IMG, A) {
      return '' +
        '<div class="news">' +
          '<div class="nh"><span>스포츠 스크랩</span><span>1982 시즌 기록</span></div>' +
          '<h3>22연승, 그해의 에이스</h3>' +
          '<div class="sub">1982 한국시리즈 우승 · 정규리그 MVP</div>' +
          '<p>박철순은 1982년 <span class="num">24승 4패</span>를 기록하며 <span class="num">22연승</span>이라는 기록을 세웠고, 정규리그 MVP에 올랐다. 그해 베어스가 첫 번째 별을 달았다.</p>' +
          '<div class="nc">오려 붙인 신문 · 게시판</div>' +
        '</div>' +
        '<p class="note">연도와 숫자가 또렷하다. 이 스크랩은 <b>누군가의 등번호 뒤에 붙일 숫자</b>를 알려 주는 것 같다.</p>';
    },

    exit: function (S, IMG, A) {
      var head = '<div class="shot compact"><img src="' + IMG.doorCrop + '" alt="복도로 이어지는 오래된 나무 문과 도어락"></div>';
      if (S.exit) {
        return head + '<div class="reward"><div class="rw-ico">🚪</div><div><b>문이 열려 있다</b><div class="dim">탈출 완료 · 2122</div></div></div>';
      }
      return head + '<p class="note">방의 유일한 문. 도어락은 <b>네 자리</b>다. 마지막 열쇠는 방 안의 기록 두 개를 이어 붙이는 것.</p>' + A.keypad("exit", "출구 도어락");
    },

    book: function (S, IMG, A) {
      var p1 = '' +
        '<div class="page">' +
          '<div class="bt">BEARS ARCHIVE · PAGE 1</div>' +
          '<h3>1982–2019 베어스 아카이브</h3>' +
          '<div class="memo">“<span class="hl">우승의 해만</span> 골라, 우리 팀 <span class="hl">몇 번째 우승</span>인지 <span class="hl">시간순</span>으로 적어라. — 서랍 번호는 세 자리.”</div>' +
          '<div class="tickets">' +
            '<div class="ticket tw"><span class="ty">2001</span><span class="tt"><b>한국시리즈 우승</b> · vs 삼성</span><span class="stamp">우승</span></div>' +
            '<div class="ticket tw"><span class="ty">2016</span><span class="tt"><b>한국시리즈 우승</b> · vs NC</span><span class="stamp">우승</span></div>' +
            '<div class="ticket tw"><span class="ty">2019</span><span class="tt"><b>한국시리즈 우승</b> · vs 키움<span class="pencil">키움에 4-0, 여섯 번째 별</span></span><span class="stamp">우승</span><div class="coffee"></div></div>' +
            '<div class="ticket lose"><span class="ty">2020</span><span class="tt"><b>한국시리즈 준우승</b> · vs NC</span></div>' +
          '</div>' +
          '<div class="mvps"><span class="st">한국시리즈 MVP 스탬프</span>' +
            '<span class="chip2">1982 김유동</span><span class="chip2">2015 정수빈</span><span class="chip2">2019 오재일</span>' +
          '</div>' +
        '</div>' +
        '<p class="note">티켓은 네 장이지만 <b>우승은 세 장</b>. 몇 번째 우승인지는 방 안의 명판 여섯 개를 시간순으로 세워야 알 수 있다.</p>';
      var p2 = '' +
        '<div class="page">' +
          '<div class="bt">BEARS ARCHIVE · PAGE 2</div>' +
          '<h3>응원가 — 인쇄 가사</h3>' +
          '<div class="lyrics">' +
            VERSES.map(function (v) {
              return '<div class="lyric-v"><span class="lv-n">' + v.n + '절</span><span class="lv-t">' + v.print[0] + '<br>' + v.print[1] + '</span></div>';
            }).join("") +
          '</div>' +
          '<div class="rule"><b>규칙</b> — 방송과 인쇄가 <b>다른 소절</b>의 헌정자를 찾아, 등번호 뒤에 그가 이어간 연승을 적어라. 출구 번호는 네 자리.</div>' +
        '</div>' +
        '<p class="note">방송은 카세트에, 인쇄는 이 책자에. 소절별로 맞춰 보면 <b>한 소절만</b> 다르다.</p>';
      var on1 = S.bookPage === 1;
      return '' +
        '<div class="tabs">' +
          '<button data-act="bookTab" data-page="1" class="' + (on1 ? "on" : "") + '">1장 · 우승의 해</button>' +
          '<button data-act="bookTab" data-page="2" class="' + (on1 ? "" : "on") + '">2장 · 응원가</button>' +
        '</div>' + (on1 ? p1 : p2);
    },

    compare: function (S, IMG, A) {
      var rows = VERSES.map(function (v) {
        return '<div class="cmp"><div class="cmp-h">' + v.n + '절</div>' +
          '<div class="cmp-r"><span class="tagp">인쇄</span><span>' + v.print[0] + ' / ' + v.print[1] + '</span></div>' +
          '<div class="cmp-r"><span class="taga">방송</span><span>' + v.air[0] + ' / ' + v.air[1] + '</span></div></div>';
      }).join("");
      return '<p class="note" style="margin-top:0">책자 2장의 인쇄 가사와, 라디오에서 들린 방송 가사를 소절별로 맞춰 보았다.</p>' +
        rows +
        '<p class="note">다른 소절은 어디인가? 그 소절의 헌정자를 포스터에서 찾아라.</p>';
    },

    hints: function (S, IMG, A) {
      var st = A.stage();
      var html = "";
      [1, 2, 3].forEach(function (i) {
        var isNow = (i === st);
        var isPast = (i < st);
        var used = S.hints[i];
        var body = "";
        if (isNow) {
          var lines = HINTS[i].slice(0, used).map(function (t, k) {
            return '<p class="hint-line"><b>힌트 ' + (k + 1) + '</b> ' + t + '</p>';
          }).join("");
          var more = used < 3
            ? '<button class="btn sm" data-act="hint" data-i="' + i + '">힌트 ' + (used + 1) + ' 보기</button>'
            : '<p class="dim tiny">이 단계의 힌트를 모두 열었다.</p>';
          body = lines + more;
        } else if (isPast) {
          body = HINTS[i].map(function (t, k) {
            return '<p class="hint-line"><b>힌트 ' + (k + 1) + '</b> ' + t + '</p>';
          }).join("");
        } else {
          body = '<p class="dim tiny">아직 이 단계가 아니다.</p>';
        }
        html += '<div class="hint-stage' + (isNow ? " now" : "") + '">' +
          '<div class="hs-h"><span>' + i + '단계 · ' + (i === 1 ? "금고" : i === 2 ? "서랍" : "출구") + '</span>' +
          (isPast ? '<span class="dim tiny">완료</span>' : (isNow ? '<span class="badge" style="font-size:10.5px">지금</span>' : '<span class="dim tiny">잠김</span>')) +
          '</div>' + body + '</div>';
      });
      return html + '<p class="dim tiny">힌트는 정답을 말해 주지만, 먼저 방 안의 단서를 직접 맞춰 보길 권한다.</p>';
    }
  };


  return {
    meta: META,
    images: IMAGES,
    codes: CODES,
    lens: LEN,
    titles: TITLES,
    subs: SUBS,
    ks: KS,
    plaques: PLAQUES,
    verses: VERSES,
    hints: HINTS,
    hotspots: HOTSPOTS,
    grid: GRID,
    stageText: STAGE_TEXT,
    rewards: REWARDS,
    inventory: INVENTORY,
    introHtml: INTRO_HTML,
    win: WIN,
    panels: PANELS
  };
})();
