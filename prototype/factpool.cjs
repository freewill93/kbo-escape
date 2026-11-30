'use strict';
/**
 * factpool.cjs — KBO 사실 export JSON(facts_<team>.json, facts_kbo.json)을 읽어
 * 방 생성기(prototype/generator.cjs)가 쓸 후보 사실을 뽑아 주는 모듈.
 *
 * - allowedVerifications 옵션으로 허용 검증 등급을 좁힐 수 있다.
 *   기본 ["corroborated","partial","single_source"] (세 등급 모두 허용).
 *   어떤 사실을 썼는지는 각 방의 factsUsed(id, verification, source.url)에 그대로 기록된다.
 * - 팀 파일과 리그 파일(facts_kbo.json)에서 같은 id가 중복되면 팀 파일 쪽을 남긴다.
 * - forbiddenNumbers()는 사실에 등장하는 자연 수치(연도, 순위, 기록 값, 연도 끝자리 파생 값)를
 *   전부 모아 돌려준다. 방 코드표 값이 이 숫자들과 겹치지 않게 하는 데 쓴다.
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FACTS_DIR = process.env.KBO_FACTS_DIR || '/root/dev/playground/kbo-data/export';
const VERIFICATION_GRADES = ['corroborated', 'partial', 'single_source'];
const DEFAULT_ALLOWED_VERIFICATIONS = VERIFICATION_GRADES.slice();
const REQUIRED_FACT_FIELDS = ['id', 'kind', 'label', 'value', 'verification', 'source'];

function loadFactFile(factsDir, category) {
  const filePath = path.join(factsDir, `facts_${category}.json`);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`사실 파일을 읽을 수 없습니다: ${filePath} (${err.message})`);
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.facts)) {
    throw new Error(`사실 파일 형식이 올바르지 않습니다(facts 배열 없음): ${filePath}`);
  }
  const problems = [];
  raw.facts.forEach((f, i) => {
    if (!f || typeof f !== 'object') { problems.push(`fact #${i}: 객체가 아님`); return; }
    for (const field of REQUIRED_FACT_FIELDS) {
      if (f[field] === undefined) problems.push(`fact #${i}: 필드 "${field}" 없음`);
    }
    if (f.verification !== undefined && !VERIFICATION_GRADES.includes(f.verification)) {
      problems.push(`fact #${i}: 알 수 없는 verification "${f.verification}"`);
    }
    if (!f.source || typeof f.source.url !== 'string' || !f.source.url.trim()) {
      problems.push(`fact #${i}: source.url 없음`);
    }
  });
  if (problems.length) {
    throw new Error(`사실 파일 검증 실패: ${filePath}\n  ${problems.join('\n  ')}`);
  }
  return raw;
}

/** 허용 등급 목록 정규화. 알 수 없는 등급·빈 목록은 실패(fail closed). */
function normalizeGrades(allowedVerifications) {
  if (allowedVerifications == null) return DEFAULT_ALLOWED_VERIFICATIONS.slice();
  const list = Array.isArray(allowedVerifications) ? allowedVerifications : [allowedVerifications];
  const out = [];
  for (const grade of list) {
    if (!VERIFICATION_GRADES.includes(grade)) throw new Error(`알 수 없는 verification 등급: ${String(grade)}`);
    if (!out.includes(grade)) out.push(grade);
  }
  if (!out.length) throw new Error('허용 verification 등급 목록이 비어 있다');
  return out;
}

/**
 * 사실 풀을 만든다.
 * @param {object} opts
 * @param {string} opts.team 팀 코드(예: "doosan") → facts_<team>.json + facts_kbo.json
 * @param {string} [opts.factsDir] export 디렉터리 (기본 DEFAULT_FACTS_DIR)
 * @param {string[]} [opts.allowedVerifications] 허용 검증 등급. 기본은 세 등급 모두.
 */
function createFactPool({ team, factsDir = DEFAULT_FACTS_DIR, allowedVerifications } = {}) {
  if (!team || typeof team !== 'string') throw new Error('team이 필요합니다(예: "doosan")');
  const grades = normalizeGrades(allowedVerifications);

  const teamFile = loadFactFile(factsDir, team);
  const leagueFile = loadFactFile(factsDir, 'kbo');

  const seenIds = new Set();
  const merged = [];
  for (const f of teamFile.facts) { seenIds.add(f.id); merged.push(f); }
  for (const f of leagueFile.facts) {
    if (seenIds.has(f.id)) continue; // 팀 파일 우선
    seenIds.add(f.id);
    merged.push(f);
  }

  const facts = Object.freeze(
    merged
      .filter((f) => grades.includes(f.verification))
      .map((f) => Object.freeze({ ...f }))
  );
  if (!facts.length) {
    throw new Error(`허용된 verification 등급(${grades.join(', ')})에 해당하는 사실이 없습니다`);
  }

  // ── 조회 헬퍼 ──

  /** 사실이 존재하는 시즌(연도) 목록, 오름차순. */
  const seasons = () =>
    [...new Set(facts.map((f) => f.season).filter((s) => Number.isInteger(s)))].sort((a, b) => a - b);

  const factsOfSeason = (season) => facts.filter((f) => f.season === season);
  const factsOfKind = (kind) => facts.filter((f) => f.kind === kind);

  /**
   * 정규시즌 순위 사실을 시즌별로 정리해 돌려준다(같은 시즌이 여러 파일에 있으면 첫 행).
   * @returns {{season:number, rank:number, fact:object}[]} 시즌 오름차순
   */
  const standingsBySeason = ({ team: teamFilter } = {}) => {
    const firstBySeason = new Map();
    for (const f of facts) {
      if (f.kind !== 'standing' || !Number.isInteger(f.season)) continue;
      if (teamFilter && f.team !== teamFilter) continue;
      const rank = parseInt(String(f.value).trim(), 10);
      if (!Number.isInteger(rank)) continue;
      if (!firstBySeason.has(f.season)) firstBySeason.set(f.season, { season: f.season, rank, fact: f });
    }
    return [...firstBySeason.values()].sort((a, b) => a.season - b.season);
  };

  /** rng()=[0,1) 시드 난수로 조건에 맞는 사실 하나를 무작위로 고른다. 없으면 null. */
  const pickFact = (rng, pred = () => true) => {
    const idx = facts.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    for (const i of idx) if (pred(facts[i])) return facts[i];
    return null;
  };

  /**
   * 사실에 등장하는 자연 수치 전부(연도·순위·기록 값·연도 끝자리 파생 값).
   * 예: 1982 → {1982, 82, 982}, 슬로건 "247 ..." → 247, 타율 0.349 → 349, 순위 9 → 9.
   * 방 코드표 값이 실제 팬 지식 숫자와 겹치지 않게 하는 데 쓴다.
   */
  const forbiddenNumbers = () => {
    const set = new Set();
    const addInt = (n) => { if (Number.isFinite(n)) set.add(Math.trunc(n)); };
    for (const f of facts) {
      if (Number.isInteger(f.season)) { addInt(f.season); addInt(f.season % 100); addInt(f.season % 1000); }
      for (const run of String(f.value ?? '').match(/\d+/g) || []) {
        const n = parseInt(run, 10);
        addInt(n);
        // 4자리 수치가 연도 범위면 끝자리 파생 값도 금지 (예: 1982 → 82, 982)
        if (run.length === 4 && n >= 1900 && n <= 2100) { addInt(n % 100); addInt(n % 1000); }
      }
      for (const run of String(f.label ?? '').match(/\d+/g) || []) addInt(parseInt(run, 10));
      for (const v of Object.values(f.extra ?? {})) {
        if (typeof v === 'number') addInt(v);
        else if (typeof v === 'string') {
          for (const run of v.match(/\d+/g) || []) addInt(parseInt(run, 10));
        }
      }
    }
    return set;
  };

  /** factsUsed 기록용: verification과 source.url을 그대로 남긴다. */
  const ref = (fact) => ({ id: fact.id, verification: fact.verification, source: fact.source.url });

  const counts = {
    total: merged.length,
    used: facts.length,
    droppedByVerification: merged.length - facts.length,
    byGrade: Object.fromEntries(
      VERIFICATION_GRADES.map((g) => [g, facts.filter((f) => f.verification === g).length])
    ),
  };

  return Object.freeze({
    team,
    grades,
    facts,
    counts,
    seasons,
    factsOfSeason,
    factsOfKind,
    standingsBySeason,
    pickFact,
    forbiddenNumbers,
    ref,
  });
}

module.exports = {
  DEFAULT_FACTS_DIR,
  VERIFICATION_GRADES,
  DEFAULT_ALLOWED_VERIFICATIONS,
  loadFactFile,
  normalizeGrades,
  createFactPool,
};
