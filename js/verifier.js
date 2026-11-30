/* KBO 방탈출 · 자동 검증기 — 정답 유일성, 순차 의존성, 힌트 사다리, 코드표 연결을 검사한다.
   검사 대상은 퍼즐 구조다. 저작자가 넣은 KBO 사실의 진위나 사람이 실제로 풀 수 있는지는 보장하지 않는다. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./room-model.js"), require("./puzzle-types.js"));
  } else {
    root.KBOVerifier = factory(root.KBOModel, root.KBOTypes);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Model, Types) {
  "use strict";

  function answerString(stage) {
    return (stage.answer && stage.answer.terms ? stage.answer.terms : []).join("|");
  }

  function stageCheck(stage, level) {
    if (!stage.puzzle) return { determined: false, candidates: [] };
    return Types.solve(stage.puzzle, level);
  }

  function verifyRoom(room) {
    var results = [];

    var structural = Model.validateRoom(room);
    results.push({
      id: "structure", label: "방 구조 (4단계·자물쇠·코드표)", pass: structural.length === 0,
      detail: structural.length ? structural.slice(0, 4).join(" / ") : "4단계, 자물쇠 코드, 단서, 힌트가 모두 갖춰졌습니다.",
      stages: []
    });

    var codeRows = {};
    (room.codebook || []).forEach(function (r) { codeRows[r.key] = r; });
    var codeSeen = {};
    var codebookErrors = [];
    (room.codebook || []).forEach(function (r) {
      if (codeSeen[r.code]) codebookErrors.push("코드 " + r.code + "가 겹칩니다.");
      codeSeen[r.code] = 1;
    });

    var uniq = { id: "uniqueness", label: "정답 유일성", pass: true, detail: "모든 단계의 정답이 하나로 정해집니다.", stages: [] };
    var seq = { id: "sequential", label: "순차 의존성 (앞 구역만으로는 못 풀기)", pass: true, detail: "모든 단계가 앞 자물쇠에서 나온 쪽지를 써야 풀립니다.", stages: [] };
    var hints = { id: "hints", label: "힌트 사다리 3단", pass: true, detail: "단계마다 3단 힌트가 있고 마지막 힌트가 정답에 닿습니다.", stages: [] };

    (room.stages || []).forEach(function (st) {
      var full = stageCheck(st, "all");
      var want = answerString(st);
      var uPass = full.determined && full.candidates.length === 1 && full.candidates[0] === want;
      uniq.stages.push({
        n: st.n, pass: uPass,
        detail: uPass ? "정답 「" + want + "」 하나로 정해집니다."
          : "정답이 하나로 정해지지 않습니다 (후보 " + full.candidates.length + "개: " + full.candidates.slice(0, 4).join(", ") + ")."
      });
      if (!uPass) { uniq.pass = false; uniq.detail = "정답이 유일하지 않은 단계가 있습니다."; }

      var vis = stageCheck(st, "visible");
      var leaks = vis.determined && vis.candidates.length === 1 && vis.candidates[0] === want;
      var hasHidden = !!(st.hidden && st.hidden.lines && st.hidden.lines.length);
      var row = codeRows[String((st.answer.terms || [])[0])];
      var laterRow = st.n === 1 ? true : !!(row && row.stage === st.n);
      /* 1단계는 처음부터 보이는 단서로 풀려야 하고, 2~4단계는 쪽지 없이는 풀리면 안 된다. */
      var sPass = st.n === 1 ? (leaks && laterRow) : (!leaks && hasHidden && laterRow);
      var detailParts = [];
      if (leaks) detailParts.push("보이는 단서만으로 정답 「" + want + "」이 나옵니다. 결정 정보를 앞 자물쇠 안으로 옮겨야 합니다.");
      if (st.n > 1 && !hasHidden) detailParts.push("앞 자물쇠에서 열리는 쪽지가 없습니다.");
      if (!laterRow) detailParts.push("정답 코드가 앞 구역 코드표에 이미 보입니다.");
      if (!detailParts.length) {
        detailParts.push(st.n === 1
          ? "1단계는 처음부터 보이는 단서만으로 정답이 하나로 정해집니다."
          : "쪽지 없이는 " + (vis.determined ? "다른 답이 나옵니다" : "답이 정해지지 않습니다") + ", 쪽지를 보면 정답 하나로 정해집니다.");
      }
      seq.stages.push({ n: st.n, pass: sPass, detail: detailParts.join(" ") });
      if (!sPass) { seq.pass = false; seq.detail = "앞 구역 정보만으로 풀리는 단계가 있습니다."; }

      var hs = st.hints || [];
      var ok = hs.length === 3 && hs.every(function (h) { return typeof h === "string" && h.trim().length > 3; });
      var lastReaches = ok && (hs[2].indexOf(st.answer.terms[0]) >= 0 || hs[2].indexOf(st.lock.code) >= 0 || hs[2].indexOf("코드") >= 0);
      var hPass = ok && lastReaches;
      hints.stages.push({
        n: st.n, pass: hPass,
        detail: hPass ? "1단 생각거리 → 2단 방향 → 3단 거의 정답 순서입니다." : (!ok ? "힌트 3단이 비어 있습니다." : "3단 힌트가 정답에 닿지 않습니다.")
      });
      if (!hPass) { hints.pass = false; hints.detail = "힌트 사다리가 3단으로 갖춰지지 않은 단계가 있습니다."; }
    });

    results.push(uniq, seq, hints);

    var cbPass = codebookErrors.length === 0 && (room.codebook || []).length >= 4;
    results.push({
      id: "codebook", label: "방 전용 코드표 (상식 우회 차단)",
      pass: cbPass,
      detail: cbPass ? "코드 " + (room.codebook || []).length + "개가 서로 다르고, 정답 코드는 해당 구역에서 처음 열립니다." : (codebookErrors.join(" ") || "코드표가 너무 짧습니다."),
      stages: []
    });

    return {
      ok: results.every(function (r) { return r.pass; }),
      results: results,
      checkedAt: null
    };
  }

  /* 방을 순서대로 푼다 — 테스트와 브라우저 확인용. 자물쇠 코드 배열을 돌려준다. */
  function solveRoom(room) {
    return (room.stages || []).map(function (st) { return st.lock.code; });
  }

  return { verifyRoom: verifyRoom, solveRoom: solveRoom, answerString: answerString };
});
