'use strict';
/* 게임 만들기 1단계 코어 — 브라우저와 Node 테스트가 함께 쓰는 순수 로직.
   공유 링크에는 정답 원문을 넣지 않고 salt+반복 해시만 넣는다.
   단, 숫자 코드는 경우의 수가 적어 링크를 가진 사람이 오프라인으로 대입할 수 있다.
   이것은 "눈에 바로 보이지 않게" 하는 장치이지 완전한 보안이 아니다. */
(function (root, factory) {
  const codeBoard = typeof module === 'object' && module.exports
    ? require('./codeboard-core.js')
    : root.KboCodeBoard;
  const api = factory(codeBoard);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KboBuilder = api;
})(typeof self !== 'undefined' ? self : this, function (CB) {
  const BACKGROUNDS = [
    { id: 'room-locker', title: '라커룸' },
    { id: 'room-manager', title: '감독실' },
    { id: 'room-equipment', title: '장비 보관실' },
    { id: 'room-archive', title: '기록실' },
    { id: 'room-bullpen', title: '불펜 통로' },
    { id: 'room-dugout', title: '덕아웃' },
    { id: 'room-training', title: '트레이닝룸' },
    { id: 'room-meeting', title: '회의실' },
    { id: 'room-corridor', title: '복도와 출구문' },
    { id: 'room-safe', title: '금고 사무실' },
  ];
  const BG_IDS = new Set(BACKGROUNDS.map(b => b.id));
  const PUZZLE_TYPES = {
    code: { title: '숫자 코드', desc: '단서를 보고 3~6자리 숫자를 입력' },
    calc: { title: '기록 계산', desc: '기록 식을 계산해 숫자를 입력' },
    word: { title: '단어 답', desc: '단서를 보고 단어를 입력' },
    board: { title: '이름-숫자 코드판', desc: '이름 10개를 넣으면 정답 배치와 유일해 클루를 자동 생성' },
    choice: { title: '선택지', desc: '보기 중 하나를 선택' },
    hidden: { title: '도구로 숨은 단서 찾기', desc: '맞는 도구를 골라 숨은 단서를 공개한 뒤 숫자 코드를 입력' },
  };
  /* hidden 틀의 도구 3종. 정답 도구 id는 공유 링크에 그대로 들어가므로
     이것은 추리 장치이지 비밀이 아니다(숨은 단서 문장도 링크에 평문으로 들어간다). */
  const TOOLS = {
    magnifier: { title: '돋보기', desc: '작은 글씨와 흔적을 확대해 본다' },
    uv: { title: 'UV 램프', desc: '보이지 않는 잉크와 자국을 드러낸다' },
    driver: { title: '드라이버', desc: '나사와 패널을 열어 안쪽을 본다' },
  };
  const MAX_STAGES = 8;
  const MAX_LINK_CHARS = 6000; // 메신저/브라우저에서 무리 없는 보수적 한계
  const AUTO_BOARD_CLUE = '코드판 클루 카드를 모두 만족하게 숫자 타일 0~9를 이름 옆에 배치하라. 클루를 전부 조합하면 배치는 하나로 정해진다.';
  /* 코드표 이름 후보 풀: 만드는 사람이 여기서 10개를 고르거나 직접 이름을 추가한다.
     실제 선수·구단 이름만 있고 로고·유니폼·얼굴 이미지는 쓰지 않는다. */
  const NAME_POOL = [
    { name: '박철순', kind: '선수' }, { name: '김영신', kind: '선수' }, { name: '김유동', kind: '선수' },
    { name: '정수빈', kind: '선수' }, { name: '오재일', kind: '선수' }, { name: '김동주', kind: '선수' },
    { name: '양의지', kind: '선수' }, { name: '김재호', kind: '선수' }, { name: '허경민', kind: '선수' },
    { name: '삼성', kind: '구단' }, { name: '롯데', kind: '구단' }, { name: 'NC', kind: '구단' },
    { name: '키움', kind: '구단' }, { name: '두산', kind: '구단' }, { name: 'LG', kind: '구단' },
    { name: 'KT', kind: '구단' }, { name: 'SSG', kind: '구단' }, { name: '한화', kind: '구단' },
  ];
  /* 예시 코드표(고정값): 기본 이름 10개, 정답 배치와 유일해 클루가 이미 검증된 조합 */
  const EXAMPLE_CODE_TABLE = {
    names: ['박철순', '김영신', '김유동', '정수빈', '오재일', '김동주', '삼성', '롯데', 'NC', '키움'],
    answer: '3801274569',
    clues: [[0,4,0],[7,2,3,0,4],[5,2,6,4],[4,1,7,3],[1,8,3,6],[3,8,5],[2,1,5],[10,0,1]],
  };

  function bgUrl(id) { return 'assets/backgrounds/' + id + '.svg'; }
  function clean(s, max) { return String(s == null ? '' : s).trim().slice(0, max || 500); }
  function normalizeAnswer(type, value) {
    const s = String(value == null ? '' : value).trim();
    if (type === 'word') return s.replace(/\s+/g, '').toLowerCase();
    if (type === 'board') return s.replace(/[^0-9]/g, '');
    return s.replace(/\s+/g, '');
  }

  /* cyrb53 기반 반복 해시. 암호학적 해시는 아니며, 짧은 숫자 코드는 대입에 약하다. */
  function hashAnswer(answer, salt) {
    let h1 = 0xdeadbeef ^ salt.length, h2 = 0x41c6ce57 ^ salt.length;
    const input = salt + '|' + answer;
    for (let round = 0; round < 64; round++) {
      for (let i = 0; i < input.length; i++) {
        const ch = input.charCodeAt(i) + round;
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    }
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  function makeSalt() {
    let out = '';
    const c = typeof crypto !== 'undefined' ? crypto : null;
    if (c && c.getRandomValues) {
      const buf = new Uint8Array(8); c.getRandomValues(buf);
      buf.forEach(b => { out += b.toString(16).padStart(2, '0'); });
      return out;
    }
    for (let i = 0; i < 16; i++) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }

  /* 기록 계산 식 평가: 숫자, + - * / ( ) 만 허용하는 안전한 파서. eval 사용 금지. */
  function evalExpression(expr) {
    const s = String(expr || '').replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
    if (!s || s.length > 60 || !/^[0-9+\-*/().]+$/.test(s)) return null;
    let pos = 0;
    function parseExpr() {
      let v = parseTerm();
      while (s[pos] === '+' || s[pos] === '-') { const op = s[pos++]; const r = parseTerm(); v = op === '+' ? v + r : v - r; }
      return v;
    }
    function parseTerm() {
      let v = parseFactor();
      while (s[pos] === '*' || s[pos] === '/') { const op = s[pos++]; const r = parseFactor(); v = op === '*' ? v * r : v / r; }
      return v;
    }
    function parseFactor() {
      if (s[pos] === '(') { pos++; const v = parseExpr(); if (s[pos] !== ')') throw new Error('paren'); pos++; return v; }
      if (s[pos] === '-') { pos++; return -parseFactor(); }
      const m = /^[0-9]+(\.[0-9]+)?/.exec(s.slice(pos));
      if (!m) throw new Error('num');
      pos += m[0].length; return Number(m[0]);
    }
    try {
      const v = parseExpr();
      if (pos !== s.length || !Number.isFinite(v)) return null;
      return v;
    } catch (e) { return null; }
  }

  function codeTableMap(draft) {
    const ct = draft && draft.codeTable;
    if (!ct || !Array.isArray(ct.names) || typeof ct.answer !== 'string') return {};
    const map = {};
    ct.names.forEach((n, i) => { if (ct.answer[i] !== undefined) map[clean(n, 20)] = ct.answer[i]; });
    return map;
  }
  /* 단계 정답을 이름 조합으로 고른 경우 코드표 숫자로 자동 변환한다. */
  function namesToCode(draft, names) {
    const map = codeTableMap(draft);
    return (names || []).map(n => map[clean(n, 20)]).join('');
  }
  function stageAnswer(stage, draft) {
    if (Array.isArray(stage.answerNames) && stage.answerNames.length)
      return namesToCode(draft, stage.answerNames);
    if (stage.type === 'calc') {
      const v = evalExpression(stage.expression);
      return v === null ? '' : String(Math.round(v));
    }
    if (stage.type === 'choice') {
      const i = Number(stage.correctIndex);
      return Number.isInteger(i) ? String(i) : '';
    }
    return normalizeAnswer(stage.type, stage.answer);
  }

  /* 초안(draft, 정답 포함) 검증. errors는 공유 불가, warnings는 풀 수 없을 수 있는 설정. */
  function validateDraft(draft) {
    const errors = [], warnings = [];
    const d = draft || {};
    if (!clean(d.title)) errors.push('게임 제목을 입력하세요.');
    if (clean(d.title).length > 40) warnings.push('제목이 깁니다(40자 권장).');
    const minutes = Number(d.minutes);
    if (!Number.isFinite(minutes) || minutes < 3 || minutes > 60) errors.push('제한시간은 3~60분이어야 합니다.');
    if (!BG_IDS.has(d.introBg)) errors.push('인트로 배경을 고르세요.');
    if (!BG_IDS.has(d.endingBg)) errors.push('엔딩 배경을 고르세요.');
    /* 게임 전체 코드표: 이름 선택 -> 조합 -> 클루가 먼저 있어야 단계를 만들 수 있다. */
    const ct = d.codeTable;
    if (!ct || !Array.isArray(ct.names) || ct.names.length !== 10 || new Set(ct.names.map(x => clean(x, 20))).size !== 10)
      errors.push('코드표: 선수/팀 이름 10개를 먼저 선택하세요.');
    else if (!/^[0-9]{10}$/.test(String(ct.answer || '')) || new Set(String(ct.answer).split('')).size !== 10 ||
             !Array.isArray(ct.clues) || ct.clues.length < 6 || ct.clues.length > 8 ||
             !ct.clues.every(c => isValidCompactClue(c, 10)))
      errors.push('코드표: 코드표 조합과 클루 카드를 자동 생성하세요.');
    else {
      let unique = false, satisfied = false;
      try {
        unique = CB.countSolutions(ct.clues, 2) === 1;
        const placement = {}; ct.names.forEach((name, i) => placement[clean(name, 20)] = Number(ct.answer[i]));
        satisfied = CB.expandClues(ct.names.map(x => clean(x, 20)), ct.clues).every(c => CB.clueSatisfied(c, placement));
      } catch (e) { unique = false; }
      if (!unique || !satisfied) errors.push('코드표: 클루만으로 배치가 하나로 정해지지 않습니다. 코드표 조합을 다시 생성하세요.');
    }
    const stages = Array.isArray(d.stages) ? d.stages : [];
    if (stages.length < 1) errors.push('단계가 최소 1개 필요합니다.');
    if (stages.length > MAX_STAGES) errors.push('단계는 최대 ' + MAX_STAGES + '개까지 만들 수 있습니다(링크 길이 한계).');
    stages.forEach((st, i) => {
      const n = (i + 1) + '단계';
      if (!BG_IDS.has(st.bg)) errors.push(n + ': 배경을 고르세요.');
      if (!PUZZLE_TYPES[st.type]) errors.push(n + ': 퍼즐 틀을 고르세요.');
      const clue = clean(st.clue, 600);
      if (!clue) errors.push(n + ': 단서 문장이 비어 있습니다.');
      else if (clue.length < 10) warnings.push(n + ': 단서가 너무 짧아 풀기 어려울 수 있습니다.');
      const ans = stageAnswer(st, d);
      if (Array.isArray(st.answerNames) && st.answerNames.length) {
        const map = codeTableMap(d);
        if (st.answerNames.length < 3 || st.answerNames.length > 6)
          errors.push(n + ': 이름 조합 정답은 이름 3~6개여야 합니다.');
        else if (!st.answerNames.every(name => map[clean(name, 20)] !== undefined))
          errors.push(n + ': 이름 조합에 코드표에 없는 이름이 있습니다. 코드표 구성을 확인하세요.');
      }
      if (st.type === 'code' && !/^[0-9]{3,6}$/.test(ans)) errors.push(n + ': 숫자 코드는 3~6자리여야 합니다(또는 이름 조합으로 고르세요).');
      if (st.type === 'word' && ans.length < 2) errors.push(n + ': 단어 답은 2자 이상이어야 합니다.');
      if (st.type === 'calc') {
        const v = evalExpression(st.expression);
        if (v === null) errors.push(n + ': 계산식을 확인하세요(숫자와 + - * / ( )만 가능).');
        else {
          if (Math.abs(v - Math.round(v)) > 1e-9) errors.push(n + ': 계산 결과가 정수가 아닙니다.');
          if (v < 0 || v > 999999) warnings.push(n + ': 계산 결과가 음수이거나 너무 큽니다.');
          if (clue && clue.replace(/\s+/g, '').includes(String(st.expression || '').replace(/\s+/g, '')) && clue.length < 30)
            warnings.push(n + ': 단서가 계산식뿐이면 너무 쉽거나 맥락이 없을 수 있습니다.');
        }
      }
      if (st.type === 'board') {
        const names = (st.names || []).map(x => clean(x, 20)).filter(Boolean);
        if (names.length < 3 || names.length > 10) errors.push(n + ': 코드판 이름은 3~10개여야 합니다(자동 생성은 10개).');
        if (new Set(names).size !== names.length) errors.push(n + ': 코드판 이름이 중복됩니다.');
        if (!/^[0-9]+$/.test(ans) || ans.length !== names.length) errors.push(n + ': 코드판 숫자는 이름 개수와 같은 자릿수여야 합니다.');
        else if (new Set(ans.split('')).size !== ans.length) errors.push(n + ': 코드판 숫자는 서로 달라야 합니다(타일 중복 불가).');
        if (st.boardAuto) {
          if (names.length !== 10) errors.push(n + ': 자동 생성 코드판은 이름이 정확히 10개여야 합니다. 이름을 채우고 코드표 자동 생성을 다시 눌러주세요.');
          else if (!Array.isArray(st.boardClues) || st.boardClues.length < 6 || st.boardClues.length > 8)
            errors.push(n + ': 자동 생성 클루가 없습니다. 코드표 자동 생성을 눌러주세요.');
          else if (!st.boardClues.every(c => isValidCompactClue(c, names.length)))
            errors.push(n + ': 자동 생성 클루 형식이 올바르지 않습니다. 코드표 자동 생성을 다시 눌러주세요.');
          else {
            let unique = false, satisfied = false;
            try {
              unique = CB.countSolutions(st.boardClues, 2) === 1;
              const placement = {}; names.forEach((name, i) => placement[name] = Number(ans[i]));
              satisfied = CB.expandClues(names, st.boardClues).every(c => CB.clueSatisfied(c, placement));
            } catch (e) { unique = false; }
            if (!unique || !satisfied)
              errors.push(n + ': 클루만으로 정답 배치가 하나로 정해지지 않습니다. 코드표 자동 생성을 다시 눌러주세요.');
          }
        } else {
          warnings.push(n + ': 수동 코드판은 유일해가 보장되지 않습니다. 이름 10개로 자동 생성을 쓰면 클루만으로 배치가 하나로 정해집니다.');
        }
      }
      if (st.type === 'choice') {
        const opts = (st.choices || []).map(x => clean(x, 60)).filter(Boolean);
        if (opts.length < 2 || opts.length > 5) errors.push(n + ': 선택지는 2~5개여야 합니다.');
        if (new Set(opts).size !== opts.length) errors.push(n + ': 선택지가 중복됩니다.');
        const ci = Number(st.correctIndex);
        if (!Number.isInteger(ci) || ci < 0 || ci >= opts.length) errors.push(n + ': 정답 선택지를 고르세요.');
      }
      if (st.type === 'hidden') {
        if (!TOOLS[st.tool]) errors.push(n + ': 숨은 단서를 여는 도구를 고르세요(돋보기/UV 램프/드라이버).');
        const hiddenClue = clean(st.hiddenClue, 600);
        if (!hiddenClue) errors.push(n + ': 도구로 공개할 숨은 단서가 비어 있습니다.');
        else if (hiddenClue.length < 10) warnings.push(n + ': 숨은 단서가 너무 짧아 코드로 이어지기 어려울 수 있습니다.');
        if (!/^[0-9]{3,6}$/.test(ans)) errors.push(n + ': 숨은 단서 뒤 숫자 코드는 3~6자리여야 합니다(또는 이름 조합으로 고르세요).');
        if (ans && hiddenClue && normalizeAnswer(st.type, hiddenClue).includes(ans))
          warnings.push(n + ': 숨은 단서 안에 정답 코드가 그대로 들어 있습니다. 추리 한 단계를 더해 보세요.');
      }
      if (ans && clue && (st.type === 'code' || st.type === 'word' || st.type === 'board' || st.type === 'hidden') &&
          normalizeAnswer(st.type, clue).includes(ans))
        warnings.push(n + ': 단서 안에 정답이 그대로 들어 있습니다.');
      if (i < stages.length - 1 && (!clean(st.rewardTitle, 40) || !clean(st.rewardBody, 400)))
        warnings.push(n + ': 이 단계를 열면 다음 단계에 쓸 아이템/클루(보상)를 넣어보세요. 단계가 이어지는 느낌이 생깁니다.');
      if (!clean(st.hint, 300)) warnings.push(n + ': 힌트가 없으면 막힌 플레이어가 포기할 수 있습니다.');
    });
    return { errors, warnings, ok: errors.length === 0 };
  }

  /* 초안 → 공유용 게임(정답 해시만). 링크 길이를 줄이려고 짧은 키를 쓴다. */
  function draftToGame(draft) {
    return {
      v: 1,
      t: clean(draft.title, 60),
      i: clean(draft.intro, 400),
      m: Number(draft.minutes) || 15,
      ib: draft.introBg, eb: draft.endingBg,
      /* 게임 전체 코드표: 이름과 클루만 링크에 넣고 정답 배치는 넣지 않는다.
         플레이어는 처음 한 번 클루로 조합해 코드표를 확정한다. */
      ct: draft.codeTable ? {
        names: draft.codeTable.names.map(x => clean(x, 20)),
        bc: (draft.codeTable.clues || []).map(c => [...c]),
      } : undefined,
      s: (draft.stages || []).map(st => {
        const salt = makeSalt();
        const out = {
          b: st.bg, l: clean(st.lock, 30) || '자물쇠', y: st.type,
          c: clean(st.clue, 600), h: clean(st.hint, 300),
          a: hashAnswer(stageAnswer(st, draft), salt), k: salt,
          n: stageAnswer(st, draft).length,
        };
        if (st.type === 'calc') out.e = clean(st.expression, 60);
        if (st.type === 'board') {
          out.names = (st.names || []).map(x => clean(x, 20)).filter(Boolean);
          /* 자동 생성 클루는 압축 배열로 링크에 넣는다. 정답 배치는 해시로만 들어간다. */
          if (st.boardAuto && Array.isArray(st.boardClues)) out.bc = st.boardClues.map(c => [...c]);
        }
        if (st.type === 'choice') out.opts = (st.choices || []).map(x => clean(x, 60)).filter(Boolean);
        if (st.type === 'hidden') { out.tool = st.tool; out.hiddenClue = clean(st.hiddenClue, 600); }
        /* 단계 보상: 이 자물쇠를 열면 얻어 다음 단계에서 쓰는 아이템/클루(평문) */
        if (clean(st.rewardTitle, 40) || clean(st.rewardBody, 400))
          out.r = { t: clean(st.rewardTitle, 40) || '아이템', b: clean(st.rewardBody, 400) };
        return out;
      }),
    };
  }
  function checkAnswer(stage, input) {
    const norm = stage.y === 'choice' ? String(input) : normalizeAnswer(stage.y, input);
    return hashAnswer(norm, stage.k) === stage.a;
  }
  /* hidden 틀 도구 판정(코어). 맞는 도구일 때만 숨은 단서를 돌려준다.
     틀린 도구 결과에는 숨은 단서를 담지 않는다. 시간 페널티는 두지 않는다. */
  function revealHidden(stage, toolId) {
    if (!stage || stage.y !== 'hidden') return { ok: false, message: '이 단계에는 숨은 단서가 없습니다.' };
    if (!TOOLS[toolId]) return { ok: false, message: '알 수 없는 도구입니다. 돋보기, UV 램프, 드라이버 중 하나를 고르세요.' };
    if (toolId !== stage.tool)
      return { ok: false, message: TOOLS[toolId].title + '로는 아무것도 드러나지 않는다. 단서를 다시 보고 다른 도구를 써 보자.' };
    return { ok: true, tool: toolId, hiddenClue: stage.hiddenClue,
      message: TOOLS[toolId].title + '로 숨은 단서를 찾았다!' };
  }

  function utf8ToBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function base64UrlToUtf8(s) {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function encodeGame(game) { return 'g1.' + utf8ToBase64Url(JSON.stringify(game)); }
  function decodeGame(token) {
    if (!token || typeof token !== 'string' || !token.startsWith('g1.')) throw new Error('게임 링크 형식이 아닙니다.');
    const game = JSON.parse(base64UrlToUtf8(token.slice(3)));
    if (!game || game.v !== 1 || !Array.isArray(game.s) || !game.s.length) throw new Error('게임 데이터가 올바르지 않습니다.');
    game.s.forEach(st => {
      if (!BG_IDS.has(st.b) || !PUZZLE_TYPES[st.y] || typeof st.a !== 'string' || typeof st.k !== 'string')
        throw new Error('게임 데이터가 올바르지 않습니다.');
      /* hidden은 나중에 추가된 틀이라 기존 g1 링크에는 없다. 있을 때만 검사한다. */
      if (st.y === 'hidden' && (!TOOLS[st.tool] || !clean(st.hiddenClue, 600)))
        throw new Error('게임 데이터가 올바르지 않습니다.');
      if (st.y === 'board') {
        const names = Array.isArray(st.names) ? st.names.map(x => clean(x, 20)).filter(Boolean) : [];
        if (names.length < 3 || names.length > 10 || new Set(names).size !== names.length || st.n !== names.length)
          throw new Error('게임 데이터가 올바르지 않습니다.');
        st.names = names;
        /* bc(자동 생성 클루)는 나중에 추가된 필드라 기존 g1 링크에는 없다. 있을 때만 검사한다. */
        if (st.bc !== undefined &&
            (!Array.isArray(st.bc) || st.bc.length < 6 || st.bc.length > 8 ||
             !st.bc.every(c => isValidCompactClue(c, names.length))))
          throw new Error('게임 데이터가 올바르지 않습니다.');
      }
    });
    /* ct(게임 전체 코드표)와 단계 보상 r은 나중에 추가된 필드라 기존 g1 링크에는 없다. 있을 때만 검사한다. */
    if (game.ct !== undefined) {
      const names = game.ct && Array.isArray(game.ct.names) ? game.ct.names.map(x => clean(x, 20)).filter(Boolean) : [];
      if (names.length !== 10 || new Set(names).size !== 10 ||
          !Array.isArray(game.ct.bc) || game.ct.bc.length < 6 || game.ct.bc.length > 8 ||
          !game.ct.bc.every(c => isValidCompactClue(c, 10)))
        throw new Error('게임 데이터가 올바르지 않습니다.');
      game.ct.names = names;
    }
    game.s.forEach(st => {
      if (st.r !== undefined && (!st.r || typeof st.r.t !== 'string' || typeof st.r.b !== 'string'))
        throw new Error('게임 데이터가 올바르지 않습니다.');
    });
    if (!BG_IDS.has(game.ib)) game.ib = 'room-locker';
    if (!BG_IDS.has(game.eb)) game.eb = 'room-dugout';
    game.m = Math.min(60, Math.max(3, Number(game.m) || 15));
    return game;
  }
  function shareUrl(baseUrl, draft) {
    const token = encodeGame(draftToGame(draft));
    return { url: baseUrl + '#g=' + token, token, length: token.length, tooLong: token.length > MAX_LINK_CHARS };
  }


  /* 압축 클루 한 장의 형식 검사. 종류별 인자 개수와 이름 인덱스 범위를 본다. */
  function isValidCompactClue(c, nameCount) {
    if (!Array.isArray(c) || !c.every(x => Number.isInteger(x))) return false;
    const idx = i => i >= 0 && i < nameCount;
    switch (c[0]) {
      case 0: case 10: return c.length === 3 && idx(c[1]) && (c[2] === 0 || c[2] === 1);
      case 1: return c.length === 4 && idx(c[1]) && c[2] >= 0 && c[3] <= 9 && c[2] <= c[3];
      case 2: case 3: return c.length === 3 && idx(c[1]) && idx(c[2]) && c[1] !== c[2];
      case 4: case 5: case 9: return c.length === 4 && idx(c[1]) && idx(c[2]) && c[1] !== c[2] && c[3] >= -9 && c[3] <= 18;
      case 6: case 11: case 12: return c.length === 4 && [c[1], c[2], c[3]].every(idx) && new Set([c[1], c[2], c[3]]).size === 3;
      case 7: return c.length === 5 && [c[1], c[2], c[3]].every(idx) && new Set([c[1], c[2], c[3]]).size === 3 && c[4] >= 0 && c[4] <= 24;
      case 8: return c.length === 3 && c[1] >= 0 && c[1] <= 9 && (c[2] === 0 || c[2] === 1);
    }
    return false;
  }

  /* 코드판 자동 생성: 이름 10개(없거나 모자라면 기본 실제 선수/구단)로
     정답 배치와 유일해 보장 클루 6~8장을 만들어 단계에 채운다.
     opts.solution을 주면 그 정답 배치를 고정하고 클루만 새로 뽑는다
     (만드는 사람이 정답 배치를 직접 바꾼 경우). */
  function autoBoardStage(stage, opts) {
    if (!CB) throw new Error('코드판 생성 모듈이 로드되지 않았습니다.');
    const o = opts || {};
    const given = (stage.names || []).map(x => clean(x, 20)).filter(Boolean);
    const names = given.length === 10 && new Set(given).size === 10 ? given : [...CB.DEFAULT_BOARD_NAMES];
    const board = CB.generateBoard({ names, solution: o.solution });
    stage.names = board.names;
    stage.answer = board.answer;
    stage.boardClues = board.compact;
    stage.boardAuto = true;
    if (!clean(stage.clue, 600)) stage.clue = AUTO_BOARD_CLUE;
    return board;
  }
  /* 현재 이름·정답 배치를 유지하고 클루만 다시 뽑는다. */
  function regenerateBoardClues(stage) {
    return autoBoardStage(stage, { solution: stage.answer });
  }
  /* 자동 생성 클루를 현재 이름으로 읽은 문장 목록(미리보기 표시용). */
  function boardClueTexts(stage) {
    if (!stage || !Array.isArray(stage.boardClues)) return [];
    const names = (stage.names || []).map(x => clean(x, 20)).filter(Boolean);
    if (names.length !== 10) return [];
    return CB.expandClues(names, stage.boardClues).map(c => c.text);
  }

  /* 게임 전체 코드표 자동 생성: 선택한 이름 10개로 정답 배치+유일해 클루를 만든다.
     opts.solution을 주면 배치를 고정하고 클루만 다시 뽑는다. */
  function autoCodeTable(draft, opts) {
    if (!CB) throw new Error('코드판 생성 모듈이 로드되지 않았습니다.');
    const o = opts || {};
    const given = ((draft.codeTable && draft.codeTable.names) || []).map(x => clean(x, 20)).filter(Boolean);
    const names = given.length === 10 && new Set(given).size === 10 ? given : [...CB.DEFAULT_BOARD_NAMES];
    const board = CB.generateBoard({ names, solution: o.solution });
    draft.codeTable = { names: board.names, answer: board.answer, clues: board.compact };
    return board;
  }
  function regenerateCodeTableClues(draft) {
    return autoCodeTable(draft, { solution: draft.codeTable && draft.codeTable.answer });
  }
  function codeTableClueTexts(draft) {
    const ct = draft && draft.codeTable;
    if (!ct || !Array.isArray(ct.names) || ct.names.length !== 10 || !Array.isArray(ct.clues)) return [];
    return CB.expandClues(ct.names, ct.clues).map(c => c.text);
  }

  function defaultDraft() {
    return {
      title: '우리 방 탈출', intro: '경기 종료 후, 문이 잠겼다. 단서를 모아 탈출하자.', minutes: 15,
      introBg: 'room-locker', endingBg: 'room-dugout',
      codeTable: JSON.parse(JSON.stringify(EXAMPLE_CODE_TABLE)),
      stages: [
        { bg: 'room-safe', lock: '금고', type: 'calc', clue: '트로피 선반 메모: 우승 횟수 6, 준우승 4, 그리고 첫 우승 연도의 끝자리 2를 더하면 금고 번호다.', hint: '6 + 4 + 2를 계산해 보세요.', expression: '6+4+2', answer: '', rewardTitle: '황동 열쇠와 메모', rewardBody: '금고 안에 작은 황동 열쇠와 메모가 있다. 메모: 서랍 코드는 기록 카드 세 장의 숫자를 오래된 기록부터 순서대로 누른 것이다.' },
        { bg: 'room-archive', lock: '서랍', type: 'code', clue: '기록 카드 세 장에 각각 3, 8, 0이 적혀 있다. 오래된 기록부터 순서대로 눌러라.', hint: '카드에 적힌 숫자를 순서대로 입력하세요.', answer: '380', rewardTitle: '드라이버', rewardBody: '서랍 바닥에 드라이버가 있다. 장비함 패널 나사를 돌릴 수 있겠다.' },
        { bg: 'room-equipment', lock: '장비함', type: 'hidden', clue: '장비함 안쪽 패널에 작은 나사가 네 개 보인다. 알맞은 도구로 패널을 열면 숨은 메모가 있을 것 같다.', hint: '나사를 돌릴 수 있는 도구를 골라 보세요.', tool: 'driver', hiddenClue: '패널 뒤 메모: 삼성 2점, 롯데 7점, NC 4점. 세 팀의 점수를 순서대로 눌러라.', answer: '274', rewardTitle: '출구 포스터 조각', rewardBody: '장비함 안쪽에 포스터 조각이 붙어 있다. 빈칸에 들어갈 두 글자는 경기를 끝내는 말이다.' },
        { bg: 'room-corridor', lock: '출구 도어락', type: 'word', clue: '복도 포스터의 빈칸: "마지막 아웃을 잡으면 ___ 종료". 두 글자 단어를 입력하라.', hint: '야구 경기를 끝내는 말을 떠올리세요.', answer: '경기', rewardTitle: '우승 기념 배지', rewardBody: '문이 열리고 복도 불빛이 쏟아진다.' },
      ],
    };
  }

  return { BACKGROUNDS, PUZZLE_TYPES, TOOLS, MAX_STAGES, MAX_LINK_CHARS, AUTO_BOARD_CLUE, NAME_POOL, EXAMPLE_CODE_TABLE,
    DEFAULT_BOARD_NAMES: CB ? CB.DEFAULT_BOARD_NAMES : [], CodeBoard: CB,
    bgUrl, normalizeAnswer, hashAnswer, evalExpression, stageAnswer, validateDraft, draftToGame,
    checkAnswer, revealHidden, encodeGame, decodeGame, shareUrl, defaultDraft,
    autoBoardStage, regenerateBoardClues, boardClueTexts, isValidCompactClue,
    autoCodeTable, regenerateCodeTableClues, codeTableClueTexts, codeTableMap, namesToCode };
});
