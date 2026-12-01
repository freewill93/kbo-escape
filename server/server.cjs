'use strict';
/* v2 서버 — Node 표준 라이브러리만 사용(폰·맥 어디서나 `node server/server.cjs`로 실행).
   정적 클라이언트(play.html, css, js, assets)와 JSON API(/api/rooms)를 함께 서빙한다.
   데이터 소스는 생성기가 만든 build/rooms/*.json이고, 방 데이터는 반드시 API를 통해서만 나간다. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const V2 = require(path.join(__dirname, '..', 'js', 'v2core.cjs'));

const SESSION_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_BODY = 8192;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  let data;
  try {
    data = fs.readFileSync(filePath);
  } catch {
    sendJson(res, 404, { error: 'not found' });
    return;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length });
  res.end(data);
}

/* root 아래 정적 파일만 서빙한다. 경로 이탈(traversal) 시 null. */
function resolveStatic(root, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (rel === '/' || rel === '') rel = '/play.html';
  const filePath = path.normalize(path.join(root, rel));
  if (filePath !== root && !filePath.startsWith(root + path.sep)) return null;
  return filePath;
}

function createServer(options) {
  const root = (options && options.root) || path.join(__dirname, '..');
  const roomsDir = path.join(root, 'build', 'rooms');
  const sessions = new Map(); // sessionId → { game, lastSeen }

  function loadManifest() {
    return JSON.parse(fs.readFileSync(path.join(roomsDir, 'index.json'), 'utf8'));
  }

  function loadRoom(seed) {
    const manifest = loadManifest();
    const entry = (manifest.rooms || []).find((r) => String(r.seed) === String(seed));
    if (!entry) return null;
    return JSON.parse(fs.readFileSync(path.join(roomsDir, path.basename(entry.file)), 'utf8'));
  }

  function sweep(now) {
    for (const [id, s] of sessions) {
      if (now - s.lastSeen > SESSION_TTL_MS) sessions.delete(id);
    }
  }

  /* 클라이언트에 보내는 공개 뷰. 정답·퍼즐 내부(resolve/attributes 등)·미공개 힌트는 절대 담지 않는다.
     허용 목록(화이트리스트) 방식이라 필드가 늘어도 새는 일이 없다. */
  function publicView(sess, now) {
    const game = sess.game;
    const st = V2.stageStatus(game, now);
    const cur = V2.currentStage(game);
    const i = game.current;
    const revealed = game.hints[i];
    return {
      seed: game.room.seed,
      team: game.room.team,
      stageCount: game.room.stages.length,
      current: i,
      zonesOpen: game.zonesOpen,
      escaped: game.escaped,
      wrongTotal: game.wrongTotal,
      hintsUsed: game.hints.reduce((a, b) => a + b, 0),
      attemptLimit: V2.attemptLimitOf(game.room),
      stages: st.map((s) => ({
        n: s.n, title: s.title, unlock: s.unlock, typeId: s.typeId,
        active: s.active, solved: s.solved, locked: s.locked, remainingMs: s.remainingMs,
      })),
      question: (cur && cur.puzzle && cur.puzzle.question) || '',
      props: V2.visibleProps(game).map((p) => ({ zone: p.zone, title: p.title, content: p.content })),
      codeTable: game.room.codeTable || {},
      hints: {
        revealed,
        total: (cur.hints || []).length,
        texts: (cur.hints || []).slice(0, revealed).map((h) => h.text),
      },
      facts: V2.factsStatus(game),
    };
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let data = '';
      req.on('data', (chunk) => {
        data += chunk;
        if (data.length > MAX_BODY) {
          reject(new Error('body too large'));
          req.destroy();
        }
      });
      req.on('end', () => resolve(data));
      req.on('error', reject);
    });
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
    });
  });

  async function handle(req, res) {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    const now = Date.now();
    sweep(now);

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (p === '/api/rooms') {
      if (req.method === 'POST') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }
      try {
        sendJson(res, 200, loadManifest());
      } catch {
        sendJson(res, 500, { error: 'manifest unavailable' });
      }
      return;
    }

    /* 세션 시작: POST /api/rooms/:seed/session → { sessionId, view } */
    const sessionMatch = p.match(/^\/api\/rooms\/([^/]+)\/session$/);
    if (sessionMatch) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }
      let room;
      try {
        room = loadRoom(decodeURIComponent(sessionMatch[1]));
      } catch {
        sendJson(res, 500, { error: 'room unavailable' });
        return;
      }
      if (!room) {
        sendJson(res, 404, { error: 'unknown seed' });
        return;
      }
      const sessionId = crypto.randomBytes(9).toString('base64url');
      const sess = { game: V2.createGame(room), lastSeen: now };
      sessions.set(sessionId, sess);
      sendJson(res, 200, { sessionId, view: publicView(sess, now) });
      return;
    }

    /* 세션 조작: /api/sessions/:id[/guess|/hint] */
    const sessMatch = p.match(/^\/api\/sessions\/([^/]+)(\/guess|\/hint)?$/);
    if (sessMatch) {
      const sess = sessions.get(sessMatch[1]);
      if (!sess) {
        sendJson(res, 404, { error: 'unknown session' });
        return;
      }
      sess.lastSeen = now;
      const action = sessMatch[2] || '';
      if (action === '') {
        if (req.method === 'POST') {
          sendJson(res, 405, { error: 'method not allowed' });
          return;
        }
        sendJson(res, 200, { view: publicView(sess, now) });
        return;
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }
      if (action === '/guess') {
        let body;
        try {
          body = JSON.parse(await readBody(req) || '{}');
        } catch {
          sendJson(res, 400, { error: 'bad json' });
          return;
        }
        const r = V2.submitAnswer(sess.game, body.answer, now);
        sendJson(res, 200, Object.assign({}, r, { view: publicView(sess, now) }));
        return;
      }
      /* /hint */
      const h = V2.requestHint(sess.game);
      sendJson(res, 200, { hint: h, view: publicView(sess, now) });
      return;
    }

    const roomMatch = p.match(/^\/api\/rooms\/([^/]+)$/);
    if (roomMatch) {
      if (req.method === 'POST') {
        sendJson(res, 405, { error: 'method not allowed' });
        return;
      }
      let manifest;
      try {
        manifest = loadManifest();
      } catch {
        sendJson(res, 500, { error: 'manifest unavailable' });
        return;
      }
      const seed = decodeURIComponent(roomMatch[1]);
      const entry = (manifest.rooms || []).find((r) => String(r.seed) === seed);
      if (!entry) {
        sendJson(res, 404, { error: 'unknown seed', seed });
        return;
      }
      const filePath = path.join(roomsDir, path.basename(entry.file));
      try {
        sendJson(res, 200, JSON.parse(fs.readFileSync(filePath, 'utf8')));
      } catch {
        sendJson(res, 500, { error: 'room unavailable', seed });
      }
      return;
    }

    if (p.startsWith('/api/')) {
      sendJson(res, 404, { error: 'not found' });
      return;
    }

    /* 정적 파일: play.html, css/, js/, assets/ 등 root 아래만 */
    const filePath = resolveStatic(root, p);
    if (!filePath) {
      sendJson(res, 400, { error: 'bad path' });
      return;
    }
    sendFile(res, filePath);
  }
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8000);
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`KBO 방탈출 v2 서버: http://localhost:${port}/play.html (방 목록 API: /api/rooms)`);
  });
}

module.exports = { createServer };
