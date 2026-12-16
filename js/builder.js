'use strict';
const B = window.KboBuilder;
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
let draft;
try { draft = JSON.parse(localStorage.getItem('kbo-builder-draft') || 'null') || B.defaultDraft(); }
catch (e) { draft = B.defaultDraft(); }
if (!Array.isArray(draft.stages) || !draft.stages.length) draft = B.defaultDraft();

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
  if (st.type === 'code') box.appendChild(field('정답 숫자 코드 (3~6자리)', st.answer, v => st.answer = v, { type: 'text', maxlength: 6, placeholder: '예: 380' }));
  if (st.type === 'word') box.appendChild(field('정답 단어', st.answer, v => st.answer = v, { type: 'text', maxlength: 30, placeholder: '예: 경기' }));
  if (st.type === 'calc') {
    box.appendChild(field('기록 계산식 (숫자와 + - * / ( )만)', st.expression, v => { st.expression = v; const el = box.querySelector('.calc-result'); if (el) el.textContent = calcText(st); }, { type: 'text', maxlength: 60, placeholder: '예: 54-22-24' }));
    const p = document.createElement('p'); p.className = 'dim calc-result'; p.textContent = calcText(st); box.appendChild(p);
  }
  if (st.type === 'board') {
    box.appendChild(field('이름 목록 (쉼표로 구분, 3~6개) — 실제 구단명 대신 가상 이름 권장', (st.names || []).join(', '), v => st.names = v.split(',').map(x => x.trim()).filter(Boolean), { type: 'text', placeholder: '예: 네이비팀, 레드팀, 그린팀, 골드팀' }));
    box.appendChild(field('이름 순서대로 정답 숫자 (서로 다르게)', st.answer, v => st.answer = v, { type: 'text', maxlength: 6, placeholder: '예: 3801' }));
  }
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
    box.appendChild(field('숨은 단서 (맞는 도구를 골랐을 때만 공개)', st.hiddenClue, v => st.hiddenClue = v, { textarea: true, rows: 3, maxlength: 600, placeholder: '예: 패널 뒤 메모: 네이비팀 2점, 레드팀 7점, 그린팀 4점. 순서대로 눌러라.' }));
    box.appendChild(field('숨은 단서 뒤 정답 숫자 코드 (3~6자리)', st.answer, v => st.answer = v, { type: 'text', maxlength: 6, placeholder: '예: 274' }));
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
function calcText(st) {
  const v = B.evalExpression(st.expression);
  return v === null ? '계산식을 확인하세요.' : '계산 결과(정답): ' + Math.round(v);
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
    box.appendChild(sec);
  });
}
function ensureTypeDefaults(st) {
  if (st.type === 'board') { st.names = st.names && st.names.length ? st.names : ['네이비팀', '레드팀', '그린팀', '골드팀']; st.answer = st.answer || '3801'; }
  if (st.type === 'hidden') {
    if (!B.TOOLS[st.tool]) st.tool = 'driver';
    st.hiddenClue = st.hiddenClue || '패널 뒤 메모: 네이비팀 2점, 레드팀 7점, 그린팀 4점. 세 팀의 점수를 순서대로 눌러라.';
    if (!/^[0-9]{3,6}$/.test(String(st.answer || ''))) st.answer = '274';
  }
  if (st.type === 'choice') { st.choices = st.choices && st.choices.length ? st.choices : ['보기 1', '보기 2', '보기 3']; st.correctIndex = st.correctIndex || 0; }
  if (st.type === 'calc') st.expression = st.expression || '6+4+2';
  if (st.type === 'code') st.answer = st.answer || '380';
  if (st.type === 'word') st.answer = st.answer || '';
}
function move(i, d) { const j = i + d; if (j < 0 || j >= draft.stages.length) return; [draft.stages[i], draft.stages[j]] = [draft.stages[j], draft.stages[i]]; changed(); }
function changed(rerender = true) { save(); if (rerender) renderStages(); refreshShare(false); }
function playBase() { return location.href.replace(/builder\.html.*$/, 'play.html'); }
function refreshShare(showToast) {
  const v = B.validateDraft(draft);
  const box = $('#validation');
  let html = '';
  if (v.errors.length) html += '<div class="validation err"><b>공유 전에 고쳐야 해요.</b><ul>' + v.errors.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
  if (v.warnings.length) html += '<div class="validation warn"><b>풀 수 없을 수 있는 설정이에요.</b><ul>' + v.warnings.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
  if (!v.errors.length && !v.warnings.length) html += '<div class="validation ok"><b>검증 통과.</b> 미리보기로 직접 풀어본 뒤 공유하세요.</div>';
  box.innerHTML = html;
  if (v.ok) {
    const s = B.shareUrl(playBase(), draft);
    $('#shareLink').value = s.url;
    $('#linkInfo').textContent = '링크 길이 ' + s.url.length + '자' + (s.tooLong ? ' — 너무 깁니다. 단서를 줄이거나 단계를 줄이세요.' : ' — 메신저 공유에 무리 없는 길이입니다.');
    $('#copyBtn').disabled = s.tooLong; $('#previewBtn').disabled = false;
  } else {
    $('#shareLink').value = ''; $('#linkInfo').textContent = '';
    $('#copyBtn').disabled = true; $('#previewBtn').disabled = true;
  }
  if (showToast) toast(v.ok ? '검증 통과! 미리보기로 풀어보세요.' : '고쳐야 할 항목이 있습니다.', v.ok ? 'good' : 'bad');
  return v;
}
function bindInfo() {
  $('#title').value = draft.title || ''; $('#intro').value = draft.intro || ''; $('#minutes').value = draft.minutes || 15;
  $('#title').addEventListener('input', e => { draft.title = e.target.value; save(); refreshShare(false); });
  $('#intro').addEventListener('input', e => { draft.intro = e.target.value; save(); refreshShare(false); });
  $('#minutes').addEventListener('input', e => { draft.minutes = Number(e.target.value); save(); refreshShare(false); });
}
$('#addStage').onclick = () => {
  if (draft.stages.length >= B.MAX_STAGES) return toast('단계는 최대 ' + B.MAX_STAGES + '개입니다.', 'bad');
  draft.stages.push({ bg: 'room-manager', lock: '자물쇠', type: 'code', clue: '', hint: '', answer: '123' });
  changed();
};
$('#validateBtn').onclick = () => refreshShare(true);
$('#previewBtn').onclick = () => { const v = refreshShare(false); if (!v.ok) return toast('검증을 먼저 통과하세요.', 'bad'); window.open($('#shareLink').value, '_blank'); };
$('#copyBtn').onclick = async () => {
  const v = refreshShare(false); if (!v.ok) return toast('검증을 먼저 통과하세요.', 'bad');
  const url = $('#shareLink').value;
  try { await navigator.clipboard.writeText(url); toast('공유 링크를 복사했습니다.', 'good'); }
  catch (e) { $('#shareLink').select(); document.execCommand('copy'); toast('공유 링크를 복사했습니다.', 'good'); }
};
$('#resetBtn').onclick = () => { draft = B.defaultDraft(); bindInfo(); renderCover(); renderStages(); save(); refreshShare(false); toast('예시 게임으로 초기화했습니다.'); };
bindInfo(); renderCover(); renderStages(); refreshShare(false);
