'use strict';
/* 코드표 클루는 처음부터 전부 한 화면에 보여 준다.
   한 장씩 여는 방식은 조합 추리가 어려워 되돌렸다. 화면 표시만 바꾼다. */
window.KboClueDeck = (() => {
  const create = () => ({ opened: Infinity, current: 0 });

  function render(box, deck, clues, checks) {
    if (!clues.length) return;
    const node = (tag, className, text = '') => {
      const el = document.createElement(tag);
      el.className = className;
      el.textContent = text;
      return el;
    };
    box.classList.add('clue-deck');
    const okCount = checks.filter(Boolean).length;
    const progress = node('p', 'clue-deck-progress',
      `클루 ${clues.length}개 전부 표시 · ${okCount}개 성립 중`);
    const list = node('div', 'clue-deck-list');
    list.setAttribute('aria-label', `클루 ${clues.length}개 전체 목록`);
    clues.forEach((clue, i) => {
      const card = node('div', 'clue-card' + (checks[i] ? ' ok' : ''));
      const mark = node('span', 'clue-mark', checks[i] ? '✅' : '⬜');
      mark.setAttribute('aria-label', checks[i] ? '성립' : '아직 성립하지 않음');
      const num = node('span', 'clue-num', `${i + 1}. `);
      card.append(mark, num, document.createTextNode(clue.text));
      list.append(card);
    });
    box.replaceChildren(progress, list);
  }

  return { create, render };
})();
