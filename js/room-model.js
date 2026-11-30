/* KBO 방탈출 · 스테이지 방 모델 — 방·저작 명세의 공통 상수와 검사.
   브라우저(window.KBOModel)와 Node(require) 양쪽에서 쓴다. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KBOModel = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var SCHEMA = "kbo-escape.room";
  var SPEC_SCHEMA = "kbo-escape.spec";
  var VERSION = 1;

  var DIFFICULTIES = [
    { id: "easy", name: "하", attempts: 5, time: "10~20분", note: "단서를 천천히 겹쳐 보기" },
    { id: "normal", name: "중", attempts: 3, time: "15~25분", note: "한 번 더 생각하고 입력" },
    { id: "hard", name: "상", attempts: 2, time: "20~30분", note: "힌트 없이 도전" }
  ];

  var TEAMS = [
    { id: "doosan", name: "두산 베어스", short: "두산", mark: "🐻", color: "#3d4f9f" },
    { id: "lg", name: "LG 트윈스", short: "LG", mark: "⚾", color: "#c30452" },
    { id: "kiwoom", name: "키움 히어로즈", short: "키움", mark: "🦸", color: "#820024" },
    { id: "ssg", name: "SSG 랜더스", short: "SSG", mark: "🚀", color: "#ce0e2d" },
    { id: "kia", name: "KIA 타이거즈", short: "KIA", mark: "🐯", color: "#ea0029" },
    { id: "samsung", name: "삼성 라이온즈", short: "삼성", mark: "🦁", color: "#074ca1" },
    { id: "lotte", name: "롯데 자이언츠", short: "롯데", mark: "⚓", color: "#041e42" },
    { id: "hanwha", name: "한화 이글스", short: "한화", mark: "🦅", color: "#ff6600" },
    { id: "nc", name: "NC 다이노스", short: "NC", mark: "🦖", color: "#315288" },
    { id: "kt", name: "KT 위즈", short: "KT", mark: "🧙", color: "#111418" }
  ];

  var SOURCES = {
    official: { id: "official", label: "공식 검증", note: "공식 기록에서 만든 방" },
    author: { id: "author", label: "저작자 입력", note: "저작자가 입력한 사실과 답" }
  };

  function team(id) {
    for (var i = 0; i < TEAMS.length; i++) if (TEAMS[i].id === id) return TEAMS[i];
    return TEAMS[0];
  }
  function difficulty(id) {
    for (var i = 0; i < DIFFICULTIES.length; i++) if (DIFFICULTIES[i].id === id) return DIFFICULTIES[i];
    return DIFFICULTIES[0];
  }

  function isText(v, min, max) {
    return typeof v === "string" && v.trim().length >= min && v.trim().length <= max;
  }

  /* 저작 명세(spec) 검사 — 마법사 입력을 생성기에 넘기기 전에 본다. */
  function validateSpec(spec, typeIds) {
    var errors = [];
    if (!spec || typeof spec !== "object") return ["저작 명세가 없습니다."];
    if (!isText(spec.title, 2, 40)) errors.push("방 제목은 2~40자로 적어 주세요.");
    if (!team(spec.team) || team(spec.team).id !== spec.team) errors.push("KBO 구단을 골라 주세요.");
    if (!difficulty(spec.difficulty) || difficulty(spec.difficulty).id !== spec.difficulty) errors.push("난이도를 골라 주세요.");
    if (!isText(spec.author, 1, 20)) errors.push("제작자 이름을 1~20자로 적어 주세요.");
    if (!Array.isArray(spec.stages) || spec.stages.length !== 4) {
      errors.push("단계는 4개여야 합니다.");
      return errors;
    }
    var seenTypes = {};
    spec.stages.forEach(function (st, i) {
      if (!st || typeof st !== "object") { errors.push((i + 1) + "단계 설정이 비어 있습니다."); return; }
      if (typeIds && typeIds.indexOf(st.type) < 0) errors.push((i + 1) + "단계 유형을 골라 주세요.");
      if (st.type && seenTypes[st.type]) errors.push("같은 유형을 두 번 쓸 수 없습니다: " + (i + 1) + "단계");
      seenTypes[st.type] = true;
      if (!st.input || typeof st.input !== "object") errors.push((i + 1) + "단계 KBO 정보가 비어 있습니다.");
    });
    return errors;
  }

  /* 완성된 방(room) 검사 — 플레이·공유 전에 본다. */
  function validateRoom(room) {
    var errors = [];
    if (!room || typeof room !== "object") return ["방 데이터가 없습니다."];
    if (room.schema !== SCHEMA) errors.push("방 형식이 맞지 않습니다.");
    if (!isText(room.title, 2, 40)) errors.push("방 제목이 없습니다.");
    var d = difficulty(room.difficulty);
    if (d.id !== room.difficulty) errors.push("난이도 값이 잘못되었습니다.");
    if (room.attempts !== d.attempts) errors.push("난이도별 시도 횟수가 맞지 않습니다.");
    if (!Array.isArray(room.codebook) || !room.codebook.length) errors.push("방 전용 코드표가 없습니다.");
    if (!Array.isArray(room.stages) || room.stages.length !== 4) { errors.push("단계가 4개가 아닙니다."); return errors; }
    var codes = {}, keys = {};
    (room.codebook || []).forEach(function (row) {
      if (!row || typeof row.key !== "string" || !/^\d{2}$/.test(row.code)) { errors.push("코드표 줄이 잘못되었습니다."); return; }
      if (codes[row.code]) errors.push("코드가 겹칩니다: " + row.code);
      if (keys[row.key]) errors.push("코드표 단어가 겹칩니다: " + row.key);
      codes[row.code] = 1; keys[row.key] = 1;
    });
    room.stages.forEach(function (st, i) {
      var n = i + 1;
      if (st.n !== n) errors.push(n + "단계 번호가 맞지 않습니다.");
      if (!isText(st.title, 1, 40)) errors.push(n + "단계 제목이 없습니다.");
      if (!Array.isArray(st.clues) || !st.clues.length) errors.push(n + "단계 단서가 없습니다.");
      if (!Array.isArray(st.hints) || st.hints.length !== 3 || st.hints.some(function (h) { return !isText(h, 2, 200); })) errors.push(n + "단계 힌트 3단이 없습니다.");
      if (!st.lock || !/^\d{2,4}$/.test(String(st.lock.code)) || st.lock.digits !== String(st.lock.code).length) errors.push(n + "단계 자물쇠 코드가 잘못되었습니다.");
      if (!keys[st.lock.code]) { /* 코드가 코드표 값과 연결되는지는 생성기가 검사한다 */ }
      if (n > 1 && !(st.hidden && st.hidden.lines && st.hidden.lines.length)) errors.push(n + "단계가 앞 자물쇠에서 열리는 쪽지를 쓰지 않습니다.");
    });
    return errors;
  }

  return {
    SCHEMA: SCHEMA, SPEC_SCHEMA: SPEC_SCHEMA, VERSION: VERSION,
    DIFFICULTIES: DIFFICULTIES, TEAMS: TEAMS, SOURCES: SOURCES,
    team: team, difficulty: difficulty,
    validateSpec: validateSpec, validateRoom: validateRoom,
    isText: isText
  };
});
