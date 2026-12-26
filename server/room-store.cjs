'use strict';
const { DatabaseSync } = require('node:sqlite');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

function openRoomStore(file) {
  if (file !== ':memory:') mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS login_session (id TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS room (id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      created INTEGER NOT NULL, published INTEGER NOT NULL CHECK(published IN (0,1)));
    CREATE INDEX IF NOT EXISTS room_owner ON room(owner, created DESC);
    CREATE INDEX IF NOT EXISTS login_expiry ON login_session(expires);`);
  const q = sql => db.prepare(sql);
  const addRoom = q('INSERT INTO room (id,owner,title,body,created,published) VALUES (?, ?, ?, ?, ?, ?)');
  const ownerList = q('SELECT id,title,created,published FROM room WHERE owner=? ORDER BY created DESC LIMIT 50');
  const count = q('SELECT COUNT(*) AS n FROM room WHERE owner=?');
  const totalRooms = q('SELECT COUNT(*) AS n FROM room');
  const oneRoom = q('SELECT id,owner,body,published FROM room WHERE id=?');
  const removeRoom = q('DELETE FROM room WHERE id=? AND owner=?');
  const addSession = q('INSERT INTO login_session (id,owner,expires) VALUES (?, ?, ?)');
  const oneSession = q('SELECT owner FROM login_session WHERE id=? AND expires>?');
  const removeSession = q('DELETE FROM login_session WHERE id=?');
  const prune = q('DELETE FROM login_session WHERE expires<=?');
  return {
    addRoom: ({ id, owner, title, draft, created, published }) => addRoom.run(id, owner, title, JSON.stringify(draft), created, Number(published)),
    rooms: owner => ownerList.all(owner),
    countRooms: owner => count.get(owner).n,
    totalRooms: () => totalRooms.get().n,
    getRoom: id => { const row = oneRoom.get(id); return row && { id, owner: row.owner, published: Boolean(row.published), draft: JSON.parse(row.body) }; },
    removeRoom: (id, owner) => removeRoom.run(id, owner).changes > 0,
    addSession: (id, owner, expires) => addSession.run(id, owner, expires),
    owner: (id, at) => oneSession.get(id, at)?.owner,
    removeSession: id => removeSession.run(id),
    prune: at => prune.run(at),
    close: () => db.close(),
  };
}
module.exports = { openRoomStore };
