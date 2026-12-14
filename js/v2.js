'use strict';
/* KBO 방탈출 v2 — 기획 근거: v2 기획안(2026-11-22) + 화면 계획안 시안 B(2026-12-05)
   4자물쇠 순차 개방, 방만의 코드표, 판마다 무작위 생성, 힌트 사다리, 오답 페널티. */
const $=s=>document.querySelector(s);
const rnd=n=>Math.floor(Math.random()*n);
const pick=a=>a[rnd(a.length)];
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=rnd(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};

const WINS=[
 {y:1982,opp:'삼성',mvp:'김유동'},{y:1995,opp:'롯데',mvp:null},{y:2001,opp:'삼성',mvp:null},
 {y:2015,opp:'삼성',mvp:'정수빈'},{y:2016,opp:'NC',mvp:null},{y:2019,opp:'키움',mvp:'오재일'}];
const MVPS=WINS.filter(w=>w.mvp);
const INITIALS={'박철순':'ㅂㅊㅅ','김영신':'ㄱㅇㅅ','김유동':'ㄱㅇㄷ','정수빈':'ㅈㅅㅂ','오재일':'ㅇㅈㅇ','김동주':'ㄱㄷㅈ'};
const ENTRIES=['박철순','김영신','김유동','정수빈','오재일','김동주','삼성','롯데','NC','키움'];

let G=null;

function genGame(){
  const digits=shuffle([0,1,2,3,4,5,6,7,8,9]);
  const code={};ENTRIES.forEach((e,i)=>code[e]=digits[i]);
  const roster=shuffle(ENTRIES); // 명단 순서도 판마다 다름
  const D=e=>code[e];
  const stages=[];

  /* 1단계 금고 */
  let s1a; // 소거 추리
  for(let t=0;t<200&&!s1a;t++){
    const target=pick(WINS);
    const cands=shuffle([target,...shuffle(WINS.filter(w=>w!==target)).slice(0,3)]);
    const clues=[];
    clues.push(target.opp==='삼성'?'우승 상대는 삼성이다.':'우승 상대는 삼성이 아니다.');
    clues.push(target.y>=2000?'우승 연도는 2000년 이후다.':'우승 연도는 2000년 이전이다.');
    clues.push(target.y%2===0?'우승 연도는 짝수 해다.':'우승 연도는 홀수 해다.');
    const left=cands.filter(w=>
      (target.opp==='삼성'?w.opp==='삼성':w.opp!=='삼성')&&
      (target.y>=2000?w.y>=2000:w.y<2000)&&
      (w.y%2===target.y%2));
    if(left.length===1&&left[0]===target)
      s1a={icon:'📰',title:'신문 스크랩 뭉치',type:'소거 추리',
        body:`우승 연도 후보가 네 장 붙어 있다.\n\n${cands.map(w=>`· ${w.y}년`).join('\n')}\n\n메모: “${clues.join(' ')}”\n\n조건에 맞는 해는 하나뿐이다. 그 해의 우승 상대를 코드표에서 찾아라. 그 숫자가 금고 첫째 자리다.`,
        digit:D(target.opp)};
  }
  const formulas=[['박철순의 24승에서 22연승을 빼면',2],['우승 6회에서 24승과 22연승의 차이를 빼면',4],
    ['22연승에서 우승 6회를 두 번 빼면',10],['영구결번 54에서 21을 빼고, 다시 22연승을 빼면',11-1],
    ['24승에서 우승 6회를 빼고 22연승을 다시 빼면',-4]];
  let f=pick(formulas.filter(x=>x[1]>=1&&x[1]<=10));
  const s1b={icon:'🧾',title:'기록 계산 메모',type:'기록 셈',
    body:`“${f[0]} 몇이 되는가. 그 순서의 이름을 벽 명단에서 찾아라.”\n\n벽 명단:\n${roster.map((n,i)=>`${i+1}. ${n}`).join('\n')}\n\n찾은 이름을 코드표에서 조회한 숫자가 금고 둘째 자리다.`,
    digit:D(roster[f[1]-1])};
  const iniName=pick(Object.keys(INITIALS));
  const s1c={icon:'🪧',title:'초성 포스터',type:'초성 복원',
    body:`포스터에 초성만 적혀 있다.\n\n「 ${INITIALS[iniName]} 」\n\n벽 명단에서 이 초성의 이름을 찾아 코드표 숫자를 확인하라. 금고 셋째 자리다.\n\n벽 명단:\n${roster.map((n,i)=>`${i+1}. ${n}`).join('\n')}`,
    digit:D(iniName)};
  stages.push({lock:'금고',zone:'구역 1 · 금고',props:[s1a,s1b,s1c],
    hints:['세 단서는 각각 한 자리씩을 정한다. 신문은 소거, 메모는 계산, 포스터는 초성이다.',
           '숫자는 기록 자체가 아니라 코드표에서 나온다. 이름을 먼저 확정하고 표를 봐라.',
           '신문 조건으로 연도를 하나로 좁히고, 계산 결과 순서의 이름과 초성의 이름을 각각 코드표에서 조회하라.']});

  /* 2단계 서랍 */
  const falseYear=pick(MVPS);
  const wrongName=pick(MVPS.filter(m=>m!==falseYear)).mvp;
  const cards=shuffle(MVPS.map(m=>({y:m.y,name:m===falseYear?wrongName:m.mvp,lie:m===falseYear})));
  const s2a={icon:'🎙️',title:'선수 증언 카드 3장',type:'거짓말쟁이 한 명',
    body:`한국시리즈 MVP 증언 카드 세 장 중 딱 한 장만 거짓말이다.\n\n${cards.map((c,i)=>`카드 ${'ABC'[i]}: “${c.y}년 한국시리즈 MVP는 ${c.name}이다.”`).join('\n')}\n\n거짓 카드가 가리키는 해의 진짜 MVP를 코드표에서 조회하라. 서랍 첫째 자리다.\n(참고 명판: ${MVPS.map(m=>`${m.y} ${m.mvp}`).join(' · ')})`,
    digit:D(falseYear.mvp)};
  const subset=shuffle(WINS).slice(0,4).sort((a,b)=>a.y-b.y);
  const nth=1+rnd(4);
  const s2b={icon:'🏆',title:'트로피 선반 메모',type:'순서 논리',
    body:`트로피 네 개가 연도순이 아닌 순서로 놓여 있다: ${shuffle(subset).map(w=>w.y+'년').join(', ')}.\n\n이 중 ${nth}번째로 이른 우승의 상대를 코드표에서 조회하라. 서랍 둘째 자리다.`,
    digit:D(subset[nth-1].opp)};
  const rowYear=pick(MVPS);
  const s2c={icon:'📊',title:'기록 좌표표',type:'좌표 읽기',
    body:`표에서 ${rowYear.y}년 행과 MVP 열이 만나는 칸의 이름을 코드표에서 조회하라. 서랍 셋째 자리다.\n\n${'연도 | 우승 상대 | MVP'}\n${MVPS.map(m=>`${m.y} | ${m.opp} | ${m.mvp}`).join('\n')}`,
    digit:D(rowYear.mvp)};
  stages.push({lock:'서랍',zone:'구역 2 · 서랍 책상',props:[s2a,s2b,s2c],
    hints:['증언은 명판과 대조하면 거짓이 드러난다. 트로피는 연도순으로 다시 세워라.',
           '거짓 카드의 해를 먼저 찾고, 그 해의 진짜 MVP를 확인하라.',
           '표는 행과 열이 만나는 칸 하나만 읽으면 된다. 세 이름 모두 코드표로 바꿔라.']});

  /* 3단계 캐비닛 */
  const contra=pick(WINS);
  const fakeOpp=pick(['삼성','롯데','NC','키움'].filter(o=>o!==contra.opp));
  const s3a={icon:'🗞️',title:'어긋나는 두 기록',type:'모순 찾기',
    body:`신문 스크랩: “${contra.y}년 한국시리즈 상대는 ${fakeOpp}이었다.”\n명판: “${contra.y}년 우승, 상대 ${contra.opp}.”\n\n벽에 붙은 규칙: “신문과 명판이 어긋나면 명판이 맞다.”\n맞는 상대를 코드표에서 조회하라. 캐비닛 첫째 자리다.`,
    digit:D(contra.opp)};
  const flagCount=3+rnd(7);
  const s3b={icon:'🚩',title:'응원 깃발 줄',type:'세기',
    body:`캐비닛 유리 너머로 응원 깃발이 줄지어 있다. 직접 세어라.\n\n${'🚩'.repeat(flagCount)}\n\n깃발 개수와 같은 순서의 이름을 벽 명단에서 찾아 코드표 숫자를 확인하라. 캐비닛 둘째 자리다.\n\n벽 명단:\n${roster.map((n,i)=>`${i+1}. ${n}`).join('\n')}`,
    digit:D(roster[flagCount-1])};
  const icons=['⚾','🧤','🏏'];
  const iconNames=shuffle(['박철순','김영신','김동주']);
  const seq=shuffle([0,1,2]);
  const s3c={icon:'🔤',title:'아이콘 치환표',type:'치환 암호',
    body:`치환표:\n${icons.map((ic,i)=>`${ic} = ${iconNames[i]}`).join('\n')}\n\n봉투에 적힌 순서: ${seq.map(i=>icons[i]).join(' ')}\n\n가운데 아이콘이 가리키는 이름을 코드표에서 조회하라. 캐비닛 셋째 자리다.`,
    digit:D(iconNames[seq[1]])};
  stages.push({lock:'캐비닛',zone:'구역 3 · 진열 캐비닛',props:[s3a,s3b,s3c],
    hints:['모순은 규칙 카드가 판정한다. 깃발은 눈으로 세는 게 전부다.',
           '명판이 맞는 기록이다. 치환표는 가운데 아이콘만 보면 된다.',
           '세 단서 모두 이름 하나로 좁혀지고, 숫자는 코드표에서 나온다.']});

  /* 4단계 출구 — 앞 자물쇠와 연결 사슬 */
  const chain=pick(MVPS);
  const prevCodes=stages.map(s=>s.props.map(p=>p.digit).join(''));
  const exitDigits=[prevCodes[0][0],prevCodes[2][2],String(D(chain.opp)),prevCodes[1][1]];
  const s4a={icon:'📜',title:'재배열 규칙 카드',type:'재배열 규칙',
    body:`“출구 도어락 네 자리는 새로 외울 게 아니다.\n첫째는 금고 코드의 첫째 자리,\n둘째는 캐비닛 코드의 셋째 자리,\n셋째는 방송 대본 사슬의 끝에서 코드표로 찾은 숫자,\n넷째는 서랍 코드의 둘째 자리다.”`,
    digit:null};
  const s4b={icon:'📻',title:'라디오 방송 대본',type:'연결 사슬',
    body:`“${chain.y}년 한국시리즈 MVP ${chain.mvp}의 그해 우승 상대는 누구였을까요?”\n\n사슬의 끝(우승 상대)을 코드표에서 조회한 숫자가 도어락 셋째 자리다.`,
    digit:null};
  const s4c={icon:'✉️',title:'마지막 봉투',type:'기록 확인',
    body:`봉투 안에 지금까지 연 자물쇠 기록지가 들어 있다.\n\n금고 ${prevCodes[0]} · 서랍 ${prevCodes[1]} · 캐비닛 ${prevCodes[2]}\n\n규칙 카드 순서대로 네 자리를 조립하라.`,
    digit:null};
  stages.push({lock:'출구 도어락',zone:'구역 4 · 출구',props:[s4a,s4b,s4c],exitDigits,
    hints:['새 숫자는 방송 사슬 하나뿐이다. 나머지는 이미 연 코드에서 가져온다.',
           '규칙 카드의 순서가 곧 조립 순서다. 봉투 기록지를 옆에 둬라.',
           `${chain.y}년 MVP의 우승 상대를 코드표에서 찾고, 금고 첫째·캐비닛 셋째·그 숫자·서랍 둘째 순으로 눌러라.`]});

  stages.forEach(s=>{s.code=s.exitDigits?s.exitDigits.join(''):s.props.map(p=>p.digit).join('')});
  return {code,roster,stages};
}

/* ---------- 사운드 (WebAudio 합성) ---------- */
let AC=null,soundOn=true;
function beep(freq,dur=.12,type='sine',gain=.12){
  if(!soundOn)return;
  try{AC=AC||new(window.AudioContext||window.webkitAudioContext)();
    const o=AC.createOscillator(),g=AC.createGain();
    o.type=type;o.frequency.value=freq;g.gain.setValueAtTime(gain,AC.currentTime);
    g.gain.exponentialRampToValueAtTime(.001,AC.currentTime+dur);
    o.connect(g).connect(AC.destination);o.start();o.stop(AC.currentTime+dur);}catch(e){}
}
const snd={key:()=>beep(880,.06,'square',.05),ok:()=>{[523,659,784,1046].forEach((f,i)=>setTimeout(()=>beep(f,.18,'triangle',.14),i*110))},
  bad:()=>beep(140,.35,'sawtooth',.16),alarm:()=>{[0,1,2].forEach(i=>setTimeout(()=>beep(980,.16,'square',.1),i*220))},
  heart:()=>{beep(58,.14,'sine',.3);setTimeout(()=>beep(52,.12,'sine',.22),180)}};

/* ---------- 상태 ---------- */
let S=null,timerInt=null,heartInt=null;
function newGame(minutes){
  G=genGame();
  S={stage:0,left:minutes*60,total:minutes*60,hintsUsed:0,hintLevel:[0,0,0,0],
     wrong:0,attempts:[0,0,0,0],lockoutUntil:0,seen:new Set(),opened:[],over:false,started:Date.now()};
  $('#intro').classList.add('hidden');$('#ending').classList.add('hidden');
  document.body.classList.remove('tension');
  renderAll();startTimer();
  toast('문이 잠겼다. 구역 1 금고부터 열어라.');
}
function startTimer(){
  clearInterval(timerInt);clearInterval(heartInt);
  timerInt=setInterval(()=>{if(!S||S.over)return;S.left--;tickClock();
    if(S.left<=300)document.body.classList.add('tension');
    if(S.left<=0)endGame(false);},1000);
  heartInt=setInterval(()=>{if(S&&!S.over&&S.left<=300&&S.left>0)snd.heart()},1100);
  tickClock();
}
function fmt(s){s=Math.max(0,s);return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')}
function tickClock(){const c=$('#clock');c.textContent=fmt(S.left);
  c.className='clock'+(S.left<=60?' danger':S.left<=300?' warn':'');}
function penalize(sec,msg){S.left-=sec;tickClock();toast(`${msg} (-${sec>=60?sec/60+'분':sec+'초'})`,'bad');
  if(S.left<=0)endGame(false);}

/* ---------- 렌더 ---------- */
const ZONE_X=[13.5,38.5,63.5,88.5];
function focusZone(z){
  const room=$('#room');
  if(z<0){room.style.transform='scale(1)';return}
  room.style.transformOrigin=`${ZONE_X[z]}% 62%`;
  room.style.transform='scale(1.55)';
}
function renderAll(){
  $('#ribbon').innerHTML=G.stages.map((s,i)=>
    `<li class="${i<S.stage?'done':i===S.stage?'now':''}">${i<S.stage?'🔓':'🔒'} ${s.lock}</li>`).join('');
  document.querySelectorAll('.zone').forEach((el,i)=>{
    el.classList.toggle('locked',i>S.stage);
    el.classList.toggle('opened',i<S.stage);});
  const st=G.stages[S.stage];
  $('#stageBadge').textContent=`${Math.min(S.stage+1,4)} / 4`;
  if(st){$('#objTitle').textContent=`${st.zone} — ${st.lock} 열기 (${st.code.length}자리)`;
    $('#objDesc').textContent='단서 소품 3개를 모아 숫자를 확정하고 자물쇠를 눌러 입력하세요. 다음 구역은 이 자물쇠를 열어야 드러납니다.';
    $('#attempts').textContent=`시도 ${S.attempts[S.stage]} / 5회 · 힌트 ${S.hintLevel[S.stage]} / 3단 사용`;}
  renderHotspots();renderClues();focusZone(S.stage<4?S.stage:-1);
}
function renderHotspots(){
  const box=$('#hotspots');box.innerHTML='';
  G.stages.forEach((st,zi)=>{
    const cx=ZONE_X[zi];
    const lock=document.createElement('button');
    lock.className='hot lock';lock.style.left=cx+'%';lock.style.top='58%';
    lock.textContent=zi<S.stage?'🔓 열림':`🔒 ${st.lock}`;
    lock.disabled=zi!==S.stage;
    lock.onclick=()=>openKeypad(zi);
    box.appendChild(lock);
    st.props.forEach((p,pi)=>{
      const b=document.createElement('button');
      const id=zi+'-'+pi;
      b.className='hot'+(S.seen.has(id)?' seen':'');
      b.style.left=(cx-7+pi*7)+'%';b.style.top=(26+ (pi%2)*10)+'%';
      b.textContent=`${p.icon} ${p.title}`;
      b.disabled=zi>S.stage;
      b.onclick=()=>openProp(zi,pi);
      box.appendChild(b);
    });
  });
}
function renderClues(){
  const list=[...S.seen].map(id=>{const[z,p]=id.split('-').map(Number);
    return{label:`${G.stages[z].props[p].icon} ${G.stages[z].props[p].title}`,z,p}});
  $('#clueCount').textContent=list.length+'개';
  $('#clueList').innerHTML=list.length?'':'<p class="dim">아직 없습니다. 소품을 눌러보세요.</p>';
  list.forEach(c=>{const b=document.createElement('button');b.className='clue';b.textContent=c.label;
    b.onclick=()=>openProp(c.z,c.p);$('#clueList').appendChild(b)});
}

/* ---------- 모달 ---------- */
function openSheet(title,sub,bodyHTML){
  $('#sheetTitle').textContent=title;$('#sheetSub').textContent=sub||'';
  $('#sheetBody').innerHTML=bodyHTML;$('#modal').classList.add('open');
}
function closeSheet(){$('#modal').classList.remove('open')}
$('#sheetClose').onclick=closeSheet;
$('#modal').addEventListener('click',e=>{if(e.target.id==='modal')closeSheet()});
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');
function openProp(z,p){
  const prop=G.stages[z].props[p];
  S.seen.add(z+'-'+p);snd.key();
  openSheet(`${prop.icon} ${prop.title}`,`단서 유형 · ${prop.type}`,esc(prop.body));
  renderHotspots();renderClues();
}
$('#codeBtn').onclick=()=>{
  if(!G)return;
  const rows=Object.entries(G.code).map(([n,d])=>`<tr><td>${n}</td><td><b>${d}</b></td></tr>`).join('');
  openSheet('📋 이 방만의 코드표','실제 등번호와 무관 · 판마다 새로 생성',
    `<table><tr><th>이름</th><th>숫자</th></tr>${rows}</table>\n벽 명단 순서: ${G.roster.join(' · ')}`);
};
$('#hintBtn').onclick=()=>{
  if(!S||S.over||S.stage>=4)return;
  const lv=S.hintLevel[S.stage];
  if(lv>=3){toast('이 단계 힌트는 다 썼다.');return}
  S.hintLevel[S.stage]++;S.hintsUsed++;
  openSheet(`💡 힌트 ${lv+1}단 / 3`,G.stages[S.stage].zone,esc(G.stages[S.stage].hints[lv]));
  penalize(60,'힌트 사용');renderAll();
};

/* ---------- 키패드 ---------- */
function openKeypad(zi){
  const st=G.stages[zi];let input='';
  const draw=()=>{
    const locked=Date.now()<S.lockoutUntil;
    openSheet(`🔒 ${st.lock}`,locked?'경보 작동 중 — 잠시 입력할 수 없다':`${st.code.length}자리 입력 · 시도 ${S.attempts[zi]}/5 · 오답 -30초`,
    `<div class="code-display">${input.padEnd(st.code.length,'·')}</div>
     <div class="keypad">${[1,2,3,4,5,6,7,8,9,'지움',0,'입력'].map(k=>
       `<button data-k="${k}" ${locked?'disabled':''}>${k}</button>`).join('')}</div>`);
    document.querySelectorAll('.keypad button').forEach(b=>b.onclick=()=>{
      const k=b.dataset.k;snd.key();
      if(k==='지움')input=input.slice(0,-1);
      else if(k==='입력'){submit();return}
      else if(input.length<st.code.length)input+=k;
      draw();
    });
  };
  const submit=()=>{
    if(input.length<st.code.length){toast('자릿수가 모자라다.');return}
    if(input===st.code){
      snd.ok();closeSheet();S.opened.push(st.code);S.stage++;
      if(S.stage>=4){endGame(true);return}
      toast(`🔓 ${st.lock} 열림! 다음 구역이 드러났다.`,'good');
      renderAll();
    }else{
      snd.bad();S.wrong++;S.attempts[zi]++;
      document.body.classList.add('shake');setTimeout(()=>document.body.classList.remove('shake'),500);
      input='';
      if(S.attempts[zi]>=5){S.attempts[zi]=0;S.lockoutUntil=Date.now()+30000;snd.alarm();
        penalize(30,'시도 초과 경보');toast('🚨 경보! 30초간 입력 잠금','bad');}
      else penalize(30,'오답');
      renderAll();draw();
      setTimeout(()=>{if($('#modal').classList.contains('open'))draw()},30500);
    }
  };
  draw();
}

/* ---------- 엔딩 ---------- */
function endGame(win){
  if(S.over)return;S.over=true;clearInterval(timerInt);clearInterval(heartInt);
  closeSheet();focusZone(-1);document.body.classList.remove('tension');
  const used=S.total-Math.max(0,S.left);
  let best=null;
  try{best=JSON.parse(localStorage.getItem('kbo-escape-v2-best')||'null');
    if(win&&(!best||S.left>best.left)){best={left:S.left,hints:S.hintsUsed,wrong:S.wrong,date:new Date().toISOString().slice(0,10)};
      localStorage.setItem('kbo-escape-v2-best',JSON.stringify(best));}}catch(e){}
  $('#endingCard').innerHTML=`
    <p class="kicker">${win?'ESCAPED · 4 / 4':'TIME UP'}</p>
    <h1>${win?'탈출 성공! 🎉':'창고에 갇혔다…'}</h1>
    <p class="lead">${win?'도어락이 풀리고 복도 불빛이 쏟아진다. 오늘 경기의 진짜 하이라이트는 이거였다.'
      :'제한시간이 끝났다. 경비원이 문을 열 때까지, 코드표만 벽에서 빛난다.'}</p>
    <div class="stats">
      <div><b>${fmt(used)}</b>사용 시간</div>
      <div><b>${fmt(Math.max(0,S.left))}</b>남은 시간</div>
      <div><b>${S.hintsUsed}회</b>힌트 사용</div>
      <div><b>${S.wrong}회</b>오답</div>
    </div>
    <p class="dim">자물쇠 코드: ${G.stages.map(s=>s.lock+' '+s.code).join(' · ')}</p>
    ${best?`<p class="dim">최고 기록: 남은 시간 ${fmt(best.left)} · 힌트 ${best.hints}회 (${best.date})</p>`:''}
    <div class="diff">
      <button class="btn primary diff-btn" onclick="location.reload()">새 판 (코드·퍼즐 재생성)</button>
      <a class="btn diff-btn" style="text-align:center;text-decoration:none" href="index.html">기존 프로토타입</a>
    </div>`;
  $('#ending').classList.remove('hidden');
  if(win)snd.ok();else snd.alarm();
}

/* ---------- 기타 ---------- */
function toast(msg,kind){
  const t=document.createElement('div');t.className='toast'+(kind?' '+kind:'');t.textContent=msg;
  $('#toasts').appendChild(t);setTimeout(()=>t.remove(),3400);
}
document.querySelectorAll('.diff-btn[data-min]').forEach(b=>b.onclick=()=>newGame(+b.dataset.min));
$('#restartBtn').onclick=()=>location.reload();
$('#wideBtn').onclick=()=>focusZone(-1);
$('#soundBtn').onclick=e=>{soundOn=!soundOn;e.target.textContent=soundOn?'🔊':'🔇';e.target.setAttribute('aria-pressed',soundOn)};
$('#rotateOk').onclick=()=>document.body.classList.add('portrait-ok');
try{const best=JSON.parse(localStorage.getItem('kbo-escape-v2-best')||'null');
  if(best)$('#bestRecord').textContent=`최고 기록: 남은 시간 ${fmt(best.left)} · 힌트 ${best.hints}회 · 오답 ${best.wrong}회 (${best.date})`;}catch(e){}
/* 인트로 배경용 미리보기 상태 */
G=genGame();S={stage:0,left:1200,total:1200,hintsUsed:0,hintLevel:[0,0,0,0],wrong:0,attempts:[0,0,0,0],lockoutUntil:0,seen:new Set(),opened:[],over:true};
renderAll();tickClock();
