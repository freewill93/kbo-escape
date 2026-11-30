/* KBO 방탈출 · 공유 링크 — 저작 명세를 URL 해시(#room=...)에 담는다.
   링크를 받은 사람은 계정 없이 바로 플레이한다. 방은 링크를 열 때 같은 시드로 다시 생성된다. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KBOShare = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function toBase64(str) {
    if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
      return Buffer.from(str, "utf8").toString("base64");
    }
    var bytes = new TextEncoder().encode(str);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function fromBase64(b64) {
    if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
      return Buffer.from(b64, "base64").toString("utf8");
    }
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encode(spec) {
    var b64 = toBase64(JSON.stringify(spec));
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function decode(payload) {
    var b64 = String(payload || "").replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    return JSON.parse(fromBase64(b64));
  }

  /* base: 현재 페이지 주소(해시 제외) */
  function link(spec, base) {
    var page = base || (typeof location !== "undefined" ? location.origin + location.pathname : "https://freewill93.github.io/kbo-escape/");
    return page.replace(/#.*$/, "") + "#room=" + encode(spec);
  }

  function parseHash(hash) {
    var h = String(hash || (typeof location !== "undefined" ? location.hash : "")).replace(/^#/, "");
    if (!h) return { view: "board" };
    if (h.indexOf("room=") === 0) {
      try { return { view: "shared", spec: decode(h.slice(5)) }; }
      catch (e) { return { view: "board", error: "공유 링크를 읽을 수 없습니다. 링크가 잘렸는지 확인해 주세요." }; }
    }
    var m = h.match(/^\/?([a-z-]+)(?:\/(.+))?$/);
    if (!m) return { view: "board" };
    return { view: m[1], id: m[2] ? decodeURIComponent(m[2]) : null };
  }

  return { encode: encode, decode: decode, link: link, parseHash: parseHash };
});
