'use strict';
const B = require('../js/builder-core.js');
const { opaque } = require('./auth.cjs');
const ID = /^[A-Za-z0-9_-]{22}$/;
const SID = /^[A-Za-z0-9_-]{43}$/;
const backgrounds = new Set(B.BACKGROUNDS.map(b => b.id));
const WORD_MS = 60_000;
const clean = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const restrictedName = new Set(['__proto__', 'constructor', 'prototype']);
const names = (x, max, length = 20) => Array.isArray(x) && x.length <= max && x.every(v => typeof v === 'string' && !restrictedName.has(v.trim())) ? x.map(v => clean(v, length)) : [];
const compact = (x) => Array.isArray(x) && x.length >= 6 && x.length <= 8 && x.every(c => Array.isArray(c) && c.length <= 6 && c.every(Number.isInteger)) ? x : [];
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const bg = n => backgrounds.has(n) ? n : null;

// Keep only the authoring schema. No HTML, executable locations, stored email, or user-provided ownership fields.
function normalizeDraft(input) {
  if (!object(input) || !Array.isArray(input.stages) || input.stages.length < 1 || input.stages.length > B.MAX_STAGES || !object(input.codeTable) || !input.stages.every(object)) {
    return { errors: ['게임과 단계를 다시 확인하세요.'] };
  }
  const d = { title: clean(input.title, 60), intro: clean(input.intro, 400), minutes: input.minutes,
    introBg: bg(input.introBg), endingBg: bg(input.endingBg), codeTable: { names: names(input.codeTable.names, 10),
      answer: clean(input.codeTable.answer, 10), clues: compact(input.codeTable.clues) }, stages: input.stages.map(st => ({
      bg: bg(st.bg), lock: clean(st.lock, 30), type: typeof st.type === 'string' && Object.hasOwn(B.PUZZLE_TYPES, st.type) ? st.type : null,
      clue: clean(st.clue, 600), hint: clean(st.hint, 300), answer: clean(st.answer, 80),
      expression: clean(st.expression, 60), names: names(st.names, 10), boardAuto: st.boardAuto === true,
      boardClues: compact(st.boardClues), choices: names(st.choices, 5, 60), correctIndex: Number.isInteger(st.correctIndex) ? st.correctIndex : -1,
      answerNames: names(st.answerNames, 6), tool: typeof st.tool === 'string' && Object.hasOwn(B.TOOLS, st.tool) ? st.tool : null,
      hiddenClue: clean(st.hiddenClue, 600), rewardTitle: clean(st.rewardTitle, 40), rewardBody: clean(st.rewardBody, 400),
    })) };
  if (!Number.isInteger(d.minutes)) return { errors: ['제한시간을 분 단위 정수로 입력하세요.'] };
  const coarse = d.codeTable.names.length === 10 && d.codeTable.names.every(Boolean) && d.stages.every(st => typeof st.type === 'string');
  if (!coarse) return { errors: ['이름 10개와 모든 퍼즐 틀을 확인하세요.'] };
  const { errors } = B.validateDraft(d);
  for (const [i, st] of d.stages.entries()) {
    if (st.type === 'calc' && !/^\d{1,6}$/.test(B.stageAnswer(st, d))) errors.push(`${i + 1}단계: 계산 답은 0~999999 사이여야 합니다.`);
    if (st.answerNames.length && !['code', 'hidden'].includes(st.type)) errors.push(`${i + 1}단계: 이름 조합은 숫자 코드 또는 숨은 단서에만 쓸 수 있습니다.`);
  }
  return errors.length ? { errors } : { draft: d };
}

function intro(room) {
  const d = room.draft;
  return { t: d.title, i: d.intro, m: d.minutes, ib: d.introBg, eb: d.endingBg, s: d.stages.map(st => ({ l: st.lock || '자물쇠' })),
    ct: { names: d.codeTable.names, bc: d.codeTable.clues } };
}
function publicStage(s, i) {
  const d = s.room.draft, st = d.stages[i];
  if (!st || !s.board || i > s.stage) return null;
  const view = { b: st.bg, l: st.lock || '자물쇠', y: st.type, c: st.clue, hasHint: Boolean(st.hint), n: B.stageAnswer(st, d).length,
    ...(st.type === 'calc' ? { e: st.expression } : {}), ...(st.type === 'choice' ? { opts: st.choices.filter(Boolean) } : {}),
    ...(st.type === 'board' ? { names: st.names.filter(Boolean), bc: st.boardAuto ? st.boardClues : [] } : {}),
    ...(s.hints.includes(i) ? { hint: st.hint } : {}), ...(s.hidden.includes(i) ? { hiddenClue: st.hiddenClue } : {}) };
  return view;
}

function createRooms({ store, runtime, auth, now = Date.now }) {
  const publishAttempts = new Map();
  function state(s) {
    const ms = Math.max(0, s.end - now());
    return { stage: s.stage, remainingSec: Math.ceil(ms / 1000), win: s.win, expired: !s.win && ms === 0,
      wrong: s.wrong, hints: s.hints.length, lockedSec: Math.max(0, Math.ceil((s.locked - now()) / 1000)),
      active: !s.win && ms > 0 ? publicStage(s, s.stage) : null, inventory: s.inventory,
      ...(s.board ? { placement: s.room.draft.codeTable.answer.split('').map(Number) } : {}) };
  }
  const notFound = (res, json) => json(res, 404, { error: '열 수 없는 방입니다.' });
  const bad = (res, json, status = 400) => json(res, status, { error: '요청을 확인해 주세요.' });
  async function handle(req, res, url, json, read) {
    const pathname = url.pathname, method = req.method;
    if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') return bad(res, json, 405);
    if (method !== 'GET' && !auth.sameOrigin(req)) return bad(res, json, 403);
    const owner = await auth.owner(req);
    if (pathname === '/api/maker/rooms') {
      if (!owner) return json(res, 401, { error: 'Google 계정으로 먼저 로그인하세요.' });
      if (method === 'GET') return json(res, 200, { rooms: await store.rooms(owner) });
      if (method !== 'POST') return bad(res, json, 405);
      for (const [key, t] of publishAttempts) if (now() - t > 2500) publishAttempts.delete(key);
      if (publishAttempts.has(owner) || publishAttempts.size >= 1000) return bad(res, json, 429);
      publishAttempts.set(owner, now());
      const total = await store.totalRooms();
      if (await store.countRooms(owner) >= 30 || total >= 50_000) return json(res, 409, { error: '저장 한도에 도달했습니다. 기존 방을 지우고 다시 시도하세요.' });
      let body; try { body = await read(req); } catch (_) { return bad(res, json, 400); }
      if (!object(body) || typeof body.published !== 'boolean') return bad(res, json);
      const result = normalizeDraft(body.draft);
      if (!result.draft) return json(res, 422, { error: '초안을 고쳐주세요.', errors: result.errors });
      if (await store.countRooms(owner) >= 30 || await store.totalRooms() >= 50_000) return bad(res, json, 409);
      const id = opaque().slice(0, 22);
      await store.addRoom({ id, owner, title: result.draft.title, draft: result.draft, created: now(), published: body.published });
      return json(res, 201, { id, published: body.published });
    }
    const roomPath = /^\/api\/(maker\/rooms|community\/rooms)\/([^/]+)(\/session)?$/.exec(pathname);
    if (roomPath && ID.test(roomPath[2])) {
      const room = await store.getRoom(roomPath[2]);
      if (!room) return notFound(res, json);
      if (roomPath[1] === 'maker/rooms') {
        if (room.owner !== owner || roomPath[3]) return notFound(res, json);
        if (method !== 'DELETE') return bad(res, json, 405);
        if (!(await store.removeRoom(room.id, owner))) return notFound(res, json);
        return json(res, 200, { deleted: true });
      }
      if (!room.published && room.owner !== owner) return notFound(res, json);
      if (!roomPath[3] && method === 'GET') return json(res, 200, intro(room));
      if (!roomPath[3] || method !== 'POST') return bad(res, json, 405);
      if (await runtime.countGames('community', now()) >= 5000) return json(res, 503, { error: '서버가 바쁩니다. 잠시 뒤 다시 시도하세요.' });
      const sid = opaque();
      const s = { roomId: room.id, stage: 0, end: now() + room.draft.minutes * WORD_MS,
        hints: [], hidden: [], locked: 0, wrong: 0, misses: 0, board: false, win: false, inventory: [] };
      await runtime.addGame('community', sid, s, now() + 2 * 60 * WORD_MS);
      return json(res, 201, { sid, state: state({ ...s, room }) });
    }
    const match = /^\/api\/community\/sessions\/([^/]+)(?:\/(board|guess|hint|tool|revisit))?$/.exec(pathname);
    if (!match || !SID.test(match[1])) return notFound(res, json);
    const record = await runtime.getGame('community', match[1], now());
    if (!record) return notFound(res, json);
    const room = await store.getRoom(record.state.roomId);
    if (!room || (!room.published && room.owner !== owner)) return notFound(res, json);
    const s = { ...record.state, room };
    const commit = async (result, extra = {}) => {
      const { room: snapshot, ...progress } = s;
      if (!(await runtime.updateGame('community', match[1], record.revision, progress, now()))) {
        return bad(res, json, 409);
      }
      return json(res, 200, { result, ...extra, state: state(s) });
    };
    const action = match[2];
    if (!action && method === 'GET') return json(res, 200, { state: state(s) });
    if (!action || method !== 'POST') return bad(res, json, 405);
    let body; try { body = await read(req); } catch (_) { return bad(res, json, 400); }
    if (!object(body)) return bad(res, json);
    if (s.win || s.end <= now()) return json(res, 200, { result: 'finished', state: state(s) });
    if (action === 'revisit') {
      if (!Number.isInteger(body.stage) || body.stage < 0 || body.stage >= s.stage) return notFound(res, json);
      return json(res, 200, { clue: publicStage(s, body.stage), state: state(s) });
    }
    const st = s.room.draft.stages[s.stage];
    if (body.stage !== s.stage) return json(res, 409, { error: '현재 단계가 바뀌었습니다.', state: state(s) });
    if (action !== 'board' && !s.board) return bad(res, json, 409);
    if (action === 'hint') {
      if (st.hint && !s.hints.includes(s.stage)) { s.hints.push(s.stage); s.end -= WORD_MS; }
      return commit('hint');
    }
    if (action === 'tool') {
      if (st.type !== 'hidden' || typeof body.tool !== 'string' || !Object.hasOwn(B.TOOLS, body.tool)) return bad(res, json);
      if (st.tool === body.tool && !s.hidden.includes(s.stage)) s.hidden.push(s.stage);
      return commit(s.hidden.includes(s.stage) ? 'found' : 'miss');
    }
    if (s.locked > now()) return json(res, 200, { result: 'locked', state: state(s) });
    if (action === 'guess' && st.type === 'hidden' && !s.hidden.includes(s.stage)) return bad(res, json, 409);
    if (action === 'guess' && (typeof body.answer !== 'string' || body.answer.length > 80)) return bad(res, json);
    if (action === 'board' && s.board) return json(res, 200, { result: 'correct', state: state(s) });
    if (action === 'board' && (!Array.isArray(body.placement) || body.placement.length !== 10 || !body.placement.every(n => Number.isInteger(n) && n >= 0 && n <= 9))) return bad(res, json);
    const correct = action === 'board' ? body.placement.join('') === s.room.draft.codeTable.answer :
      B.normalizeAnswer(st.type, body.answer) === B.stageAnswer(st, s.room.draft);
    let reward;
    if (correct) {
      s.misses = 0;
      if (action === 'board') s.board = true;
      else {
        if (st.rewardTitle || st.rewardBody) {
          reward = { t: st.rewardTitle || '아이템', b: st.rewardBody };
          s.inventory.push(reward);
        }
        s.stage++;
        s.win = s.stage === s.room.draft.stages.length;
      }
    } else {
      s.wrong++;
      s.end -= action === 'board' ? 15000 : 30000;
      if (++s.misses >= (action === 'board' ? 3 : 5)) { s.locked = now() + 30000; s.misses = 0; }
    }
    return commit(correct ? 'correct' : 'wrong', reward ? { reward } : {});
  }
  return { handle };
}
module.exports = { createRooms, normalizeDraft };
