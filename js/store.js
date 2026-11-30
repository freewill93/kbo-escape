/* KBO 방탈출 · 저장·신고 어댑터.
   지금은 브라우저 localStorage로 동작하고, 서버가 준비되면 KBO_CONFIG.apiBase만 채우면
   같은 화면이 REST 백엔드(계정·DB·신고 검토)로 붙는다. 계약은 docs/stage-maker.md에 적었다. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KBOStore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var KEY_ROOMS = "kbo.rooms.v1";
  var KEY_REPORTS = "kbo.reports.v1";
  var KEY_AUTHOR = "kbo.author.v1";

  function memory() {
    var data = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function (k, v) { data[k] = String(v); },
      removeItem: function (k) { delete data[k]; }
    };
  }

  function storage() {
    try {
      if (typeof localStorage === "undefined") return memory();
      localStorage.setItem("kbo.probe", "1");
      localStorage.removeItem("kbo.probe");
      return localStorage;
    } catch (e) { return memory(); }
  }

  function readJSON(store, key, fallback) {
    try {
      var raw = store.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function writeJSON(store, key, value) {
    try { store.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  /* ---------------- 방 저장소 ---------------- */
  function LocalRoomStore() { this.ls = storage(); }
  LocalRoomStore.prototype.list = function () {
    var all = readJSON(this.ls, KEY_ROOMS, []);
    return Array.isArray(all) ? all : [];
  };
  LocalRoomStore.prototype.get = function (id) {
    var all = this.list();
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  };
  LocalRoomStore.prototype.save = function (record) {
    var all = this.list().filter(function (r) { return r.id !== record.id; });
    all.unshift(record);
    var ok = writeJSON(this.ls, KEY_ROOMS, all.slice(0, 60));
    if (!ok) throw new Error("이 브라우저에서는 방을 저장할 수 없습니다. 공유 링크를 대신 복사해 주세요.");
    return record;
  };
  LocalRoomStore.prototype.remove = function (id) {
    writeJSON(this.ls, KEY_ROOMS, this.list().filter(function (r) { return r.id !== id; }));
  };

  /* ---------------- 서버 저장소 (Phase 5 백엔드 계약) ---------------- */
  function RemoteRoomStore(base) { this.base = String(base).replace(/\/$/, ""); }
  RemoteRoomStore.prototype.list = function () {
    return fetch(this.base + "/rooms", { headers: { accept: "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error("방 목록을 불러오지 못했습니다 (" + r.status + ")"); return r.json(); })
      .then(function (d) { return Array.isArray(d) ? d : (d.rooms || []); });
  };
  RemoteRoomStore.prototype.get = function (id) {
    return this.list().then(function (all) {
      for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
      return null;
    });
  };
  RemoteRoomStore.prototype.save = function (record) {
    return fetch(this.base + "/rooms", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(record)
    }).then(function (r) {
      if (!r.ok) throw new Error("방을 게시하지 못했습니다 (" + r.status + ")");
      return r.json();
    });
  };
  RemoteRoomStore.prototype.remove = function () { return Promise.reject(new Error("서버 게시 방은 아직 지울 수 없습니다.")); };

  /* ---------------- 신고 ---------------- */
  function LocalReportStore() { this.ls = storage(); }
  LocalReportStore.prototype.file = function (entry) {
    var all = readJSON(this.ls, KEY_REPORTS, []);
    if (!Array.isArray(all)) all = [];
    all.unshift(entry);
    writeJSON(this.ls, KEY_REPORTS, all.slice(0, 100));
    try {
      if (typeof console !== "undefined") console.info("[KBO] 신고 접수", entry);
    } catch (e) {}
    return entry;
  };
  LocalReportStore.prototype.list = function () {
    var all = readJSON(this.ls, KEY_REPORTS, []);
    return Array.isArray(all) ? all : [];
  };
  function RemoteReportStore(base) { this.base = String(base).replace(/\/$/, ""); }
  RemoteReportStore.prototype.file = function (entry) {
    return fetch(this.base + "/reports", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(entry)
    }).then(function (r) {
      if (!r.ok) throw new Error("신고를 접수하지 못했습니다 (" + r.status + ")");
      return r.json();
    });
  };

  function create(opts) {
    opts = opts || {};
    var apiBase = opts.apiBase || (typeof window !== "undefined" && window.KBO_CONFIG && window.KBO_CONFIG.apiBase) || "";
    return {
      mode: apiBase ? "remote" : "local",
      rooms: apiBase ? new RemoteRoomStore(apiBase) : new LocalRoomStore(),
      reports: apiBase ? new RemoteReportStore(apiBase) : new LocalReportStore()
    };
  }

  function authorName() {
    try { return storage().getItem(KEY_AUTHOR) || ""; } catch (e) { return ""; }
  }
  function rememberAuthor(name) {
    try { storage().setItem(KEY_AUTHOR, String(name || "")); } catch (e) {}
  }

  return { create: create, LocalRoomStore: LocalRoomStore, RemoteRoomStore: RemoteRoomStore, authorName: authorName, rememberAuthor: rememberAuthor };
});
