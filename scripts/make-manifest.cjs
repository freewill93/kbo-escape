'use strict';
/** build/rooms/room-*.json을 읽어 build/rooms/index.json(시드 매니페스트)을 만든다. */
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'build', 'rooms');
const files = fs.readdirSync(dir).filter((f) => /^room-\d{3}\.json$/.test(f)).sort();
const rooms = files.map((f) => {
  const room = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return { seed: room.seed, file: f, types: room.stages.map((s) => s.typeId) };
});
const out = { generatedAt: new Date().toISOString(), rooms };
fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(out, null, 2));
console.log(`매니페스트: ${rooms.length}개 방 → ${path.join(dir, 'index.json')}`);
