'use strict';
const $ = s => document.querySelector(s);
const { validate, TEAMS } = window.KboRoster;
let pending = null;
async function request(url, options) {
  const r = await fetch(url, options);
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '다시 시도해 주세요.');
  return data;
}
$('#adminLogin').onclick = async () => {
  $('#adminLogin').disabled = true;
  try { location.assign((await request('/account/google/start?mode=roster', { method: 'POST' })).url); }
  catch (e) { $('#adminStatus').textContent = e.message; $('#adminLogin').disabled = false; }
};
$('#adminLogout').onclick = async () => {
  try { await request('/api/account/logout', { method: 'POST' }); location.assign('/roster-admin.html'); }
  catch (e) { $('#adminStatus').textContent = e.message; }
};
$('#adminFile').onchange = async () => {
  const picked = $('#adminFile').files[0];
  pending = null; $('#adminApply').disabled = true; $('#adminPreview').textContent = '';
  if (!picked) return;
  try {
    if (picked.size > 131072) throw Error('128KB 이하 JSON을 선택하세요.');
    const snapshot = validate(JSON.parse(await picked.text()));
    if (picked !== $('#adminFile').files[0]) return;
    pending = snapshot;
    $('#adminPreview').textContent = `${pending.asOf} · ` + pending.teams.map(t => `${TEAMS[t.id]} ${t.names.length}명`).join(' · ');
    $('#adminApply').disabled = false;
  } catch (e) { if (picked === $('#adminFile').files[0]) $('#adminPreview').textContent = e.message; }
};
$('#adminApply').onclick = async () => {
  if (!pending || !confirm('10개 구단의 후보 명단을 바꿀까요?')) return;
  const snapshot = pending;
  $('#adminApply').disabled = true; $('#adminFile').disabled = true;
  try {
    await request('/api/roster-admin/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot) });
    pending = null; $('#adminFile').value = ''; $('#adminPreview').textContent = '명단을 저장했습니다. 새로 연 제작기에 적용됩니다.';
  } catch (e) { $('#adminPreview').textContent = e.message; $('#adminApply').disabled = false; }
  finally { $('#adminFile').disabled = false; }
};
(async () => {
  try {
    const { available, authorized } = await request('/api/roster-admin/account');
    const login = new URLSearchParams(location.search).get('login');
    $('#adminStatus').textContent = authorized ? '관리자 계정으로 로그인되었습니다.' : !available ? '명단 관리자 로그인이 설정되지 않았습니다.' :
      login === 'denied' ? '등록된 관리자 계정만 명단을 갱신할 수 있습니다.' : login === 'failed' ? '로그인에 실패했습니다. 다시 시도하세요.' : '등록된 Google 관리자 계정으로 로그인하세요.';
    $('#adminLogin').hidden = !available || authorized;
    $('#adminPanel').hidden = $('#adminLogout').hidden = !authorized;
  } catch (e) { $('#adminStatus').textContent = '관리자 로그인 상태를 확인할 수 없습니다.'; }
})();
