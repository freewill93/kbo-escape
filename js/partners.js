'use strict';
/* 쿠팡 파트너스 배너 — 첫 화면과 탈출 화면이 함께 쓰는 하나의 배너.
   인라인 스크립트 없이 이 파일에서 g.js를 한 번만 불러오고,
   #partnersBanner 컨테이너에만 위젯을 붙인다. (CSP: script-src 'self' + coupang 두 호스트) */
(function () {
  var BANNER = '#partnersBanner';
  var SCRIPT_URL = 'https://ads-partners.coupang.com/g.js';
  var OPTIONS = {
    id: 1073081,
    template: 'carousel',
    trackingCode: 'AF5516464',
    width: '680',
    height: '140',
    tsource: ''
  };
  var started = false;

  function mount() {
    var banner = document.querySelector(BANNER);
    if (!banner || !window.PartnersCoupang || typeof window.PartnersCoupang.G !== 'function') return;
    if (banner.querySelector('ins, iframe')) return; // 이미 붙었으면 두 번 붙이지 않는다
    var options = {
      id: OPTIONS.id, template: OPTIONS.template, trackingCode: OPTIONS.trackingCode,
      width: OPTIONS.width, height: OPTIONS.height, tsource: OPTIONS.tsource,
      container: banner
    };
    try { new window.PartnersCoupang.G(options); } catch (e) { /* 배너 실패는 게임 진행을 막지 않는다 */ }
  }

  function start() {
    if (started) return;
    started = true;
    if (window.PartnersCoupang) { mount(); return; }
    var script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = mount;
    script.onerror = function () { /* 차단·오프라인: 대가성 문구만 남기고 계속 진행 */ };
    document.head.appendChild(script);
  }

  window.KboPartners = {
    start: start,
    mount: mount
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
