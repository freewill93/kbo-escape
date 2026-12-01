'use strict';
/**
 * v2core.cjs — KBO 방탈출 v2 플레이어의 순수 게임 로직.
 * DOM이 없어 node에서 그대로 테스트할 수 있다. 브라우저에서는 window.V2CORE로 노출된다.
 *
 * 규칙(v2 기획서 + 사용자 확정):
 * - 한 방 = 4단계 자물쇠. 단계 N의 정답 결정 소품은 구역 N에만 있다.
 *   자물쇠 N-1을 열면 구역 N이 열린다(순차 개방).
 * - 단계마다 힌트 3단. 힌트는 순서대로만 공개된다.
 * - 오답 attemptLimit(기본 5)회 누적 시 60초 입력 잠금 + 힌트 1단 자동 공개.
 *   잠금이 풀리면 누적 오답은 0부터 다시 센다.
 * - 모든 정답은 방 코드표(항목 이름 → 3자리 숫자)를 거친다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.V2CORE = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULT_LOCK_MS = 60000;

  const VERIFICATION_LABELS = {
    corroborated: '교차 확인됨',
    partial: '일부 확인됨',
    single_source: '한 출처만 확인됨',
  };

  function attemptLimitOf(room) {
    const n = room && room.attemptLimit;
    return Number.isInteger(n) && n >= 1 ? n : 5;
  }
  function lockMsOf(room) {
    const n = room && room.lockMs;
    return Number.isInteger(n) && n >= 1000 ? n : DEFAULT_LOCK_MS;
  }

  /** 방 하나로 게임 상태를 만든다. now는 ms 타임스탬프(테스트용 주입). */
  function createGame(room) {
    if (!room || !Array.isArray(room.stages) || room.stages.length < 1) {
      throw new Error('방 데이터가 올바르지 않다(stages 필요)');
    }
    const count = room.stages.length;
    return {
      room,
      current: 0,               // 지금 풀고 있는 단계 인덱스(0-base)
      zonesOpen: 1,             // 구역 1..zonesOpen이 보인다
      solved: new Array(count).fill(false),
      escaped: false,
      attempts: new Array(count).fill(0),   // 현재 연속 오답 수
      lockedUntil: new Array(count).fill(0),// 이 시각 전까지 입력 잠금
      hints: new Array(count).fill(0),      // 공개된 힌트 단 수(0..3)
      wrongTotal: 0,
    };
  }

  /**
   * 지금 보이는 소품 목록. 모든 단계의 props를 합치되 id 중복(코드표 등)은 하나만,
   * zone이 zonesOpen 이하인 것만. zone → 단계 순으로 정렬한다.
   */
  function visibleProps(game) {
    const seen = new Set();
    const out = [];
    for (const stage of game.room.stages) {
      for (const p of stage.props || []) {
        if (!p || seen.has(p.id)) continue;
        if (typeof p.zone === 'number' && p.zone <= game.zonesOpen) {
          seen.add(p.id);
          out.push(p);
        }
      }
    }
    out.sort((a, b) => (a.zone - b.zone) || String(a.id).localeCompare(String(b.id)));
    return out;
  }

  /** 현재 단계(0-base 인덱스)의 stage 객체. */
  function currentStage(game) {
    return game.room.stages[game.current];
  }

  /**
   * 정답 제출. code는 문자열(앞뒤 공백 무시).
   * 반환: { result: 'correct'|'wrong'|'locked'|'escaped', ... }
   */
  function submitAnswer(game, code, now) {
    if (game.escaped) return { result: 'escaped' };
    const i = game.current;
    const stage = game.room.stages[i];
    const t = typeof now === 'number' ? now : Date.now();
    if (t < game.lockedUntil[i]) {
      return { result: 'locked', remainingMs: game.lockedUntil[i] - t };
    }
    const normalized = String(code == null ? '' : code).trim();
    if (normalized === stage.answer) {
      game.solved[i] = true;
      game.attempts[i] = 0;
      if (i === game.room.stages.length - 1) {
        game.escaped = true;
        return { result: 'correct', stage: i + 1, escaped: true };
      }
      game.current = i + 1;
      game.zonesOpen = Math.max(game.zonesOpen, i + 2); // 자물쇠를 열면 다음 구역이 열린다
      return { result: 'correct', stage: i + 1, nextStage: i + 2, zonesOpen: game.zonesOpen };
    }
    game.attempts[i] += 1;
    game.wrongTotal += 1;
    const limit = attemptLimitOf(game.room);
    if (game.attempts[i] >= limit) {
      game.attempts[i] = 0;
      game.lockedUntil[i] = t + lockMsOf(game.room);
      const autoHint = game.hints[i] < 1;
      game.hints[i] = Math.max(game.hints[i], 1); // 5회 오답: 힌트 1단 자동 공개
      return {
        result: 'locked',
        lockedMs: lockMsOf(game.room),
        remainingMs: lockMsOf(game.room),
        autoHint,
        attemptsReset: true,
      };
    }
    return { result: 'wrong', attemptsLeft: limit - game.attempts[i] };
  }

  /** 힌트를 한 단 더 연다(최대 3단, 순서대로만). 더 열 것이 없으면 null. */
  function requestHint(game, stageIdx) {
    const i = stageIdx == null ? game.current : stageIdx;
    const stage = game.room.stages[i];
    if (!stage || !Array.isArray(stage.hints)) return null;
    if (game.hints[i] >= stage.hints.length) return null;
    game.hints[i] += 1;
    const h = stage.hints[game.hints[i] - 1];
    return { tier: game.hints[i], text: h ? h.text : '' };
  }

  /** 단계 진행 상황 요약(화면 표시용). */
  function stageStatus(game, now) {
    const t = typeof now === 'number' ? now : Date.now();
    const limit = attemptLimitOf(game.room);
    return game.room.stages.map((s, i) => ({
      n: s.n,
      unlock: s.unlock,
      title: s.title,
      typeId: s.typeId,
      active: i === game.current && !game.escaped,
      solved: game.solved[i],
      locked: t < game.lockedUntil[i],
      remainingMs: Math.max(0, game.lockedUntil[i] - t),
      attempts: game.attempts[i],
      attemptsLeft: limit - game.attempts[i],
      hintsRevealed: game.hints[i],
      hintsTotal: (s.hints || []).length,
    }));
  }

  /** 출처 상태 표시용: 각 단계가 사용한 사실의 검증 등급과 출처 url. */
  function factsStatus(game, stageIdx) {
    const i = stageIdx == null ? game.current : stageIdx;
    const stage = game.room.stages[i];
    if (!stage) return [];
    return (stage.factsUsed || []).map((f) => ({
      id: f.id,
      verification: f.verification,
      label: VERIFICATION_LABELS[f.verification] || f.verification,
      source: f.source,
    }));
  }

  return {
    DEFAULT_LOCK_MS,
    VERIFICATION_LABELS,
    createGame,
    visibleProps,
    currentStage,
    submitAnswer,
    requestHint,
    stageStatus,
    factsStatus,
    attemptLimitOf,
    lockMsOf,
  };
});
