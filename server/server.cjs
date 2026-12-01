'use strict';
/* v2 서버 — Node 표준 라이브러리만 사용(폰·맥 어디서나 `node server/server.cjs`로 실행).
   정적 클라이언트(play.html, css, js, assets)와 JSON API(/api/rooms)를 함께 서빙한다.
   데이터 소스는 생성기가 만든 build/rooms/*.json이고, 방 데이터는 반드시 API를 통해서만 나간다. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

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

  function loadManifest() {
    return JSON.parse(fs.readFileSync(path.join(roomsDir, 'index.json'), 'utf8'));
  }

  return http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (p === '/api/rooms') {
      try {
        sendJson(res, 200, loadManifest());
      } catch {
        sendJson(res, 500, { error: 'manifest unavailable' });
      }
      return;
    }

    const roomMatch = p.match(/^\/api\/rooms\/([^/]+)$/);
    if (roomMatch) {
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
  });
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
