'use strict';
const B = window.KboBuilder;
const R = window.KboRoster;
let roster = null, candidates = [], rosterError = false;
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
function freshDraft() {
  const d = B.defaultDraft();
  d.codeTable = { names: [], answer: '', clues: [] };
  return d;
}
let draft;
try { draft = JSON.parse(localStorage.getItem('kbo-builder-draft') || 'null') || freshDraft(); }
catch (e) { draft = freshDraft(); }
if (!Array.isArray(draft.stages) || !draft.stages.length) draft = freshDraft();
if (!draft.codeTable || !Array.isArray(draft.codeTable.names)) draft.codeTable = freshDraft().codeTable;

function toast(msg, kind) {
  const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3600);
}
function save() { try { localStorage.setItem('kbo-builder-draft', JSON.stringify(draft)); } catch (e) {} }
function bgPicker(selected, onPick, label) {
  const wrap = document.createElement('div');
  wrap.innerHTML = '<span class="label">' + esc(label) + '</span>';
  const grid = document.createElement('div'); grid.className = 'bg-picker';
  B.BACKGROUNDS.forEach(bg => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'bg-thumb' + (bg.id === selected ? ' sel' : '');
    b.setAttribute('aria-label', bg.title); b.setAttribute('aria-pressed', bg.id === selected ? 'true' : 'false');
    b.innerHTML = '<img alt="" loading="lazy" src="' + B.bgUrl(bg.id) + '"><span>' + esc(bg.title) + '</span>';
    b.onclick = () => { onPick(bg.id); };
    grid.appendChild(b);
  });
  wrap.appendChild(grid); return wrap;
}
function field(label, value, onInput, attrs) {
  const l = document.createElement('label'); l.textContent = label;
  const input = document.createElement(attrs && attrs.textarea ? 'textarea' : 'input');
  if (attrs && attrs.textarea) input.rows = attrs.rows || 3;
  if (attrs && attrs.type) input.type = attrs.type;
  if (attrs && attrs.maxlength) input.maxLength = attrs.maxlength;
  if (attrs && attrs.placeholder) input.placeholder = attrs.placeholder;
  input.value = value == null ? '' : value;
  input.addEventListener('input', () => { onInput(input.value); save(); refreshShare(false); });
  l.appendChild(input); return l;
}
function renderCover() {
  const box = $('#coverBgs'); box.innerHTML = '';
  const a = document.createElement('div'); a.appendChild(bgPicker(draft.introBg, id => { draft.introBg = id; save(); renderCover(); refreshShare(false); }, '인트로'));
  const b = document.createElement('div'); b.appendChild(bgPicker(draft.endingBg, id => { draft.endingBg = id; save(); renderCover(); refreshShare(false); }, '엔딩'));
  box.append(a, b);
}
function typeFields(st, rerender) {
  const box = document.createElement('div');
  if (st.type === 'code') {
    box.appendChild(field('정답 숫자 코드 직접 입력 (3~6자리)', st.answer, v => st.answer = v, { type: 'text', maxlength: 6, placeholder: '예: 380' }));
    box.appendChild(answerNamesHelper(st));
  }
  if (st.type === 'word') box.appendChild(field('정답 단어', st.answer, v => st.answer = v, { type: 'text', maxlength: 30, placeholder: '예: 경기' }));
  if (st.type === 'calc') {
    box.appendChild(field('기록 계산식 (숫자와 + - * / ( )만)', st.expression, v => { st.expression = v; const el = box.querySelector('.calc-result'); if (el) el.textContent = calcText(st); }, { type: 'text', maxlength: 60, placeholder: '예: 54-22-24' }));
    const p = document.createElement('p'); p.className = 'dim calc-result'; p.textContent = calcText(st); box.appendChild(p);
  }
  if (st.type === 'board') box.appendChild(boardFields(st));
  if (st.type === 'hidden') {
    const guide = document.createElement('p'); guide.className = 'dim';
    guide.textContent = '위 단서 문장은 처음부터 보이는 안내입니다. 플레이어가 아래 도구 중 맞는 것을 골라야 숨은 단서가 공개되고, 그 뒤에 숫자 코드를 입력합니다.';
    box.appendChild(guide);
    const l = document.createElement('label'); l.textContent = '숨은 단서를 여는 도구';
    const sel = document.createElement('select');
    Object.entries(B.TOOLS).forEach(([id, t]) => { const o = document.createElement('option'); o.value = id; o.textContent = t.title + ' — ' + t.desc; sel.appendChild(o); });
    sel.value = B.TOOLS[st.tool] ? st.tool : 'magnifier';
    sel.onchange = () => { st.tool = sel.value; save(); refreshShare(false); };
    l.appendChild(sel); box.appendChild(l);
    box.appendChild(field('숨은 단서 (맞는 도구를 골랐을 때만 공개)', st.hiddenClue, v => st.hiddenClue = v, { textarea: true, rows: 3, maxlength: 600, placeholder: '예: 패널 뒤 메모: 삼성 2점, 롯데 7점, NC 4점. 순서대로 눌러라.' }));
    box.appendChild(field('숨은 단서 뒤 정답 숫자 코드 직접 입력 (3~6자리)', st.answer, v => st.answer = v, { type: 'text', maxlength: 6, placeholder: '예: 274' }));
    box.appendChild(answerNamesHelper(st));
  }
  if (st.type === 'choice') {
    const l = document.createElement('label'); l.textContent = '정답 선택지';
    const sel = document.createElement('select');
    const fillChoices = () => {
      sel.innerHTML = '';
      (st.choices || []).forEach((c, i) => { const o = document.createElement('option'); o.value = i; o.textContent = (i + 1) + '. ' + c; sel.appendChild(o); });
      if ((st.correctIndex || 0) >= (st.choices || []).length) st.correctIndex = 0;
      sel.value = String(st.correctIndex || 0);
    };
    box.appendChild(field('선택지 (한 줄에 하나, 2~5개)', (st.choices || []).join('\n'), v => { st.choices = v.split('\n').map(x => x.trim()).filter(Boolean); fillChoices(); }, { textarea: true, rows: 4 }));
    fillChoices();
    sel.onchange = () => { st.correctIndex = Number(sel.value); save(); refreshShare(false); };
    l.appendChild(sel); box.appendChild(l);
  }
  return box;
}

/* 코드판 단계 입력: 기본은 자동 생성(이름 10개 -> 정답 배치+유일해 클루),
   수동 클루 입력은 고급 옵션으로 남긴다. */
function boardPreviewHtml(st) {
  const names = (st.names || []).map(x => String(x).trim()).filter(Boolean);
  if (!st.boardAuto) return '<p class="dim">수동 모드입니다. 위 단서 문장에 배치 규칙을 직접 쓰세요. 유일해는 보장되지 않습니다.</p>';
  const texts = B.boardClueTexts(st);
  if (!texts.length) return '<p class="dim">아직 생성된 코드표가 없습니다. 이름 10개를 확인하고 <b>코드표 자동 생성</b>을 눌러주세요.</p>';
  const answerLine = names.map((n, i) => esc(n) + '=' + esc(String(st.answer || '')[i] || '?')).join(' · ');
  return '<p class="dim"><b>미리보기</b> — 정답 배치: ' + answerLine + '</p>' +
    '<p class="dim">클루 ' + texts.length + '장, 전부 조합하면 배치가 하나로 정해집니다(유일해 보장). 플레이어에게는 아래 클루 카드만 보입니다.</p>' +
    '<ol class="board-clue-list">' + texts.map(t => '<li>' + esc(t) + '</li>').join('') + '</ol>';
}
function boardFields(st) {
  const box = document.createElement('div');
  const guide = document.createElement('p'); guide.className = 'dim';
  guide.textContent = st.boardAuto
    ? '이름 10개를 넣고 코드표 자동 생성을 누르면 정답 배치와 클루가 자동으로 만들어집니다. 마음에 안 들면 다시 뽑으세요. 정답 배치를 직접 바꾸면 클루를 그 배치에 맞게 다시 뽑습니다.'
    : '수동 모드(고급): 이름과 정답 숫자를 직접 정하고, 위 단서 문장에 규칙을 쓰세요.';
  box.appendChild(guide);
  const preview = document.createElement('div');
  preview.className = 'board-preview'; preview.innerHTML = boardPreviewHtml(st);
  const namesField = field(
    st.boardAuto ? '이름 10개 (쉼표로 구분, 기본값은 실제 선수/구단)' : '이름 목록 (쉼표로 구분, 3~10개)',
    (st.names || []).join(', '),
    v => { st.names = v.split(',').map(x => x.trim()).filter(Boolean); preview.innerHTML = boardPreviewHtml(st); },
    { type: 'text', placeholder: B.DEFAULT_BOARD_NAMES.join(', ') });
  box.appendChild(namesField);

  const actions = document.createElement('div'); actions.className = 'actions board-actions';
  const runGenerate = (btn, keepAnswer) => {
    const names = (st.names || []).map(x => String(x).trim()).filter(Boolean);
    const namesOk = names.length === 10 && new Set(names).size === 10;
    btn.disabled = true; btn.textContent = '생성 중…';
    /* 생성에 1초 가까이 걸릴 수 있어 버튼 상태를 먼저 그린 뒤 실행한다. */
    setTimeout(() => {
      try {
        if (keepAnswer) B.regenerateBoardClues(st);
        else B.autoBoardStage(st);
        if (!cleanClue(st)) st.clue = B.AUTO_BOARD_CLUE;
        changed();
        toast(namesOk ? '코드표와 클루를 만들었습니다. 미리보기로 확인하세요.'
          : '이름이 10개가 아니어서 기본 이름(실제 선수/구단)으로 채웠습니다.', namesOk ? 'good' : 'bad');
      } catch (e) {
        btn.disabled = false; btn.textContent = '🎲 코드표 자동 생성';
        toast(e.message || '생성에 실패했습니다. 다시 눌러주세요.', 'bad');
      }
    }, 30);
  };
  const genBtn = document.createElement('button');
  genBtn.type = 'button'; genBtn.className = 'btn primary';
  genBtn.textContent = st.boardAuto && B.boardClueTexts(st).length ? '🎲 다시 뽑기 (새 정답+클루)' : '🎲 코드표 자동 생성';
  genBtn.onclick = () => runGenerate(genBtn, false);
  actions.appendChild(genBtn);
  if (st.boardAuto && B.boardClueTexts(st).length) {
    const clueBtn = document.createElement('button');
    clueBtn.type = 'button'; clueBtn.className = 'btn';
    clueBtn.textContent = '클루만 다시 뽑기 (정답 유지)';
    clueBtn.onclick = () => runGenerate(clueBtn, true);
    actions.appendChild(clueBtn);
  }
  const modeBtn = document.createElement('button');
  modeBtn.type = 'button'; modeBtn.className = 'btn ghost';
  modeBtn.textContent = st.boardAuto ? '수동 입력으로 전환 (고급)' : '자동 생성으로 전환';
  modeBtn.onclick = () => {
    if (st.boardAuto) { st.boardAuto = false; delete st.boardClues; }
    else {
      st.boardAuto = true;
      const names = (st.names || []).map(x => String(x).trim()).filter(Boolean);
      if (names.length !== 10 || new Set(names).size !== 10) st.names = [...B.DEFAULT_BOARD_NAMES];
      if (!cleanClue(st)) st.clue = B.AUTO_BOARD_CLUE;
    }
    changed();
  };
  actions.appendChild(modeBtn);
  box.appendChild(actions);

  /* 정답 배치: 자동 모드에서는 직접 바꾸면 클루를 재생성하고,
     수동 모드에서는 이름 순서대로 서로 다른 숫자를 입력한다. */
  const ansLabel = document.createElement('label');
  ansLabel.textContent = st.boardAuto
    ? '정답 배치 (이름 순서대로 0~9 한 번씩 — 바꾸면 클루 자동 재생성)'
    : '이름 순서대로 정답 숫자 (서로 다르게)';
  const ansInput = document.createElement('input');
  ansInput.type = 'text'; ansInput.maxLength = 10; ansInput.autocomplete = 'off';
  ansInput.placeholder = st.boardAuto ? '자동 생성하면 채워집니다' : '예: 3801';
  ansInput.value = st.answer || '';
  ansInput.addEventListener('input', () => { st.answer = ansInput.value; save(); refreshShare(false); });
  ansInput.addEventListener('change', () => {
    if (!st.boardAuto) return;
    const v = ansInput.value.replace(/[^0-9]/g, '');
    if (v.length !== 10 || new Set(v.split('')).size !== 10) {
      toast('정답 배치는 0~9를 한 번씩 쓰는 10자리여야 합니다.', 'bad'); return;
    }
    st.answer = v;
    runGenerate(genBtn, true);
  });
  ansLabel.appendChild(ansInput);
  box.appendChild(ansLabel);
  box.appendChild(preview);
  return box;
}
function cleanClue(st) { return String(st.clue || '').trim(); }

function calcText(st) {
  const v = B.evalExpression(st.expression);
  return v === null ? '계산식을 확인하세요.' : '계산 결과(정답): ' + Math.round(v);
}
function renderCodeTable() {
  const box = $('#codeTableBox'); box.innerHTML = '';
  const ct = draft.codeTable;
  const selected = ct.names || [];
  const choose = document.createElement('div'); choose.className = 'roster-picker';
  const label = document.createElement('label'); label.htmlFor = 'rosterTeam'; label.textContent = '메인 구단';
  const teamPicker = document.createElement('select'); teamPicker.id = 'rosterTeam';
  teamPicker.append(new Option('구단을 선택하세요', ''));
  for (const [id, name] of Object.entries(R.TEAMS)) teamPicker.append(new Option(name, id));
  teamPicker.value = draft.rosterTeam || '';
  const team = roster?.teams.find(t => t.id === teamPicker.value);
  const teamStatus = document.createElement('p'); teamStatus.className = 'dim tiny'; teamStatus.id = 'rosterStatus';
  teamStatus.textContent = rosterError ? '선수 명단을 불러올 수 없습니다. 직접 추가하거나 새로고침해 주세요.' :
    !roster ? '선수 명단을 가져오는 중…' : team ? `${roster.asOf} 후보 명단 · 정식 등록 명단과 다를 수 있습니다.` : '먼저 구단을 선택하세요. 저장된 이름은 구단을 바꿔도 유지됩니다.';
  teamPicker.setAttribute('aria-describedby', teamStatus.id);
  teamPicker.onchange = () => {
    draft.rosterTeam = teamPicker.value;
    candidates = R.sample(roster?.teams.find(t => t.id === draft.rosterTeam)?.names || []);
    save(); renderCodeTable(); $('#rosterTeam').focus();
  };
  choose.append(label, teamPicker, teamStatus); box.appendChild(choose);
  const headings = (title, detail) => {
    const h = document.createElement('p'); h.className = 'dim roster-heading';
    const b = document.createElement('b'); b.textContent = title;
    h.append(b, ' · ' + detail); box.append(h);
  };
  const applyNames = names => {
    ct.names = names; ct.answer = ''; ct.clues = [];
    save(); renderCodeTable(); renderStages(); refreshShare(false);
  };
  const chip = (name, chosen, onClick) => {
    const b = document.createElement('button'); b.type = 'button';
    b.className = 'name-chip' + (chosen ? ' sel' : '');
    b.textContent = (chosen ? '✓ ' : '') + name;
    b.setAttribute('aria-pressed', String(chosen)); b.onclick = onClick;
    return b;
  };
  if (team) {
    const buttonRow = document.createElement('div'); buttonRow.className = 'roster-actions';
    const reroll = document.createElement('button'); reroll.id = 'rerollRoster'; reroll.type = 'button'; reroll.className = 'btn small ghost'; reroll.textContent = '후보 다시 뽑기';
    reroll.onclick = () => { candidates = R.sample(team.names); renderCodeTable(); $('#rerollRoster').focus(); };
    const quick = document.createElement('button'); quick.type = 'button'; quick.className = 'btn small'; quick.textContent = selected.length ? '후보 10명으로 바꾸기' : '후보 10명 선택';
    quick.onclick = () => {
      if (selected.length && !confirm('지금 선택한 이름과 코드표 조합을 바꿀까요? 단계에서 쓰는 이름 조합도 다시 확인해 주세요.')) return;
      applyNames(candidates.slice(0, 10));
    };
    buttonRow.append(reroll, quick); box.appendChild(buttonRow);
    headings('선수 후보', '이름을 눌러 추가');
    const pool = document.createElement('div'); pool.className = 'name-pool'; pool.id = 'rosterCandidates';
    for (const name of candidates) {
      const chosen = selected.includes(name);
      const b = chip(name, chosen, () => {
        if (selected.length >= 10) return toast('선택한 이름에서 하나를 빼고 추가하세요.', 'bad');
        applyNames([...selected, name]);
      });
      b.disabled = chosen;
      pool.appendChild(b);
    }
    box.appendChild(pool);
    const source = document.createElement('details'); source.className = 'dim tiny roster-sources';
    const summary = document.createElement('summary'); summary.textContent = '명단 출처 및 이용 조건'; source.append(summary);
    team.sources.forEach((url, index) => {
      const link = document.createElement('a'); link.href = url; link.textContent = `출처 ${index + 1} (${new URL(url).hostname})`;
      link.target = '_blank'; link.rel = 'noopener noreferrer'; source.append(link);
    });
    const license = document.createElement('a'); license.href = 'https://creativecommons.org/licenses/by-sa/4.0/'; license.textContent = 'CC BY-SA 4.0'; source.append(license);
    box.appendChild(source);
  }
  headings('선택한 이름', `${selected.length}/10 · 누르면 빼기`);
  if (selected.length) {
    const pool = document.createElement('div'); pool.className = 'name-pool'; pool.id = 'rosterSelected';
    selected.forEach(name => pool.append(chip(name, true, () => applyNames(selected.filter(n => n !== name)))));
    box.appendChild(pool);
  }
  const customRow = document.createElement('div'); customRow.className = 'custom-name-row';
  const customInput = document.createElement('input');
  customInput.type = 'text'; customInput.maxLength = 20; customInput.placeholder = '직접 이름 추가 (예: 우리 팀 주장)';
  const customBtn = document.createElement('button');
  customBtn.type = 'button'; customBtn.className = 'btn'; customBtn.textContent = '이름 추가';
  customBtn.onclick = () => {
    const name = customInput.value.trim();
    if (!name) return toast('추가할 이름을 입력하세요.', 'bad');
    if (selected.includes(name)) return toast('이미 선택한 이름입니다.', 'bad');
    if (selected.length >= 10) return toast('이름은 10개까지입니다. 하나를 빼고 추가하세요.', 'bad');
    applyNames([...selected, name]);
  };
  customRow.append(customInput, customBtn); box.appendChild(customRow);

  const texts = B.codeTableClueTexts(draft);
  const actions = document.createElement('div'); actions.className = 'actions board-actions';
  const runGen = (btn, keepAnswer) => {
    if ((ct.names || []).length !== 10) return toast('이름 10개를 먼저 선택하세요.', 'bad');
    btn.disabled = true; btn.textContent = '생성 중…';
    setTimeout(() => {
      try {
        if (keepAnswer) B.regenerateCodeTableClues(draft); else B.autoCodeTable(draft);
        save(); renderCodeTable(); renderStages(); refreshShare(false);
        toast('코드표 조합과 클루 카드를 만들었습니다. 미리보기로 확인하세요.', 'good');
      } catch (e) { btn.disabled = false; toast(e.message || '생성에 실패했습니다.', 'bad'); renderCodeTable(); }
    }, 30);
  };
  const genBtn = document.createElement('button');
  genBtn.type = 'button'; genBtn.className = 'btn primary';
  genBtn.textContent = texts.length ? '🎲 2) 코드표 조합 다시 뽑기 (새 정답+클루)' : '🎲 2) 코드표 조합 + 클루 카드 자동 생성';
  genBtn.disabled = selected.length !== 10;
  genBtn.onclick = () => runGen(genBtn, false);
  actions.appendChild(genBtn);
  if (texts.length) {
    const clueBtn = document.createElement('button');
    clueBtn.type = 'button'; clueBtn.className = 'btn'; clueBtn.textContent = '클루 카드만 다시 뽑기 (정답 배치 유지)';
    clueBtn.onclick = () => runGen(clueBtn, true);
    actions.appendChild(clueBtn);
  }
  box.appendChild(actions);

  const preview = document.createElement('div'); preview.className = 'board-preview';
  if (!texts.length) {
    preview.innerHTML = '<p class="dim"><b>3) 미리보기</b> — 아직 조합이 없습니다. 이름 10개를 고르고 위 버튼을 누르면 정답 배치와 클루 카드가 여기 그대로 표시됩니다.</p>';
  } else {
    const rows = ct.names.map((n, i) => '<span class="ct-cell">' + esc(n) + ' <b>' + esc(ct.answer[i]) + '</b></span>').join('');
    preview.innerHTML = '<p class="dim"><b>3) 미리보기 — 정답 배치</b> (만드는 사람만 봅니다. 플레이어에게는 아래 클루 카드만 보입니다)</p>' +
      '<div class="ct-grid">' + rows + '</div>' +
      '<p class="dim">클루 카드 ' + texts.length + '장 — 전부 조합하면 배치가 하나로 정해집니다(유일해 보장).</p>' +
      '<div class="clue-cards">' + texts.map(t => '<div class="clue-card">' + esc(t) + '</div>').join('') + '</div>';
  }
  box.appendChild(preview);
}

/* 단계 정답 이름 조합 도우미: 코드표 이름을 눌러 순서대로 고르면 숫자로 자동 변환된다. */
function answerNamesHelper(st) {
  const box = document.createElement('div'); box.className = 'answer-names';
  const names = draft.codeTable.names || [];
  const chosen = Array.isArray(st.answerNames) ? st.answerNames : [];
  const head = document.createElement('p'); head.className = 'dim';
  head.innerHTML = chosen.length
    ? '이름 조합 정답: <b>' + chosen.map(esc).join(' → ') + '</b> = 코드표 숫자 <b>' + esc(B.namesToCode(draft, chosen)) + '</b> (단서 문장에 이 이름들을 찾을 근거를 쓰세요)'
    : '또는 코드표 이름 조합으로 정답을 고르세요. 이름을 순서대로 누르면 코드표 숫자로 자동 변환됩니다.';
  box.appendChild(head);
  const pool = document.createElement('div'); pool.className = 'name-pool';
  names.forEach(name => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'name-chip small-chip';
    const digit = B.codeTableMap(draft)[name];
    b.textContent = name + (digit !== undefined ? ' (' + digit + ')' : '');
    b.onclick = () => {
      st.answerNames = Array.isArray(st.answerNames) ? st.answerNames : [];
      if (st.answerNames.length >= 6) return toast('이름 조합은 최대 6개입니다.', 'bad');
      st.answerNames.push(name); changed();
    };
    pool.appendChild(b);
  });
  box.appendChild(pool);
  if (chosen.length) {
    const row = document.createElement('div'); row.className = 'actions';
    const undo = document.createElement('button'); undo.type = 'button'; undo.className = 'btn small ghost'; undo.textContent = '마지막 이름 빼기';
    undo.onclick = () => { st.answerNames.pop(); if (!st.answerNames.length) delete st.answerNames; changed(); };
    const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'btn small ghost'; clear.textContent = '이름 조합 지우고 숫자 직접 입력';
    clear.onclick = () => { delete st.answerNames; changed(); };
    row.append(undo, clear); box.appendChild(row);
  }
  return box;
}

function renderStages() {
  const box = $('#stages'); box.innerHTML = '';
  draft.stages.forEach((st, i) => {
    const sec = document.createElement('section'); sec.className = 'stage';
    const head = document.createElement('div'); head.className = 'stage-head';
    head.innerHTML = '<h3>' + (i + 1) + '단계 · ' + esc(st.lock || '자물쇠') + '</h3>';
    const tools = document.createElement('div'); tools.className = 'stage-tools';
    [['↑ 위로', () => move(i, -1), i === 0], ['↓ 아래로', () => move(i, 1), i === draft.stages.length - 1],
     ['복제', () => { if (draft.stages.length >= B.MAX_STAGES) return toast('단계는 최대 ' + B.MAX_STAGES + '개입니다.', 'bad'); draft.stages.splice(i + 1, 0, JSON.parse(JSON.stringify(st))); changed(); }, false],
     ['삭제', () => { if (draft.stages.length <= 1) return toast('단계가 최소 1개 필요합니다.', 'bad'); draft.stages.splice(i, 1); changed(); }, false]
    ].forEach(([label, fn, dis]) => {
      const b = document.createElement('button'); b.className = 'btn small ghost'; b.textContent = label; b.disabled = !!dis; b.onclick = fn; tools.appendChild(b);
    });
    head.appendChild(tools); sec.appendChild(head);
    sec.appendChild(bgPicker(st.bg, id => { st.bg = id; changed(); }, '방 배경'));
    const grid = document.createElement('div'); grid.className = 'grid2';
    grid.appendChild(field('자물쇠 이름', st.lock, v => st.lock = v, { type: 'text', maxlength: 30, placeholder: '예: 금고' }));
    const typeLabel = document.createElement('label'); typeLabel.textContent = '퍼즐 틀';
    const sel = document.createElement('select');
    Object.entries(B.PUZZLE_TYPES).forEach(([id, t]) => { const o = document.createElement('option'); o.value = id; o.textContent = t.title; sel.appendChild(o); });
    sel.value = st.type;
    sel.onchange = () => { st.type = sel.value; ensureTypeDefaults(st); changed(); };
    typeLabel.appendChild(sel);
    const desc = document.createElement('p'); desc.className = 'type-desc'; desc.textContent = B.PUZZLE_TYPES[st.type].desc;
    typeLabel.appendChild(desc); grid.appendChild(typeLabel); sec.appendChild(grid);
    sec.appendChild(field('단서 문장', st.clue, v => st.clue = v, { textarea: true, rows: 3, maxlength: 600, placeholder: '플레이어가 읽고 정답을 추리할 단서를 쓰세요.' }));
    sec.appendChild(typeFields(st, () => changed(false)));
    sec.appendChild(field('힌트 (선택)', st.hint, v => st.hint = v, { type: 'text', maxlength: 300, placeholder: '막힌 사람을 위한 짧은 힌트' }));
    const rewardBox = document.createElement('div'); rewardBox.className = 'reward-box';
    const rewardHead = document.createElement('p'); rewardHead.className = 'dim';
    rewardHead.innerHTML = '<b>🎁 이 단계를 열면 얻는 것 (다음 단계에서 활용)</b>' +
      (i < draft.stages.length - 1 ? ' — 예: 금고 안 열쇠·메모가 서랍 단계 단서가 됩니다.' : ' — 마지막 단계 보상/엔딩 아이템입니다.');
    rewardBox.appendChild(rewardHead);
    rewardBox.appendChild(field('보상 아이템 이름', st.rewardTitle, v => st.rewardTitle = v, { type: 'text', maxlength: 40, placeholder: '예: 황동 열쇠와 메모' }));
    rewardBox.appendChild(field('보상 내용 (다음 단계에 쓸 클루)', st.rewardBody, v => st.rewardBody = v, { textarea: true, rows: 2, maxlength: 400, placeholder: '예: 금고 안 메모: 서랍 코드 첫째 자리는 코드표에서 박철순의 숫자다.' }));
    sec.appendChild(rewardBox);
    box.appendChild(sec);
  });
}
function ensureTypeDefaults(st) {
  if (st.type === 'board' && !st.boardAuto && !(st.names && st.names.length)) {
    /* 새 코드판은 자동 생성 기본: 이름 10개 기본값, 버튼을 누르면 정답+클루 생성 */
    st.names = [...B.DEFAULT_BOARD_NAMES];
    st.boardAuto = true;
    st.answer = '';
    delete st.boardClues;
    if (!cleanClue(st)) st.clue = B.AUTO_BOARD_CLUE;
  }
  if (st.type === 'hidden') {
    if (!B.TOOLS[st.tool]) st.tool = 'driver';
    st.hiddenClue = st.hiddenClue || '패널 뒤 메모: 삼성 2점, 롯데 7점, NC 4점. 세 팀의 점수를 순서대로 눌러라.';
    if (!/^[0-9]{3,6}$/.test(String(st.answer || ''))) st.answer = '274';
  }
  if (st.type === 'choice') { st.choices = st.choices && st.choices.length ? st.choices : ['보기 1', '보기 2', '보기 3']; st.correctIndex = st.correctIndex || 0; }
  if (st.type === 'calc') st.expression = st.expression || '6+4+2';
  if (st.type === 'code') st.answer = st.answer || '380';
  if (st.type === 'word') st.answer = st.answer || '';
}
function move(i, d) { const j = i + d; if (j < 0 || j >= draft.stages.length) return; [draft.stages[i], draft.stages[j]] = [draft.stages[j], draft.stages[i]]; changed(); }
function changed(rerender = true) { save(); if (rerender) renderStages(); refreshShare(false); }
let account = null, busy = false, share = '';
function link(id) { return new URL('/play.html?room=' + encodeURIComponent(id), location.origin).href; }
async function api(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw Error((data.errors || [data.error]).filter(Boolean).join(' / ') || '다시 시도해 주세요.');
  return data;
}
function refreshShare(showToast) {
  const v = B.validateDraft(draft);
  const box = $('#validation');
  let html = '';
  if (v.errors.length) html += '<div class="validation err"><b>공유 전에 고쳐야 해요.</b><ul>' + v.errors.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
  if (v.warnings.length) html += '<div class="validation warn"><b>플레이 전 점검해 주세요.</b><ul>' + v.warnings.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
  if (!v.errors.length && !v.warnings.length) html += '<div class="validation ok"><b>검증 통과.</b> 미리보기로 직접 풀어본 뒤 공유하세요.</div>';
  box.innerHTML = html;
  $('#previewBtn').disabled = $('#publishBtn').disabled = !v.ok || !account?.signedIn || busy;
  $('#copyBtn').disabled = !share;
  if (showToast) toast(v.ok ? '검증 통과! 미리보기로 풀어보세요.' : '고쳐야 할 항목이 있습니다.', v.ok ? 'good' : 'bad');
  return v;
}
async function loadRooms() {
  $('#myRooms').replaceChildren();
  if (!account?.signedIn) { $('#myRoomsStatus').textContent = '로그인하면 표시됩니다.'; return; }
  try {
    const { rooms } = await api('/api/maker/rooms');
    $('#myRoomsStatus').textContent = rooms.length ? rooms.length + '개 저장됨 · 최대 30개' : '아직 저장한 방이 없습니다.';
    for (const r of rooms) {
      const item = document.createElement('li'), a = document.createElement('a'), del = document.createElement('button');
      a.href = link(r.id); a.textContent = (r.published ? '[공유] ' : '[나만] ') + r.title;
      del.type = 'button'; del.className = 'btn small ghost'; del.textContent = '삭제';
      del.addEventListener('click', async () => {
        if (!confirm('이 방과 공유 링크를 삭제할까요?')) return;
        try {
          await api('/api/maker/rooms/' + encodeURIComponent(r.id), { method: 'DELETE' });
          if (share === a.href) { share = ''; $('#shareLink').value = ''; $('#linkInfo').textContent = ''; refreshShare(false); }
          await loadRooms();
        } catch (e) { toast(e.message, 'bad'); }
      });
      item.append(a, ' ', del); $('#myRooms').append(item);
    }
  } catch (e) { $('#myRoomsStatus').textContent = e.message; }
}
async function loadAccount() {
  try {
    account = await api('/api/account');
    const failed = new URLSearchParams(location.search).get('login') === 'failed';
    $('#accountStatus').textContent = account.signedIn ? 'Google 로그인 완료 · 이름과 이메일은 게임에 표시되지 않습니다.' :
      (failed ? '로그인이 완료되지 않았습니다. 다시 시도해 주세요.' : account.loginAvailable ? '저장하거나 공유하려면 Google로 로그인하세요. 초안은 이 브라우저에서 계속 편집할 수 있습니다.' : '이 서버에 Google 로그인이 아직 설정되지 않았습니다.');
    $('#googleLogin').hidden = !account.loginAvailable || account.signedIn;
    $('#signOut').hidden = !account.signedIn;
  } catch (e) { account = null; $('#accountStatus').textContent = '서버에 연결할 수 없습니다. 새로고침해 주세요.'; }
  refreshShare(false); await loadRooms();
}
async function saveRoom(published) {
  if (busy || !account?.signedIn || !refreshShare(false).ok) return;
  if (published && !confirm('링크를 아는 누구나 이 방을 열 수 있습니다. 지금 공유용 방을 만들까요?')) return;
  busy = true; refreshShare(false);
  try {
    const r = await api('/api/maker/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft, published }) });
    if (!published) { location.assign(link(r.id)); return; }
    share = link(r.id); $('#shareLink').value = share;
    $('#linkInfo').textContent = '공유용 방이 저장됐습니다. 링크를 받은 사람은 로그인 없이 열 수 있습니다.';
    toast('공유용 방을 만들었습니다.', 'good'); await loadRooms();
  } catch (e) { toast(e.message, 'bad'); }
  finally { busy = false; refreshShare(false); }
}
function bindInfo() {
  $('#title').value = draft.title || ''; $('#intro').value = draft.intro || ''; $('#minutes').value = draft.minutes || 15;
  $('#title').oninput = e => { draft.title = e.target.value; save(); refreshShare(false); };
  $('#intro').oninput = e => { draft.intro = e.target.value; save(); refreshShare(false); };
  $('#minutes').oninput = e => { draft.minutes = Number(e.target.value); save(); refreshShare(false); };
}
$('#addStage').onclick = () => {
  if (draft.stages.length >= B.MAX_STAGES) return toast('단계는 최대 ' + B.MAX_STAGES + '개입니다.', 'bad');
  draft.stages.push({ bg: 'room-manager', lock: '자물쇠', type: 'code', clue: '', hint: '', answer: '123', rewardTitle: '', rewardBody: '' });
  changed();
};
$('#validateBtn').onclick = () => refreshShare(true);
$('#previewBtn').onclick = () => saveRoom(false);
$('#publishBtn').onclick = () => saveRoom(true);
$('#copyBtn').onclick = async () => {
  if (!share) return;
  try { await navigator.clipboard.writeText(share); toast('공유 링크를 복사했습니다.', 'good'); }
  catch (e) { $('#shareLink').select(); toast('선택된 링크를 복사하세요.', 'good'); }
};
$('#googleLogin').onclick = async () => {
  $('#googleLogin').disabled = true;
  try { location.assign((await api('/account/google/start', { method: 'POST' })).url); }
  catch (e) { toast(e.message, 'bad'); $('#googleLogin').disabled = false; }
};
$('#signOut').onclick = async () => {
  try { await api('/api/account/logout', { method: 'POST' }); share = ''; $('#shareLink').value = ''; $('#linkInfo').textContent = ''; await loadAccount(); }
  catch (e) { toast(e.message, 'bad'); }
};
$('#resetBtn').onclick = () => { draft = B.defaultDraft(); candidates = []; bindInfo(); renderCover(); renderCodeTable(); renderStages(); save(); refreshShare(false); toast('예시 게임으로 초기화했습니다.'); };
bindInfo(); renderCover(); renderCodeTable(); renderStages(); refreshShare(false); loadAccount();
(async () => {
  try {
    roster = R.validate(await api('/api/rosters'));
    candidates = R.sample(roster.teams.find(t => t.id === draft.rosterTeam)?.names || []);
  } catch (_) { rosterError = true; }
  renderCodeTable();
})();
