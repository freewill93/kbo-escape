'use strict';
/* 코드표를 풀 때 한 장씩 열고, 열린 카드는 번호로 다시 본다.
   화면 표시만 바꾼다. 단서와 정답 판정은 기존 코드표 로직을 그대로 쓴다. */
window.KboClueDeck = (() => {
  const create = () => ({ opened: 1, current: 0 });

  function render(box, deck, clues, checks) {
    if (!clues.length) return;
    const node = (tag, className, text = '') => {
      const el = document.createElement(tag);
      el.className = className;
      el.textContent = text;
      return el;
    };
    box.classList.add('clue-deck');
    const progress = node('p', 'clue-deck-progress',
      `클루 카드 ${deck.opened}/${clues.length} 공개 · 공개한 카드 중 ${checks.slice(0, deck.opened).filter(Boolean).length}개 성립`);
    const view = node('div', 'clue-deck-view');
    view.setAttribute('aria-live', 'polite');
    const label = node('span', 'clue-deck-label', `클루 ${deck.current + 1}`);
    const card = node('div', 'clue-card' + (checks[deck.current] ? ' ok' : ''));
    const mark = node('span', 'clue-mark', checks[deck.current] ? '✅' : '⬜');
    mark.setAttribute('aria-label', checks[deck.current] ? '성립' : '아직 성립하지 않음');
    card.append(mark, document.createTextNode(clues[deck.current].text));
    if (clues[deck.current].stamp) card.append(node('small', 'clue-stamp', `📎 ${clues[deck.current].stamp}에 적힌 메모`));
    view.append(label, card);
    const nav = node('div', 'clue-deck-nav');
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', '공개된 클루 다시 보기');
    const indexes = [];
    for (let i = 0; i < deck.opened; i++) {
      const button = node('button', 'clue-deck-index', String(i + 1));
      button.type = 'button';
      button.setAttribute('aria-label', `클루 ${i + 1} 다시 보기`);
      if (i === deck.current) button.setAttribute('aria-current', 'true');
      button.onclick = () => {
        deck.current = i;
        render(box, deck, clues, checks);
        box.querySelectorAll('.clue-deck-index')[i].focus({ preventScroll: true });
      };
      indexes.push(button);
    }
    nav.append(...indexes);
    box.replaceChildren(progress, view, nav);
    if (deck.opened < clues.length) {
      const next = node('button', 'btn primary clue-deck-next', '다음 클루 열기');
      next.type = 'button';
      next.onclick = () => {
        deck.current = deck.opened++;
        render(box, deck, clues, checks);
        (box.querySelector('.clue-deck-next') || box.querySelector('[aria-current]')).focus({ preventScroll: true });
      };
      box.append(next);
    }
  }

  return { create, render };
})();
