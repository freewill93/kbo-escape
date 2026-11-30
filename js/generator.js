/* KBO 방탈출 · 생성기 — 저작 명세(spec)에서 4단계 순차 개방 방(room)을 만든다.
   같은 spec과 seed면 언제나 같은 방이 나온다(공유 링크가 방 전체를 담지 않아도 되는 이유). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./room-model.js"), require("./puzzle-types.js"));
  } else {
    root.KBOGenerator = factory(root.KBOModel, root.KBOTypes);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Model, Types) {
  "use strict";

  var UNLOCKS = ["금속 금고", "잠긴 서랍", "잠긴 캐비닛", "출구 도어락"];
  var SCENES = [
    "구역 1 · 기록실 입구. 벽면 게시판 앞이다.",
    "구역 2 · 낮은 책상. 서랍 하나가 잠겨 있다.",
    "구역 3 · 캐비닛 벽. 천으로 덮인 상자가 놓여 있다.",
    "구역 4 · 출구 문. 마지막 봉투가 문 옆에 있다."
  ];

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0);
  }

  function seedOf(spec) {
    if (Number.isInteger(spec.seed) && spec.seed > 0) return spec.seed >>> 0;
    return hashString([spec.title, spec.author, spec.team, spec.difficulty, JSON.stringify(spec.stages)].join("|")) || 1;
  }

  var DECOYS = [
    "박철순", "김영신", "정수빈", "오재일", "김유동", "두산", "삼성", "롯데", "키움", "NC", "한화", "KIA",
    "1982", "1995", "2001", "2015", "2016", "2019", "홈런", "도루", "삼진", "승리", "연승", "영구결번",
    "한국시리즈", "정규리그", "MVP", "포수", "외야수", "감독"
  ];

  function fill(text, vars) {
    return String(text).replace(/\{\{([A-Z0-9]+)\}\}/g, function (m, key) {
      return vars[key] !== undefined ? vars[key] : m;
    });
  }

  /* 코드표: 단계별 정답 줄 + 방을 채우는 잡음 줄, 모두 두 자리 코드 */
  function buildCodebook(stageData, seed) {
    var rng = mulberry32(seed ^ 0x9e3779b9);
    var rows = [];
    var taken = {};
    function add(key, stage) {
      if (!key || taken[key]) return;
      taken[key] = 1;
      rows.push({ key: key, stage: stage, code: "" });
    }
    stageData.forEach(function (st) {
      st.answerTerms.forEach(function (t) { add(String(t), st.n); });
      if (st.puzzle && st.puzzle.pendingKeys) {
        st.puzzle.pendingKeys.forEach(function (k) { add(k, st.n); });
      }
    });
    stageData.forEach(function (st) {
      var pool = Types.helpers.shuffle(rng, DECOYS.filter(function (d) { return !taken[d]; }));
      var need = 2;
      for (var i = 0; i < pool.length && need > 0; i++) {
        add(pool[i], st.n);
        need--;
      }
    });
    var codes = [];
    for (var c = 10; c <= 98; c++) codes.push(String(c));
    codes = Types.helpers.shuffle(rng, codes);
    rows.forEach(function (row, i) { row.code = codes[i % codes.length]; });
    rows.sort(function (a, b) { return a.stage - b.stage; });
    return rows;
  }

  function buildRoom(spec, opts) {
    opts = opts || {};
    var errors = [];
    var warnings = [];
    var typeIds = Types.TYPES.map(function (t) { return t.id; });
    Model.validateSpec(spec, typeIds).forEach(function (e) { errors.push(e); });
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, room: null };

    var seed = seedOf(spec);
    var rng = mulberry32(seed);
    var team = Model.team(spec.team);
    var diff = Model.difficulty(spec.difficulty);

    var stageData = [];
    for (var n = 1; n <= 4; n++) {
      var st = spec.stages[n - 1];
      var type = Types.get(st.type);
      if (!type) { errors.push(n + "단계 유형을 알 수 없습니다."); continue; }
      var normalized = type.normalize(st.input || {});
      if (!normalized.ok) {
        normalized.errors.forEach(function (e) { errors.push(n + "단계 · " + type.name + ": " + e); });
        continue;
      }
      var ctx = {
        rng: rng, stageNo: n, hiddenNeeded: n > 1,
        team: team, title: st.title || null, unlock: UNLOCKS[n - 1]
      };
      var data = type.generate(normalized.input, ctx);
      data.n = n;
      data.type = type.id;
      data.typeName = type.name;
      data.group = type.group;
      data.unlock = data.unlock || UNLOCKS[n - 1];
      data.scene = data.scene || SCENES[n - 1];
      data.source = st.source || (spec.source === "official" ? "official" : "author");
      data.input = normalized.input;
      stageData.push(data);
    }
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, room: null };

    /* 같은 정답 단어가 두 단계에 쓰이면 코드도 같아져 뒷 단계가 앞 구역 코드표로 풀린다. */
    var termStage = {};
    stageData.forEach(function (st) {
      st.answerTerms.forEach(function (t) {
        var k = String(t);
        if (termStage[k] !== undefined && termStage[k] !== st.n) {
          errors.push("「" + k + "」 — " + termStage[k] + "단계와 " + st.n + "단계 정답이 겹칩니다. 한쪽 단어를 바꿔 주세요.");
        }
        termStage[k] = st.n;
      });
    });
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, room: null };

    var codebook = buildCodebook(stageData, seed);
    var codeOf = {};
    codebook.forEach(function (r) { codeOf[r.key] = r.code; });

    stageData.forEach(function (st) {
      var type = Types.get(st.type);
      if (type.finalize) {
        st = type.finalize(st, {
          rng: rng, hiddenNeeded: st.n > 1,
          codebookRows: function (maxStage) {
            return codebook.filter(function (r) { return r.stage <= maxStage; }).map(function (r) { return { key: r.key, code: r.code, stage: r.stage }; });
          }
        });
      }
      var parts = st.answerTerms.map(function (t) {
        if (!codeOf[String(t)]) {
          errors.push(st.n + "단계 정답 '" + t + "'이 코드표에 없습니다.");
          return "00";
        }
        return codeOf[String(t)];
      });
      st.lock = { code: parts.join(""), digits: parts.join("").length, label: st.unlock };
      var vars = {
        ANSWER: st.answerTerms[0], ANSWER1: st.answerTerms[0], ANSWER2: st.answerTerms[1], CODE: st.lock.code
      };
      st.hints = st.hints.map(function (h) { return fill(h, vars); });
      st.rule = fill(st.rule, vars);
      st.question = fill(st.question, vars);
      st.answer = { terms: st.answerTerms.slice(), code: st.lock.code };
      delete st.answerTerms;
      if (st.puzzle && st.puzzle.pendingKeys) delete st.puzzle.pendingKeys;
      st.clues = (st.clues || []).map(function (c) {
        return { label: c.label, lines: c.lines.map(function (l) { return fill(l, vars); }) };
      });
      if (st.hidden) st.hidden = { label: st.hidden.label, lines: st.hidden.lines.map(function (l) { return fill(l, vars); }) };
    });

    if (errors.length) return { ok: false, errors: errors, warnings: warnings, room: null };

    var hasAuthor = stageData.some(function (s) { return s.source === "author"; });
    var room = {
      schema: Model.SCHEMA,
      version: Model.VERSION,
      id: (spec.id || ("u-" + hashString(JSON.stringify(spec)).toString(36))),
      title: spec.title.trim(),
      subtitle: spec.subtitle || (team.name + " · " + diff.name + " 난이도"),
      team: { id: team.id, name: team.name, short: team.short, mark: team.mark, color: team.color },
      author: { name: spec.author.trim(), kind: spec.source === "official" && !hasAuthor ? "official" : "author" },
      difficulty: diff.id,
      attempts: diff.attempts,
      seed: seed,
      source: spec.source === "official" && !hasAuthor ? "official" : "author",
      intro: spec.intro || (team.name + "의 기록실에 갇혔다. 네 개의 자물쇠를 차례로 열어 출구 도어락까지 도달하라."),
      codebook: codebook.map(function (r) { return { key: r.key, code: r.code, stage: r.stage }; }),
      stages: stageData
    };

    Model.validateRoom(room).forEach(function (e) { errors.push(e); });
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, room: room };

    /* 같은 답·같은 코드가 반복되면 경고(막지는 않는다) */
    var codesSeen = {};
    room.stages.forEach(function (s) {
      if (codesSeen[s.lock.code]) warnings.push(s.n + "단계 코드가 앞 단계와 같습니다.");
      codesSeen[s.lock.code] = 1;
    });
    return { ok: true, errors: errors, warnings: warnings, room: room };
  }

  function codeLabel(room, term) {
    for (var i = 0; i < room.codebook.length; i++) if (room.codebook[i].key === term) return room.codebook[i].code;
    return null;
  }

  return { buildRoom: buildRoom, seedOf: seedOf, hashString: hashString, mulberry32: mulberry32, buildCodebook: buildCodebook, codeLabel: codeLabel, UNLOCKS: UNLOCKS, fill: fill };
});
