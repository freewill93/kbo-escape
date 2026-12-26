'use strict';
const { MongoClient } = require('mongodb');
const dbNameValid = name => typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(name);

async function openMongoStore(uri, name = 'kbo_escape') {
  if (!dbNameValid(name)) throw new Error('MONGODB_DB must be a valid application database name');
  const client = new MongoClient(uri, { maxPoolSize: 10, maxConnecting: 1, maxIdleTimeMS: 60_000,
    serverSelectionTimeoutMS: 12000, connectTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db(name);
    const rooms = db.collection('rooms');
    const roster = db.collection('roster_snapshots');
    const logins = db.collection('login_sessions');
    const games = db.collection('games');
    const flows = db.collection('oauth_flows');
    await rooms.createIndex({ owner: 1, created: -1 });
    await logins.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await games.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await games.createIndex({ kind: 1, expiresAt: 1 });
    await flows.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    const validAt = now => ({ $gt: new Date(now) });
    const gameId = (kind, id) => `${kind}:${id}`;
    const store = {
      async getRoster() { return (await roster.findOne({ _id: 'active' }))?.snapshot; },
      setRoster: snapshot => roster.updateOne({ _id: 'active' }, { $set: { snapshot } }, { upsert: true }),
      addRoom: ({ id, ...room }) => rooms.insertOne({ _id: id, ...room }),
      rooms: owner => rooms.find({ owner }, { projection: { title: 1, created: 1, published: 1 } })
        .sort({ created: -1 }).limit(50).map(({ _id, ...room }) => ({ id: _id, ...room })).toArray(),
      countRooms: owner => rooms.countDocuments({ owner }),
      totalRooms: () => rooms.countDocuments({}, { hint: '_id_' }),
      async getRoom(id) {
        const room = await rooms.findOne({ _id: id });
        if (room) return { id, owner: room.owner, published: room.published, draft: room.draft };
      },
      async removeRoom(id, owner) { return (await rooms.deleteOne({ _id: id, owner })).deletedCount > 0; },
      addSession: (id, owner, expires, adminKey = null) => logins.insertOne({ _id: id, owner, adminKey, expiresAt: new Date(expires) }),
      identity: (id, now) => logins.findOne({ _id: id, expiresAt: validAt(now) }, { projection: { owner: 1, adminKey: 1, _id: 0 } }),
      removeSession: id => logins.deleteOne({ _id: id }),
      prune: () => {}, // TTL indexes reclaim records; reads reject expired items immediately.
      ping: () => db.command({ ping: 1 }),
      close: () => client.close(),
    };
    const runtime = {
      countGames: (kind, now) => games.countDocuments({ kind, expiresAt: validAt(now) }),
      addGame: (kind, id, state, expires) => games.insertOne({ _id: gameId(kind, id), kind, payload: JSON.stringify(state), revision: 0, expiresAt: new Date(expires) }),
      async getGame(kind, id, now) {
        const x = await games.findOne({ _id: gameId(kind, id), expiresAt: validAt(now) });
        if (x) return { state: JSON.parse(x.payload), revision: x.revision };
      },
      async updateGame(kind, id, revision, state, now) {
        const result = await games.updateOne({ _id: gameId(kind, id), revision, expiresAt: validAt(now) },
          { $set: { payload: JSON.stringify(state) }, $inc: { revision: 1 } });
        return result.modifiedCount === 1;
      },
      countFlows: now => flows.countDocuments({ expiresAt: validAt(now) }),
      addFlow: (id, { expires, ...flow }) => flows.insertOne({ _id: id, ...flow, expiresAt: new Date(expires) }),
      takeFlow: (id, now) => flows.findOneAndDelete({ _id: id, expiresAt: validAt(now) }),
    };
    return { store, runtime };
  } catch (error) { await client.close(); throw error; }
}
module.exports = { openMongoStore };
