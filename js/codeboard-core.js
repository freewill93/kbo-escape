'use strict';
/* 이름-숫자 코드판 논리 퍼즐 공유 코어.
   본 게임 서버(server.js)와 게임 만들기 빌더(builder-core.js)가 함께 쓴다.
   이름 10개에 숫자 타일 0~9를 배치하는 판을 만들고,
   클루 6~8장을 전부 만족하는 배치가 정확히 하나(유일해)일 때만 채택한다.
   어느 클루도 이름 하나의 숫자를 직접 말하지 않는다.
   rng는 0 이상 n 미만 정수를 주는 함수로 주입할 수 있다(서버 시드 재현용).
   categories를 주면 '숫자 타일은 선수/팀/구단 역사 항목 옆에 있다' 분류 클루도 섞고,
   주지 않으면(빌더에서 이름을 바꿀 수 있는 경우) 분류 클루는 만들지 않는다. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KboCodeBoard = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULT_PLAYER_NAMES = ['박철순', '김영신', '김유동', '정수빈', '오재일', '김동주'];
  const DEFAULT_TEAM_NAMES = ['삼성', '롯데', 'NC', '키움'];
  const DEFAULT_BOARD_NAMES = [...DEFAULT_PLAYER_NAMES, ...DEFAULT_TEAM_NAMES];

  /* 클루 내부 표현(숫자 배열): [종류, ...인자]
     0 홀짝(a,v) · 1 범위(a,lo,hi) · 2 대소(a>b) · 3 이웃(|a-b|=1)
     4 차이(a-b=v) · 5 합(a+b=v) · 6 순서(a<b<c) · 7 세 합(a+b+c=v)
     8 숫자 주인 분류(숫자 v는 선수0/팀1/구단 역사2) · 9 홀짝 같음(a,b,v) · 10 3의 배수(a,v)
     11 셋 중 최대(a) · 12 셋 중 최소(a) */
  const CLUE_KIND_NAME = ['parity', 'range', 'compare', 'adjacent', 'diff', 'sum', 'order3', 'sum3',
    'catDigit', 'sameParity', 'mult3', 'maxOf3', 'minOf3'];
  const CLUE_KIND_CAP = { 0: 2, 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 1, 8: 2, 9: 1, 10: 1, 11: 1, 12: 1 };

  const hasBatchim = w => {
    const c = w.charCodeAt(w.length - 1);
    return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
  };
  const waGwa = w => w + (hasBatchim(w) ? '과' : '와');

  function makeTools(rng) {
    const rnd = typeof rng === 'function' ? rng : n => Math.floor(Math.random() * n);
    const shuffle = a => {
      a = [...a];
      for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
      return a;
    };
    return { rnd, shuffle };
  }

  function clueVars(c) {
    if (c[0] === 0 || c[0] === 1 || c[0] === 10) return [c[1]];
    if (c[0] === 8) return [];
    if (c[0] === 6 || c[0] === 7 || c[0] === 11 || c[0] === 12) return [c[1], c[2], c[3]];
    return [c[1], c[2]];
  }

  /* 클루 집합의 해(0~9 순열 배치) 개수를 cap까지 센다. 유일해 검증용.
     categories: 이름 인덱스별 'player'|'team'|'history' 배열(분류 클루가 있을 때만 필요). */
  function countSolutions(clues, cap, categories) {
    const limit = cap || 2;
    const val = new Int8Array(10).fill(-1);
    const owner = new Int8Array(10).fill(-1);
    let usedMask = 0, count = 0;
    const domains = new Array(10).fill(0x3ff);
    for (const c of clues) {
      if (c[0] === 0) { let m = 0; for (let d = 0; d < 10; d++) if (d % 2 === c[2]) m |= 1 << d; domains[c[1]] &= m; }
      if (c[0] === 1) { let m = 0; for (let d = c[2]; d <= c[3]; d++) m |= 1 << d; domains[c[1]] &= m; }
      if (c[0] === 10) { let m = 0; for (let d = 0; d < 10; d++) if ((d % 3 === 0) === !!c[2]) m |= 1 << d; domains[c[1]] &= m; }
      if (c[0] === 8) {
        if (!categories) throw new Error('분류 클루 검증에는 이름 분류가 필요합니다.');
        const want = ['player', 'team', 'history'][c[2]];
        for (let i = 0; i < 10; i++)
          if (categories[i] !== want) domains[i] &= ~(1 << c[1]);
      }
    }
    const byVar = Array.from({ length: 10 }, () => []);
    const catClues = [];
    for (const c of clues) {
      if (c[0] === 8) { catClues.push(c); continue; }
      for (const v of new Set(clueVars(c))) byVar[v].push(c);
    }
    function ok(c) {
      const A = val[c[1]], B = val[c[2]], C = val[c[3]];
      switch (c[0]) {
        case 0: case 1: case 10: return true; // 도메인으로 강제됨
        case 2: return A < 0 || B < 0 || A > B;
        case 3: return A < 0 || B < 0 || Math.abs(A - B) === 1;
        case 4: return A < 0 || B < 0 || A - B === c[3];
        case 5: return A < 0 || B < 0 || A + B === c[3];
        case 6: return A < 0 || B < 0 || C < 0 || (A < B && B < C);
        case 7: return A < 0 || B < 0 || C < 0 || A + B + C === c[4];
        case 9: return A < 0 || B < 0 || (A % 2 === B % 2) === !!c[3];
        case 11: return A < 0 || B < 0 || C < 0 || (A > B && A > C);
        case 12: return A < 0 || B < 0 || C < 0 || (A < B && A < C);
      }
      return true;
    }
    const order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].sort((x, y) => byVar[y].length - byVar[x].length);
    function bt(pos) {
      if (count >= limit) return;
      if (pos === 10) { count++; return; }
      const i = order[pos];
      let avail = domains[i] & ~usedMask;
      while (avail) {
        const bit = avail & -avail; avail ^= bit;
        const d = 31 - Math.clz32(bit);
        val[i] = d; owner[d] = i; usedMask |= bit;
        let good = true;
        for (const c of byVar[i]) if (!ok(c)) { good = false; break; }
        if (good) for (const c of catClues) {
          const o = owner[c[1]];
          if (o >= 0 && categories[o] !== ['player', 'team', 'history'][c[2]]) { good = false; break; }
        }
        if (good) bt(pos + 1);
        val[i] = -1; owner[d] = -1; usedMask ^= bit;
        if (count >= limit) return;
      }
    }
    bt(0);
    return count;
  }

  /* 정답 배치(sol: 이름 인덱스 -> 숫자)에 대해 참인 클루 후보 풀을 만든다. */
  function genCluePool(sol, categories, tools) {
    const { shuffle } = tools;
    const pool = [];
    for (let i = 0; i < 10; i++) {
      pool.push([0, i, sol[i] % 2]);
      const d = sol[i];
      pool.push([1, i, d <= 2 ? 0 : d >= 7 ? 7 : 3, d <= 2 ? 2 : d >= 7 ? 9 : 6]);
      pool.push([10, i, sol[i] % 3 === 0 ? 1 : 0]);
    }
    const pairs = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
      .flatMap(a => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(b => b !== a).map(b => [a, b])));
    const seen = {};
    const add = (key, clue, limit) => { seen[key] = (seen[key] || 0) + 1; if (seen[key] <= limit) pool.push(clue); };
    for (const [a, b] of pairs) {
      const d = sol[a] - sol[b];
      if (d > 0) add('cmp', [2, a, b], 30);
      if (Math.abs(d) === 1) add('adj', [3, a, b], 18);
      if (d >= 2 && d <= 6) add('diff', [4, a, b, d], 30);
      add('sum', [5, a, b, sol[a] + sol[b]], 30);
      add('sp', [9, a, b, sol[a] % 2 === sol[b] % 2 ? 1 : 0], 16);
    }
    for (let t = 0; t < 60; t++) {
      const [a, b, c] = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).slice(0, 3).sort((x, y) => sol[x] - sol[y]);
      pool.push([6, a, b, c]);
      pool.push([7, a, b, c, sol[a] + sol[b] + sol[c]]);
      pool.push([11, c, a, b]);
      pool.push([12, a, b, c]);
    }
    if (categories) for (let d = 0; d < 10; d++)
      pool.push([8, d, ['player', 'team', 'history'].indexOf(categories[sol.indexOf(d)])]);
    return pool;
  }

  /* 해를 가장 많이 줄이는 클루를 종류 균형을 지키며 탐욕 선택한다. */
  function pickCluesGreedy(pool, categories) {
    const chosen = [], kindCount = {};
    let cur = 3628800;
    while (chosen.length < 8) {
      const byKind = {};
      for (const c of pool) {
        if (chosen.includes(c) || (kindCount[c[0]] || 0) >= CLUE_KIND_CAP[c[0]]) continue;
        (byKind[c[0]] = byKind[c[0]] || []);
        if (byKind[c[0]].length < 6) byKind[c[0]].push(c);
      }
      let best = null, bestScore = Infinity, bestCnt = Infinity;
      for (const c of Object.values(byKind).flat()) {
        const cnt = countSolutions([...chosen, c], Math.min(cur, 30000), categories);
        const score = Math.log2(cnt + 1) + (kindCount[c[0]] || 0) * 1.2;
        if (score < bestScore) { bestScore = score; best = c; bestCnt = cnt; }
      }
      if (!best) break;
      chosen.push(best);
      kindCount[best[0]] = (kindCount[best[0]] || 0) + 1;
      cur = bestCnt;
      if (cur === 1 && chosen.length >= 6) break;
    }
    return chosen;
  }

  /* 종류 상한을 풀고 강한 클루 위주로 무작위 조합해 유일해를 찾는 예비 경로. */
  function pickCluesRandom(pool, categories, tools) {
    const { rnd } = tools;
    const weight = { 0: 2, 1: 2, 2: 3, 3: 4, 4: 6, 5: 6, 6: 5, 7: 6, 8: 3, 9: 2, 10: 1, 11: 3, 12: 3 };
    const bag = [];
    pool.forEach(c => { for (let i = 0; i < weight[c[0]]; i++) bag.push(c); });
    for (let t = 0; t < 3000; t++) {
      const k = 7 + (t % 2);
      const chosen = [], seenKeys = new Set();
      while (chosen.length < k) {
        const c = bag[rnd(bag.length)], key = c.join(',');
        if (seenKeys.has(key)) continue;
        seenKeys.add(key); chosen.push(c);
      }
      if (countSolutions(chosen, 2, categories) === 1) return chosen;
    }
    return null;
  }

  const parityText = (name, odd) => `${name}의 숫자는 ${odd ? '홀수' : '짝수'}다.`;
  const comparisonText = (a, b, difference) => `${a}의 숫자는 ${b}의 숫자보다 ${difference === undefined ? '' : `${difference}만큼 `}더 크다.`;

  /* 플레이 중인 저장 세션에도 같은 문구를 보여 주되, 클루 관계는 바꾸지 않는다. */
  function clarifyClue(clue) {
    switch (clue.kind) {
      case 'parity': return { ...clue, text: parityText(clue.a, clue.v) };
      case 'compare': return { ...clue, text: comparisonText(clue.a, clue.b) };
      case 'diff': return { ...clue, text: comparisonText(clue.a, clue.b, clue.v) };
      default: return clue;
    }
  }

  function clueText(c, names) {
    const N = i => names[i];
    const a = N(c[1]), b = N(c[2]), d = N(c[3]);
    switch (c[0]) {
      case 0: return parityText(a, c[2]);
      case 1: return `${a}의 숫자는 ${c[2]}~${c[3]} 사이다.`;
      case 2: return comparisonText(a, b);
      case 3: return `${waGwa(a)} ${b}의 숫자는 이웃해 있다. (차이가 1)`;
      case 4: return comparisonText(a, b, c[3]);
      case 5: return `${waGwa(a)} ${b}의 숫자를 더하면 ${c[3]}이다.`;
      case 6: return `작은 숫자부터 ${a}, ${b}, ${d} 순서다.`;
      case 7: return `${a}, ${b}, ${d} 세 숫자의 합은 ${c[4]}이다.`;
      case 8: return `숫자 ${c[1]} 타일은 ${['선수 이름', '팀 이름', '구단 역사 항목'][c[2]]} 옆에 있다.`;
      case 9: return `${waGwa(a)} ${b}의 숫자는 ${c[3] ? '둘 다 홀수이거나 둘 다 짝수다' : '하나는 홀수, 하나는 짝수다'}.`;
      case 10: return `${a}의 숫자는 3의 배수${c[2] ? '다' : '가 아니다'}.`;
      case 11: return `${a}, ${b}, ${d} 중 가장 큰 숫자는 ${a}의 것이다.`;
      case 12: return `${a}, ${b}, ${d} 중 가장 작은 숫자는 ${a}의 것이다.`;
    }
    return '';
  }

  /* 클라이언트용 클루 객체. 이름과 관계만 담고 정답 배치는 담지 않는다. */
  function publicClue(c, names) {
    const clue = { kind: CLUE_KIND_NAME[c[0]], text: clueText(c, names) };
    if (c[0] === 8) { clue.digit = c[1]; clue.cat = ['player', 'team', 'history'][c[2]]; return clue; }
    clue.a = names[c[1]];
    if ([2, 3, 4, 5, 9].includes(c[0])) clue.b = names[c[2]];
    if ([6, 7, 11, 12].includes(c[0])) { clue.b = names[c[2]]; clue.c = names[c[3]]; }
    if (c[0] === 0 || c[0] === 10) clue.v = c[2];
    if (c[0] === 1) { clue.lo = c[2]; clue.hi = c[3]; }
    if (c[0] === 4 || c[0] === 5 || c[0] === 9) clue.v = c[3];
    if (c[0] === 7) clue.v = c[4];
    return clue;
  }

  /* 압축 클루 목록(링크 저장용)을 플레이 화면용 객체 목록으로 편다. */
  function expandClues(names, compact) {
    return (compact || []).map(c => publicClue(c, names));
  }

  /* 현재 배치(이름 -> 숫자)에서 클루가 성립하는지. 관련된 이름이 다 놓였을 때만 판정한다. */
  function clueSatisfied(clue, placement, teamNames) {
    const teams = teamNames || DEFAULT_TEAM_NAMES;
    const teamSet = teams instanceof Set ? teams : new Set(teams);
    const A = placement[clue.a], B = placement[clue.b], C = placement[clue.c];
    const has = x => x !== undefined && x !== null;
    switch (clue.kind) {
      case 'parity': return has(A) && A % 2 === clue.v;
      case 'range': return has(A) && A >= clue.lo && A <= clue.hi;
      case 'mult3': return has(A) && (A % 3 === 0) === !!clue.v;
      case 'compare': return has(A) && has(B) && A > B;
      case 'adjacent': return has(A) && has(B) && Math.abs(A - B) === 1;
      case 'diff': return has(A) && has(B) && A - B === clue.v;
      case 'sum': return has(A) && has(B) && A + B === clue.v;
      case 'sameParity': return has(A) && has(B) && (A % 2 === B % 2) === !!clue.v;
      case 'order3': return has(A) && has(B) && has(C) && A < B && B < C;
      case 'sum3': return has(A) && has(B) && has(C) && A + B + C === clue.v;
      case 'maxOf3': return has(A) && has(B) && has(C) && A > B && A > C;
      case 'minOf3': return has(A) && has(B) && has(C) && A < B && A < C;
      case 'catDigit': {
        const owner = Object.keys(placement).find(n => placement[n] === clue.digit);
        return !!owner && teamSet.has(owner) === (clue.cat !== 'player');
      }
    }
    return false;
  }

  function normalizeNames(names) {
    const list = (names || []).map(x => String(x == null ? '' : x).trim()).filter(Boolean);
    if (list.length !== 10) throw new RangeError('코드판 자동 생성에는 이름이 정확히 10개 필요합니다.');
    if (new Set(list).size !== 10) throw new RangeError('코드판 이름이 중복됩니다.');
    return list;
  }
  function normalizeSolution(solution) {
    const arr = typeof solution === 'string'
      ? solution.replace(/[^0-9]/g, '').split('').map(Number)
      : (solution || []).map(Number);
    if (arr.length !== 10 || new Set(arr).size !== 10 || arr.some(d => !Number.isInteger(d) || d < 0 || d > 9))
      throw new RangeError('코드판 정답 배치는 0~9를 한 번씩 쓰는 10자리여야 합니다.');
    return arr;
  }

  /* 코드판 한 판 생성.
     opts.names: 이름 10개(기본값 실제 선수/구단)
     opts.solution: 정답 배치 고정(문자열 또는 배열). 없으면 무작위로 뽑는다.
     opts.categories: 이름별 'player'|'team'|'history'. 전부 있을 때만 분류 클루를 섞는다.
     opts.rng: 0 이상 n 미만 정수 난수 함수(서버 시드 재현용)
     반환: { names, answer, solution, clues(공개 객체), compact(압축 클루), solutionCount: 1 } */
  function generateBoard(opts) {
    const o = opts || {};
    const names = normalizeNames(o.names || DEFAULT_BOARD_NAMES);
    const tools = makeTools(o.rng);
    const sol = o.solution != null
      ? normalizeSolution(o.solution)
      : tools.shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const categories = Array.isArray(o.categories) && o.categories.length === 10 &&
      o.categories.every(c => ['player', 'team', 'history'].includes(c)) ? o.categories : null;
    for (let attempt = 0; attempt < 16; attempt++) {
      const pool = tools.shuffle(genCluePool(sol, categories, tools));
      const clues = attempt < 12
        ? pickCluesGreedy(pool, categories)
        : pickCluesRandom(pool, categories, tools);
      if (!clues || clues.length < 6 || clues.length > 8) continue;
      if (countSolutions(clues, 2, categories) !== 1) continue; // 유일해일 때만 채택
      return {
        names,
        answer: sol.join(''),
        solution: [...sol],
        compact: clues.map(c => [...c]),
        clues: clues.map(c => publicClue(c, names)),
        solutionCount: 1,
      };
    }
    /* 여기까지 오면 생성 실패다. 유일해가 보장되지 않은 판을 내보내지 않는다. */
    throw new Error('코드판 클루 생성 실패');
  }

  return {
    DEFAULT_BOARD_NAMES, DEFAULT_TEAM_NAMES, DEFAULT_PLAYER_NAMES, CLUE_KIND_NAME,
    generateBoard, countSolutions, clueText, clarifyClue, publicClue, expandClues, clueSatisfied,
    normalizeNames, normalizeSolution,
  };
});
