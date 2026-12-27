'use strict';

// SQLite mode retains local puzzle runs and pending logins in process memory.
// Match the Mongo store API, including detached state and revision-checked writes.
function createMemoryRuntime(builtin = new Map()) {
  const games = { builtin, community: new Map() };
  const versions = { builtin: new Map(), community: new Map() };
  const deadlines = { builtin: new Map(), community: new Map() };
  const flows = new Map();
  return {
    countGames(kind, now) {
      for (const [id, expires] of deadlines[kind]) {
        if (expires > now) continue;
        deadlines[kind].delete(id); versions[kind].delete(id); games[kind].delete(id);
      }
      return games[kind].size;
    },
    addGame(kind, id, state, expires) {
      games[kind].set(id, structuredClone(state)); versions[kind].set(id, 0); deadlines[kind].set(id, expires);
    },
    getGame(kind, id, now) {
      const state = games[kind].get(id);
      if (state && deadlines[kind].get(id) > now) return { state: structuredClone(state), revision: versions[kind].get(id) };
    },
    updateGame(kind, id, revision, state, now) {
      const target = games[kind].get(id);
      if (!target || versions[kind].get(id) !== revision || deadlines[kind].get(id) <= now) return false;
      Object.assign(target, structuredClone(state)); versions[kind].set(id, revision + 1);
      return true;
    },
    countFlows(now) {
      for (const [id, flow] of flows) if (flow.expires <= now) flows.delete(id);
      return flows.size;
    },
    addFlow(id, flow) { flows.set(id, flow); },
    takeFlow(id, now) {
      const flow = flows.get(id); flows.delete(id);
      return flow && flow.expires > now ? flow : undefined;
    },
  };
}
module.exports = { createMemoryRuntime };
