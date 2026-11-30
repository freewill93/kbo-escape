/* KBO 방탈출 · 단서 문제 유형 — 저작 입력을 퍼즐 데이터로 바꾸고, 검증기가 쓸 해법을 함께 정의한다.
   각 유형: normalize(입력) → generate(입력, ctx) → (필요하면) finalize(단계, ctx) → solve(퍼즐, level)
   solve(puzzle,'all')은 쪽지까지 모두 본 상태, 'visible'은 현재 구역에서 보이는 단서만 본 상태다.
   검증기는 두 결과를 비교해 정답 유일성과 순차 의존성을 확인한다. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KBOTypes = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var CHO = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];

  function initialOf(text) {
    return Array.from(String(text)).map(function (ch) {
      var c = ch.charCodeAt(0);
      if (c >= 0xAC00 && c <= 0xD7A3) return CHO[Math.floor((c - 0xAC00) / 588)];
      return ch;
    }).join("");
  }

  /* ---------------- tiny rng helpers (생성기와 같은 시드 규칙) ---------------- */
  function shuffle(rng, arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
  function clamp(v, lo, hi) { var n = parseInt(v, 10); if (!isFinite(n)) n = lo; return Math.max(lo, Math.min(hi, n)); }

  function lines(text) {
    return String(text || "").split("\n").map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
  }
  function pipeLines(text, maxParts) {
    return lines(text).map(function (row) {
      var parts = row.split("|").map(function (s) { return s.trim(); });
      if (maxParts) parts = parts.slice(0, maxParts);
      return parts;
    });
  }

  /* ---------------- 공통 퍼즐 해법 ---------------- */
  function permutations(n) {
    var out = [], used = new Array(n).fill(false), cur = [];
    (function walk() {
      if (cur.length === n) { out.push(cur.slice()); return; }
      for (var i = 0; i < n; i++) {
        if (used[i]) continue;
        used[i] = true; cur.push(i); walk(); cur.pop(); used[i] = false;
      }
    })();
    return out;
  }

  function match(row, f) {
    var key = row.key, code = row.code;
    if (f.op === "startsWith") return key.indexOf(f.value) === 0;
    if (f.op === "endsWith") return key.slice(-String(f.value).length) === String(f.value);
    if (f.op === "length") return key.length === f.value;
    if (f.op === "all") return true;
    return false;
  }

  function solve(puzzle, level) {
    var all = level === "all";
    if (!puzzle || !puzzle.kind) return { determined: false, candidates: [] };
    switch (puzzle.kind) {
      case "elimination": {
        var active = puzzle.exclude.filter(function (e) { return all || !e.hidden; });
        var left = puzzle.candidates.filter(function (c) {
          return !active.some(function (e) { return e.value === c.value; });
        });
        return { determined: left.length === 1, candidates: left.map(function (c) { return c.name; }) };
      }
      case "sequence": {
        var cons = puzzle.constraints.filter(function (c) { return all || !c.hidden; });
        var perms = permutations(puzzle.items.length).filter(function (p) {
          var pos = {}; p.forEach(function (idx, i) { pos[idx] = i; });
          return cons.every(function (c) { return pos[c.a] < pos[c.b]; });
        });
        var seen = {};
        var vals = [];
        perms.forEach(function (p) {
          var v = puzzle.items[p[puzzle.askIndex]];
          if (!seen[v]) { seen[v] = 1; vals.push(v); }
        });
        return { determined: vals.length === 1, candidates: vals };
      }
      case "arith": {
        var ops = puzzle.operands.filter(function (o) { return all || !o.hidden; });
        if (ops.length !== puzzle.operands.length) return undetermined();
        var total = fold(ops, puzzle.ops);
        return { determined: true, candidates: [String(total)] };
      }
      case "initials": {
        var roster = puzzle.roster.filter(function (r) { return all || !r.hidden; });
        var hit = roster.filter(function (r) { return initialOf(r.name) === puzzle.initials; }).map(function (r) { return r.name; });
        return { determined: hit.length === 1, candidates: hit };
      }
      case "lookup": {
        var filters = puzzle.filters.filter(function (f) { return all || !f.hidden; });
        var rows = puzzle.rows.filter(function (r) { return filters.every(function (f) { return match(r, f); }); });
        return { determined: rows.length === 1, candidates: rows.map(function (r) { return r.key; }) };
      }
      case "substitution": {
        var table = {};
        puzzle.table.forEach(function (t) { if (all || !t.hidden) table[t.symbol] = t.syllable; });
        var ok = puzzle.cipher.every(function (s) { return table[s]; });
        if (!ok) return { determined: false, candidates: [] };
        return { determined: true, candidates: [puzzle.cipher.map(function (s) { return table[s]; }).join("")] };
      }
      case "rearrange": {
        var chars = applyOps(puzzle.chars, puzzle.ops.filter(function (o) { return all || !o.hidden; }));
        return { determined: true, candidates: [chars.slice(0, puzzle.ask).join("")] };
      }
      case "chain": {
        if (!all && puzzle.startHidden) return undetermined();
        return { determined: true, candidates: [puzzle.answerTerms.join("|")] };
      }
    }
    return { determined: false, candidates: [] };
  }
  function undetermined() { return { determined: false, candidates: [] }; }

  function fold(operands, ops) {
    var total = Number(operands[0].value);
    for (var i = 1; i < operands.length; i++) {
      var op = ops[i - 1] ? ops[i - 1].op : "add";
      total = op === "sub" ? total - Number(operands[i].value) : total + Number(operands[i].value);
    }
    return total;
  }

  function applyOps(chars, ops) {
    var a = chars.slice();
    ops.forEach(function (o) {
      if (o.op === "swap") {
        var t = a[o.i]; a[o.i] = a[o.j]; a[o.j] = t;
      } else if (o.op === "reverse") {
        a.reverse();
      } else if (o.op === "rotateRight") {
        a.unshift(a.pop());
      } else if (o.op === "moveFirstToEnd") {
        a.push(a.shift());
      }
    });
    return a;
  }

  /* ---------------- 유형 정의 ---------------- */
  var TYPES = [
    /* 1. 소거 추리 */
    {
      id: "elimination", name: "소거 추리", group: "logic", no: 2,
      summary: "후보와 조건 카드로 후보를 하나씩 지워 마지막 하나를 남긴다.",
      fields: [
        { key: "candidates", kind: "textarea", rows: 4, label: "후보 4명 (한 줄에 「이름|구분값」)", placeholder: "김유동|1982 한국시리즈 MVP", help: "첫 줄이 정답입니다. 구분값은 서로 달라야 합니다." },
        { key: "attribute", kind: "text", label: "구분 기준 이름", placeholder: "수상 경력", help: "예: 연도, 포지션, 수상 경력" }
      ],
      presets: [{
        label: "두산 · 한국시리즈 MVP",
        input: { candidates: "김유동|1982 한국시리즈 MVP\n정수빈|2015 한국시리즈 MVP\n오재일|2019 한국시리즈 MVP\n박철순|1982 정규리그 MVP", attribute: "수상 경력" }
      }, {
        label: "두산 · 영구결번",
        input: { candidates: "박철순|21번 영구결번\n김영신|54번 영구결번\n정수빈|31번\n오재일|27번", attribute: "등번호" }
      }],
      normalize: function (input) {
        var rows = pipeLines(input.candidates, 2);
        var errors = [];
        if (rows.length !== 4) errors.push("후보를 4명 적어 주세요. (한 줄에 이름|구분값)");
        rows.forEach(function (r) { if (r.length < 2 || !r[0] || !r[1]) errors.push("「이름|구분값」 형식으로 적어 주세요: " + (r[0] || "(빈 줄)")); });
        var names = {}, vals = {};
        rows.forEach(function (r) {
          if (names[r[0]]) errors.push("이름이 겹칩니다: " + r[0]);
          names[r[0]] = 1;
          if (vals[r[1]]) errors.push("구분값이 겹칩니다: " + r[1] + " — 조건 카드가 하나로 정해지지 않아요.");
          vals[r[1]] = 1;
        });
        return { ok: errors.length === 0, errors: errors, input: { candidates: rows.map(function (r) { return { name: r[0], value: r[1] }; }), attribute: (input.attribute || "표식").trim() } };
      },
      generate: function (input, ctx) {
        var attr = input.attribute || "표식";
        var answer = input.candidates[0];
        var decoys = input.candidates.slice(1);
        var exclude = decoys.map(function (d) {
          return { value: d.value, text: "정답은 「" + attr + " " + d.value + "」 후보가 아니다.", hidden: false };
        });
        if (ctx.hiddenNeeded && exclude.length) exclude[exclude.length - 1].hidden = true;
        var visibleConds = exclude.filter(function (e) { return !e.hidden; });
        return {
          title: ctx.title || "후보를 지워 남는 이름",
          unlock: ctx.unlock || "금속 금고",
          scene: "벽면에 후보 명단과 조건 카드가 붙어 있다. 조건은 모두 진실이다.",
          clues: [
            { label: "후보 명단 · " + attr, lines: input.candidates.map(function (c) { return "· " + c.name + " — " + attr + " " + c.value; }) },
            { label: "조건 카드", lines: visibleConds.map(function (c) { return "· " + c.text; }) }
          ],
          rule: "조건 카드는 모두 진실이다. 지워지지 않고 남는 이름을 벽의 코드표에서 찾아 두 자리 코드로 바꿔라.",
          question: "지우고 남는 후보는 누구인가?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안쪽 쪽지", lines: ["조건 카드가 한 장 더 있다.", "· " + exclude[exclude.length - 1].text] } : null,
          puzzle: { kind: "elimination", attribute: attr, candidates: input.candidates, exclude: exclude },
          answerTerms: [answer.name],
          hints: [
            "조건에 적힌 " + attr + "과 똑같은 후보부터 지워 보자.",
            ctx.hiddenNeeded ? "지우고 남은 후보가 둘이면, 앞 자물쇠 안에서 나온 쪽지를 펼쳐라." : "조건 세 장을 모두 적용하면 하나만 남는다.",
            "정답은 {{ANSWER}} — 코드표에서 그 이름의 두 자리 코드를 확인하라."
          ]
        };
      }
    },

    /* 2. 순서 논리 */
    {
      id: "sequence", name: "순서 논리", group: "logic", no: 3,
      summary: "앞선다는 화살표 단서로 카드 순서를 세우고, 정해진 자리의 이름을 찾는다.",
      fields: [
        { key: "order", kind: "textarea", rows: 4, label: "카드 4장을 앞에서부터 차례로 (한 줄에 하나)", placeholder: "1982\n1995\n2001\n2015", help: "이 순서가 실제 정답 순서입니다. 화면에는 섞여서 보입니다." },
        { key: "ask", kind: "number", label: "몇 번째 카드의 이름을 물을까요? (2~4)", placeholder: "3", help: "기본 3번째" }
      ],
      presets: [{
        label: "두산 · 한국시리즈 우승 연도",
        input: { order: "1982\n1995\n2001\n2015", ask: "3" }
      }, {
        label: "두산 · 우승 상대",
        input: { order: "삼성\n롯데\n삼성\nNC", ask: "4" }
      }],
      normalize: function (input) {
        var rows = lines(input.order);
        var errors = [];
        if (rows.length !== 4) errors.push("카드를 4장 적어 주세요.");
        var seen = {};
        rows.forEach(function (r) { if (seen[r]) errors.push("같은 카드가 두 번 있습니다: " + r); seen[r] = 1; });
        var ask = clamp(input.ask, 2, 4);
        return { ok: errors.length === 0, errors: errors, input: { order: rows, ask: ask } };
      },
      generate: function (input, ctx) {
        var items = input.order;
        var p = input.ask;
        var constraints = [0, 1, 2].map(function (i) {
          return { a: i, b: i + 1, text: "· " + items[i] + " → " + items[i + 1], hidden: false };
        });
        if (ctx.hiddenNeeded) constraints[p - 2].hidden = true;
        var visible = constraints.filter(function (c) { return !c.hidden; });
        return {
          title: (ctx.title || "카드 순서를 세워라"),
          unlock: ctx.unlock || "잠긴 서랍",
          scene: "카드 네 장이 흩어져 있고, 벽에는 화살표가 적힌 순서 카드가 붙어 있다.",
          clues: [
            { label: "흩어진 카드", lines: shuffle(ctx.rng, items).map(function (i) { return "· " + i; }) },
            { label: "순서 카드", lines: visible.map(function (c) { return c.text; }) }
          ],
          rule: "화살표는 「왼쪽이 더 앞선다」는 뜻이다. 카드를 세운 순서의 " + p + "번째 이름을 코드표에서 찾아 두 자리 코드로 바꿔라.",
          question: "앞에서 " + p + "번째 카드의 이름은?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안 순서 카드", lines: ["· " + constraints[p - 2].text.replace("· ", "") + "   (두 카드의 앞뒤를 정해 준다)"] } : null,
          puzzle: { kind: "sequence", items: items, askIndex: p - 1, constraints: constraints },
          answerTerms: [items[p - 1]],
          hints: [
            "화살표를 따라 카드를 한 줄로 늘어놓아 보자.",
            ctx.hiddenNeeded ? "두 카드의 앞뒤가 비어 있다. 앞 자물쇠 안 카드가 그 사이를 정해 준다." : "화살표 세 개면 순서가 하나로 정해진다.",
            "정답 카드는 {{ANSWER}} — 코드표에서 두 자리 코드를 확인하라."
          ]
        };
      }
    },

    /* 3. 기록 셈 */
    {
      id: "counting", name: "기록 셈", group: "logic", no: 5,
      summary: "적힌 계산 규칙대로 기록 숫자를 더하고 빼서 나온 값을 코드로 쓴다.",
      fields: [
        { key: "records", kind: "textarea", rows: 3, label: "기록 3개 (한 줄에 「항목|숫자」)", placeholder: "한국시리즈 우승|6", help: "두 번째 숫자는 빼고, 세 번째는 더하는 식으로 계산합니다." },
        { key: "pattern", kind: "select", label: "계산 규칙", options: [["auto", "자동 (결과가 자연스럽게)"], ["sub_add", "빼고 더하기"], ["add_sub", "더하고 빼기"], ["sub_sub", "빼고 빼기"]] }
      ],
      presets: [{
        label: "두산 · 우승과 연승",
        input: { records: "한국시리즈 우승|6\n영구결번|2\n1982년 박철순 승수|24", pattern: "sub_add" }
      }, {
        label: "두산 · 1982 시즌",
        input: { records: "정규리그 경기|80\n포스트시즌 승리|7\n한국시리즈 승리|4", pattern: "sub_add" }
      }],
      normalize: function (input) {
        var rows = pipeLines(input.records, 2);
        var errors = [];
        if (rows.length !== 3) errors.push("기록을 3개 적어 주세요. (항목|숫자)");
        rows.forEach(function (r) {
          if (r.length < 2 || !r[0]) errors.push("「항목|숫자」 형식으로 적어 주세요.");
          else if (!/^\d{1,4}$/.test(r[1])) errors.push("숫자는 1~4자리로 적어 주세요: " + r[1]);
        });
        return { ok: errors.length === 0, errors: errors, input: { records: rows.map(function (r) { return { label: r[0], value: parseInt(r[1], 10) }; }), pattern: input.pattern || "auto" } };
      },
      generate: function (input, ctx) {
        var rows = input.records;
        var patterns = { sub_add: ["sub", "add"], add_sub: ["add", "sub"], sub_sub: ["sub", "sub"] };
        var order = ["sub_add", "add_sub", "sub_sub"];
        var chosen = null;
        var wanted = input.pattern && input.pattern !== "auto" ? [input.pattern] : order.slice();
        for (var i = 0; i < wanted.length && !chosen; i++) {
          var ops = patterns[wanted[i]].map(function (op, k) { return { op: op, hidden: false, k: k }; });
          var total = fold(rows.map(function (r) { return { value: r.value }; }), ops);
          if (total > 0 && total <= 99) chosen = { id: wanted[i], ops: ops, total: total };
        }
        if (!chosen) chosen = { id: "sub_add", ops: patterns.sub_add.map(function (op, k) { return { op: op, hidden: false, k: k }; }), total: fold(rows.map(function (r) { return { value: r.value }; }), patterns.sub_add) };
        var operands = rows.map(function (r, i) { return { label: r.label, value: r.value, hidden: ctx.hiddenNeeded && i === rows.length - 1 }; });
        var visibleRows = operands.map(function (o) { return "· " + o.label + " — " + (o.hidden ? "? (기록 카드 한 장이 비어 있다)" : o.value); });
        var opText = chosen.ops.map(function (o, i) {
          return "· " + (i + 2) + "번째 기록은 " + (o.op === "sub" ? "뺀다" : "더한다") + ".";
        });
        return {
          title: ctx.title || "기록 숫자를 셈하라",
          unlock: ctx.unlock || "기록 책자 보관함",
          scene: "계산대 위에 기록 카드가 놓여 있고, 옆에 계산 규칙이 적힌 종이가 있다.",
          clues: [
            { label: "기록 카드", lines: visibleRows },
            { label: "계산 규칙", lines: opText }
          ],
          rule: "계산 규칙대로 첫 기록에서 시작해 차례로 계산하라. 나온 숫자를 코드표에서 찾아 두 자리 코드로 바꿔라.",
          question: "계산 결과는?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안 기록 카드", lines: ["· " + rows[rows.length - 1].label + " — " + rows[rows.length - 1].value] } : null,
          puzzle: { kind: "arith", operands: operands, ops: chosen.ops, total: chosen.total },
          answerTerms: [String(chosen.total)],
          hints: [
            "계산은 왼쪽부터 순서대로. 곱셈이나 괄호는 없다.",
            ctx.hiddenNeeded ? "마지막 숫자가 비어 있다. 앞 자물쇠 안 기록 카드에 적혀 있다." : "세 숫자를 규칙대로 계산하면 된다.",
            "계산 결과는 {{ANSWER}} — 코드표에서 그 숫자를 찾아라."
          ]
        };
      }
    },

    /* 4. 초성 복원 */
    {
      id: "initials", name: "초성 복원", group: "language", no: 7,
      summary: "초성만 남은 메모를 명단과 맞춰 이름 하나를 되살린다.",
      fields: [
        { key: "names", kind: "textarea", rows: 5, label: "명단 (한 줄에 이름 하나, 첫 줄이 정답)", placeholder: "김유동\n박철순\n정수빈\n오재일\n김영신", help: "정답의 초성이 명단에서 유일해야 합니다." }
      ],
      presets: [{
        label: "두산 · 한국시리즈 MVP 명단",
        input: { names: "김유동\n정수빈\n오재일\n박철순\n김영신" }
      }, {
        label: "두산 · 영구결번 명단",
        input: { names: "박철순\n김영신\n정수빈\n오재일\n김유동" }
      }],
      normalize: function (input) {
        var rows = lines(input.names);
        var errors = [];
        if (rows.length < 4) errors.push("명단을 4명 이상 적어 주세요.");
        if (rows.length > 7) errors.push("명단은 7명까지입니다.");
        var ini = {};
        rows.forEach(function (n) {
          var k = initialOf(n);
          if (ini[k]) errors.push("초성이 같은 이름이 둘입니다: " + ini[k] + " · " + n + " (정답이 하나로 정해지지 않아요)");
          ini[k] = n;
        });
        return { ok: errors.length === 0, errors: errors, input: { names: rows } };
      },
      generate: function (input, ctx) {
        var names = input.names;
        var answer = names[0];
        var roster = names.map(function (n, i) { return { name: n, hidden: false }; });
        if (ctx.hiddenNeeded) {
          roster[0].hidden = true;
          var decoy = 1 + Math.floor(ctx.rng() * (roster.length - 1));
          roster[decoy].hidden = true;
        }
        var visible = roster.filter(function (r) { return !r.hidden; }).map(function (r) { return "· " + r.name; });
        var ini = initialOf(answer);
        return {
          title: ctx.title || "초성만 남은 메모",
          unlock: ctx.unlock || "잠긴 캐비닛",
          scene: "게시판에 초성만 적힌 메모가 붙어 있고, 그 아래 명단이 있다.",
          clues: [
            { label: "초성 메모", lines: ["· " + ini + "  (" + Array.from(answer).length + "글자)"] },
            { label: "명단", lines: visible }
          ],
          rule: "명단에서 초성이 정확히 같은 이름 하나를 찾아라. 그 이름을 코드표에서 찾아 두 자리 코드로 바꿔라.",
          question: "초성 " + ini + "에 맞는 이름은?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안 명단", lines: ["명단이 한 장 더 있다.", "· " + roster[0].name + "  · " + roster.filter(function (r) { return r.hidden && r.name !== roster[0].name; }).map(function (r) { return r.name; }).join("  · ")] } : null,
          puzzle: { kind: "initials", initials: ini, roster: roster },
          answerTerms: [answer],
          hints: [
            "이름 첫소리만 남았다. 명단의 이름마다 첫소리를 적어 보자.",
            ctx.hiddenNeeded ? "아직 맞는 이름이 없다면 명단이 한 장 더 있다. 앞 자물쇠 안을 봐라." : "초성이 완전히 같은 이름은 하나뿐이다.",
            "정답은 {{ANSWER}} — 코드표에서 두 자리 코드를 확인하라."
          ]
        };
      }
    },

    /* 5. 코드표 조회 */
    {
      id: "lookup", name: "코드표 조회", group: "code", no: 12,
      summary: "방 전용 코드표에서 두 조건을 모두 만족하는 줄 하나를 찾아 코드를 읽는다.",
      fields: [
        { key: "keys", kind: "textarea", rows: 3, label: "코드표에 넣을 줄 3개 (한 줄에 하나, 첫 줄이 정답)", placeholder: "1982-삼성\n1995-롯데\n2001-삼성", help: "‘연도-상대’처럼 코드표에만 있는 표기를 쓰면 상식으로는 코드를 알 수 없습니다." }
      ],
      presets: [{
        label: "두산 · 연도-우승 상대",
        input: { keys: "1982-삼성\n1995-롯데\n2001-삼성" }
      }, {
        label: "두산 · 영구결번 표기",
        input: { keys: "21-박철순\n54-김영신\n31-정수빈" }
      }],
      normalize: function (input) {
        var rows = lines(input.keys);
        var errors = [];
        if (rows.length !== 3) errors.push("코드표 줄을 3개 적어 주세요.");
        rows.forEach(function (r) { if (r.length < 2 || r.length > 12) errors.push("줄은 2~12자로 적어 주세요: " + r); });
        var seen = {};
        rows.forEach(function (r) { if (seen[r]) errors.push("같은 줄이 두 번 있습니다: " + r); seen[r] = 1; });
        return { ok: errors.length === 0, errors: errors, input: { keys: rows } };
      },
      generate: function (input, ctx) {
        return {
          title: ctx.title || "코드표에서 한 줄",
          unlock: ctx.unlock || "잠긴 사물함",
          scene: "벽에 방 전용 코드표가 붙어 있다. 이 방에서만 통하는 표다.",
          clues: [{ label: "코드표 안내", lines: ["· 코드표에서 아래 조건을 모두 만족하는 줄을 찾아라.", "· 조건은 앞 자물쇠를 열면 한 줄 더 나온다."] }],
          rule: "조건을 모두 만족하는 줄은 하나뿐이다. 그 줄의 두 자리 코드를 그대로 입력하라.",
          question: "조건에 맞는 줄의 코드는?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안 안내 카드", lines: ["· (조건 한 줄이 여기에 적힌다)"] } : null,
          puzzle: { kind: "lookup", rows: [], filters: [], answerKey: input.keys[0], pendingKeys: input.keys },
          answerTerms: [input.keys[0]],
          hints: [
            "코드표의 줄을 하나씩 읽으며 조건에 맞는지 표시해 보자.",
            ctx.hiddenNeeded ? "조건이 하나 더 있다. 앞 자물쇠 안 안내 카드를 펼쳐라." : "조건 하나로는 줄이 여럿 남는다. 표 전체를 다시 보자.",
            "정답 줄은 「{{ANSWER}}」 — 그 줄의 코드를 입력하라."
          ]
        };
      },
      finalize: function (stage, ctx) {
        var p = stage.puzzle;
        var rows = ctx.codebookRows(stage.n);
        var target = p.answerKey;
        var textOf = {
          startsWith: function (v) { return "「" + v + "」로 시작하는 줄"; },
          endsWith: function (v) { return "「" + v + "」로 끝나는 줄"; },
          length: function (v) { return v + "글자 줄"; },
          all: function () { return "모든 줄"; }
        };
        var candidates = [];
        var targetRow = rows.filter(function (r) { return r.key === target; })[0];
        if (!targetRow) return stage;
        var props = [
          { op: "startsWith", value: target.slice(0, 2) },
          { op: "endsWith", value: target.slice(-1) },
          { op: "length", value: target.length }
        ];
        props.forEach(function (a) {
          [0, 1, 2].forEach(function (bi) {
            var b = props[bi];
            if (a === b || a.op === b.op) return;
            var m1 = rows.filter(function (r) { return match(r, a); });
            var m2 = rows.filter(function (r) { return match(r, a) && match(r, b); });
            if (m1.length >= 2 && m2.length === 1 && m2[0].key === target) candidates.push([a, b]);
          });
        });
        var pair = candidates.length ? pick(ctx.rng, candidates) : null;
        if (!pair) {
          var second = { op: "startsWith", value: target.slice(0, 2) };
          pair = [{ op: "all" }, second];
        }
        var filters = [
          { op: pair[0].op, value: pair[0].value, text: textOf[pair[0].op](pair[0].value), hidden: false },
          { op: pair[1].op, value: pair[1].value, text: textOf[pair[1].op](pair[1].value), hidden: ctx.hiddenNeeded }
        ];
        stage.puzzle.rows = rows.map(function (r) { return { key: r.key, code: r.code, stage: r.stage }; });
        stage.puzzle.filters = filters;
        delete stage.puzzle.pendingKeys;
        stage.clues = [
          { label: "코드표 조건", lines: ["· " + filters[0].text] },
          { label: "방 전용 코드표", lines: rows.map(function (r) { return "· " + r.key + " — " + r.code; }) }
        ];
        if (filters[1].hidden) {
          stage.hidden = { label: "앞 자물쇠 안 안내 카드", lines: ["· " + filters[1].text] };
        } else {
          stage.clues[0].lines.push("· " + filters[1].text);
          stage.hidden = null;
        }
        return stage;
      }
    },

    /* 6. 치환 암호 */
    {
      id: "substitution", name: "치환 암호", group: "code", no: 13,
      summary: "기호와 글자의 치환표로 암호문을 풀어 단어를 얻는다.",
      fields: [
        { key: "word", kind: "text", label: "암호로 숨길 단어 (2~4글자, 첫 줄이 정답)", placeholder: "봉투", help: "한글 이름·단어 모두 됩니다." }
      ],
      presets: [
        { label: "두산 · 봉투", input: { word: "봉투" } },
        { label: "두산 · 박철순", input: { word: "박철순" } }
      ],
      normalize: function (input) {
        var w = String(input.word || "").trim();
        var errors = [];
        if (Array.from(w).length < 2 || Array.from(w).length > 4) errors.push("단어는 2~4글자로 적어 주세요.");
        if (!/^[가-힣A-Za-z0-9]+$/.test(w)) errors.push("한글·영문·숫자만 쓸 수 있습니다.");
        return { ok: errors.length === 0, errors: errors, input: { word: w } };
      },
      generate: function (input, ctx) {
        var syllables = Array.from(input.word);
        var uniq = [];
        syllables.forEach(function (s) { if (uniq.indexOf(s) < 0) uniq.push(s); });
        var symbols = ["▲", "●", "■", "◆", "★", "✦"].slice(0, uniq.length);
        var shuffled = shuffle(ctx.rng, symbols);
        var map = {};
        uniq.forEach(function (s, i) { map[s] = shuffled[i]; });
        var table = uniq.map(function (s, i) { return { symbol: shuffled[i], syllable: s, hidden: ctx.hiddenNeeded && i === uniq.length - 1 }; });
        var cipher = syllables.map(function (s) { return map[s]; });
        var visibleRows = table.filter(function (t) { return !t.hidden; }).map(function (t) { return "· " + t.symbol + " = " + t.syllable; });
        return {
          title: ctx.title || "기호로 바뀐 이름",
          unlock: ctx.unlock || "금속 사물함",
          scene: "사물함 문 안쪽에 기호와 글자가 짝지어진 표와, 기호만 남은 쪽지가 붙어 있다.",
          clues: [
            { label: "치환표", lines: visibleRows },
            { label: "암호문", lines: ["· " + cipher.join("  ")] }
          ],
          rule: "치환표로 암호문의 기호를 글자로 바꿔라. 완성된 단어를 코드표에서 찾아 두 자리 코드로 바꿔라.",
          question: "암호문이 가리키는 단어는?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안 치환표 조각", lines: ["· " + table[table.length - 1].symbol + " = " + table[table.length - 1].syllable] } : null,
          puzzle: { kind: "substitution", table: table, cipher: cipher },
          answerTerms: [input.word],
          hints: [
            "기호 하나가 글자 하나다. 암호문의 기호 수만큼 글자가 나온다.",
            ctx.hiddenNeeded ? "치환표에 빠진 기호가 하나 있다. 앞 자물쇠 안 조각을 봐라." : "치환표를 그대로 따라 읽으면 된다.",
            "완성되는 단어는 {{ANSWER}} — 코드표에서 두 자리 코드를 확인하라."
          ]
        };
      }
    },

    /* 7. 재배열 규칙 */
    {
      id: "rearrange", name: "재배열 규칙", group: "code", no: 15,
      summary: "규칙 카드 순서대로 글자의 자리를 바꿔 새로운 코드를 만든다.",
      fields: [
        { key: "chars", kind: "text", label: "글자 4개 (예: 1982, 숫자·글자)", placeholder: "1982", help: "규칙 카드에 따라 자리가 바뀝니다." },
        { key: "ask", kind: "number", label: "앞에서 몇 글자를 코드로 쓸까요? (2~4)", placeholder: "2" }
      ],
      presets: [
        { label: "두산 · 1982", input: { chars: "1982", ask: "2" } },
        { label: "두산 · 2019", input: { chars: "2019", ask: "2" } }
      ],
      normalize: function (input) {
        var c = String(input.chars || "").replace(/\s+/g, "");
        var errors = [];
        if (Array.from(c).length !== 4) errors.push("글자를 정확히 4개 적어 주세요.");
        if (!/^[가-힣A-Za-z0-9]{4}$/.test(c)) errors.push("한글·영문·숫자만 쓸 수 있습니다.");
        return { ok: errors.length === 0, errors: errors, input: { chars: Array.from(c), ask: clamp(input.ask, 2, 4) } };
      },
      generate: function (input, ctx) {
        var chars = input.chars;
        var pool = [
          { op: "swap", i: 0, j: 2, text: "왼쪽에서 1번째와 3번째 글자를 맞바꿔라." },
          { op: "swap", i: 1, j: 3, text: "왼쪽에서 2번째와 4번째 글자를 맞바꿔라." },
          { op: "reverse", text: "글자 순서를 거꾸로 뒤집어라." },
          { op: "rotateRight", text: "글자를 오른쪽으로 한 칸씩 밀어라." },
          { op: "moveFirstToEnd", text: "맨 앞 글자를 맨 뒤로 옮겨라." }
        ];
        var picked = shuffle(ctx.rng, pool).slice(0, 2);
        var ops = picked.map(function (o, i) { return Object.assign({}, o, { hidden: ctx.hiddenNeeded && i === 1 }); });
        var result = applyOps(chars, ops);
        var visible = ops.filter(function (o) { return !o.hidden; }).map(function (o) { return "· " + o.text; });
        return {
          title: ctx.title || "규칙대로 자리를 바꿔라",
          unlock: ctx.unlock || "천으로 덮인 상자",
          scene: "낡은 봉투에 숫자가 적혀 있고, 옆에 규칙 카드가 놓여 있다.",
          clues: [
            { label: "봉투 속 글자", lines: ["· " + chars.join("   ")] },
            { label: "규칙 카드", lines: visible }
          ],
          rule: "규칙 카드를 위에서부터 차례로 적용하라. 바뀐 글자의 앞 " + input.ask + "글자를 코드표에서 찾아 코드로 바꿔라.",
          question: "규칙을 적용한 뒤 앞 " + input.ask + "글자는?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안 규칙 카드", lines: ["· " + ops[1].text] } : null,
          puzzle: { kind: "rearrange", chars: chars, ops: ops, ask: input.ask },
          answerTerms: [result.slice(0, input.ask).join("")],
          hints: [
            "규칙은 한 장씩, 적힌 순서대로 적용한다. 중간 결과를 종이에 적어 두자.",
            ctx.hiddenNeeded ? "규칙 카드가 한 장 더 있다. 앞 자물쇠 안 카드가 두 번째 규칙이다." : "두 규칙을 차례로 적용하면 된다.",
            "바뀐 글자는 {{ANSWER}}로 시작한다 — 코드표에서 찾아라."
          ]
        };
      }
    },

    /* 8. 연결 사슬 */
    {
      id: "chain", name: "연결 사슬", group: "media", no: 20,
      summary: "시작값에서 관계를 따라 두 단어를 얻고, 두 코드를 이어 붙인다.",
      fields: [
        { key: "start", kind: "text", label: "시작값 (연도 등)", placeholder: "2019" },
        { key: "link1", kind: "text", label: "첫 관계 (관계|결과)", placeholder: "한국시리즈 우승 상대|키움" },
        { key: "link2", kind: "text", label: "둘째 관계 (관계|결과)", placeholder: "한국시리즈 MVP|오재일" }
      ],
      presets: [{
        label: "두산 · 2019 한국시리즈",
        input: { start: "2019", link1: "한국시리즈 우승 상대|키움", link2: "한국시리즈 MVP|오재일" }
      }, {
        label: "두산 · 1982 한국시리즈",
        input: { start: "1982", link1: "한국시리즈 우승 상대|삼성", link2: "한국시리즈 MVP|김유동" }
      }],
      normalize: function (input) {
        var errors = [];
        var start = String(input.start || "").trim();
        var l1 = String(input.link1 || "").split("|").map(function (s) { return s.trim(); });
        var l2 = String(input.link2 || "").split("|").map(function (s) { return s.trim(); });
        if (!start) errors.push("시작값을 적어 주세요.");
        if (l1.length < 2 || !l1[0] || !l1[1]) errors.push("첫 관계를 「관계|결과」로 적어 주세요.");
        if (l2.length < 2 || !l2[0] || !l2[1]) errors.push("둘째 관계를 「관계|결과」로 적어 주세요.");
        var results = [l1[1], l2[1]];
        var seen = {};
        results.forEach(function (r) { if (r && seen[r]) errors.push("두 결과가 같습니다. 코드를 이어 붙이려면 서로 달라야 합니다."); if (r) seen[r] = 1; });
        return { ok: errors.length === 0, errors: errors, input: { start: start, links: [{ relation: l1[0], to: l1[1] }, { relation: l2[0], to: l2[1] }] } };
      },
      generate: function (input, ctx) {
        return {
          title: ctx.title || "마지막 봉투의 사슬",
          unlock: ctx.unlock || "출구 도어락",
          scene: "출구 옆에 봉투가 놓여 있다. 겉면에는 해 하나, 안에는 관계 카드 두 장이 있다.",
          clues: [
            { label: "봉투 겉면", lines: [ctx.hiddenNeeded ? "· 겉면에 해 하나가 찍혀 있다. (앞 자물쇠 안에서 확인)" : "· 겉면의 해: " + input.start] },
            { label: "관계 카드", lines: input.links.map(function (l) { return "· " + l.relation + " → ?"; }) }
          ],
          rule: "겉면의 해에서 두 관계를 따라가 두 단어를 얻어라. 각 단어를 코드표에서 찾아 두 자리 코드를 앞에서부터 이어 붙여 네 자리를 만들어라.",
          question: "두 단어의 코드를 이어 붙이면?",
          hidden: ctx.hiddenNeeded ? { label: "앞 자물쇠 안 봉투 겉면", lines: ["· 겉면의 해: " + input.start] } : null,
          puzzle: { kind: "chain", start: input.start, links: input.links, answerTerms: input.links.map(function (l) { return l.to; }), startHidden: !!ctx.hiddenNeeded },
          answerTerms: input.links.map(function (l) { return l.to; }),
          hints: [
            "관계 카드의 문장이 그대로 질문이다. 관계 → ? 를 채워 보자.",
            ctx.hiddenNeeded ? "어느 해에서 시작하는지가 비어 있다. 앞 자물쇠 안 봉투 겉면을 봐라." : "겉면의 해에서 시작하면 두 단어가 정해진다.",
            "두 단어는 {{ANSWER1}}, {{ANSWER2}} — 두 코드를 이어 붙여라."
          ]
        };
      }
    }
  ];

  function get(id) {
    for (var i = 0; i < TYPES.length; i++) if (TYPES[i].id === id) return TYPES[i];
    return null;
  }

  return {
    TYPES: TYPES, get: get, initialOf: initialOf, solve: solve,
    helpers: { shuffle: shuffle, pick: pick, fold: fold, applyOps: applyOps, permutations: permutations, lines: lines, pipeLines: pipeLines }
  };
});
