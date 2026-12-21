/* 스토리 수사 보드 — app logic
   Two modes:
   - cloud: Supabase (login, shared boards, realtime, photo storage). Used when config.js is filled in.
   - local: demo mode, everything in this browser's localStorage.            */
{
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const num=v=>{const n=parseFloat(v);return Number.isFinite(n)?n:Infinity};

const CFG=window.STORYBOARD_CONFIG||{};
const CLOUD=!!(CFG.supabaseUrl&&CFG.supabaseAnonKey);
const BASE=location.origin+location.pathname;

const TYPES={person:{n:'인물',w:156,h:230},event:{n:'사건',w:214,h:170},place:{n:'장소·사진',w:184,h:190},note:{n:'떡밥 메모',w:170,h:150}};
const STATUS={person:['','생존','부상','실종','사망','정체불명'],event:['일어남','예정','아이디어'],place:['','파괴됨','봉인됨','점령됨'],note:['미회수','회수됨']};
const SUBL={person:'역할 · 한 줄 소개',event:'시점 · 날짜',place:'위치',note:'분류'};
const KINDS=[
 {k:'link',n:'연루',c:'#c8231f'},
 {k:'ally',n:'우호',c:'#2563c9'},
 {k:'love',n:'애정',c:'#db3f8c'},
 {k:'family',n:'가족',c:'#22895a'},
 {k:'enemy',n:'적대',c:'#1d1611',w:3.4},
 {k:'betray',n:'배신',c:'#7a3db8',dash:'9 6',arrow:1},
 {k:'secret',n:'비밀·의심',c:'#d99a00',dash:'3 6'},
 {k:'cause',n:'원인→결과',c:'#e2620f',arrow:1}
];
const KIND=Object.fromEntries(KINDS.map(k=>[k.k,k]));
const ROLE_N={owner:'소유자',editor:'편집자',viewer:'보기 전용'};

const S={cards:{},links:{},boards:{},board:null,tab:'board',sel:null,focus:null,q:'',grp:'',mode:CLOUD?'cloud':'local',canWrite:true,loaded:false,dragging:null,status:'',roMsg:''};
let sb=null,me=null,chan=null;

/* ---------- helpers ---------- */
const hash=s=>{let h=0;for(const ch of String(s))h=(h*31+ch.charCodeAt(0))|0;return Math.abs(h)};
const rot=id=>((hash(id)%50)-25)/10;
const gcol=g=>g?`hsl(${hash(g)%360} 62% 72%)`:'transparent';
function purl(p){
  p=String(p||'');
  if(p.startsWith('data:image/'))return p;
  if(CLOUD)return CFG.supabaseUrl.replace(/\/$/,'')+'/storage/v1/object/public/photos/'+p.split('/').map(encodeURIComponent).join('/');
  return '';
}
const name=c=>c?(c.title||TYPES[c.type]?.n+' (이름 없음)'):'?';
const cover=c=>c&&Array.isArray(c.photos)&&c.photos.length?purl(c.photos[0]):'';
const bc=()=>Object.values(S.cards).filter(c=>c.board===S.board&&TYPES[c.type]);
const bl=()=>Object.values(S.links).filter(l=>l.board===S.board&&S.cards[l.a]&&S.cards[l.b]&&S.cards[l.a].board===S.board);
const linksOf=id=>bl().filter(l=>l.a===id||l.b===id);
const avatar=c=>cover(c)?`<img class="av" src="${esc(cover(c))}" alt="">`:`<span class="av">${esc((c.title||'?').slice(0,1))}</span>`;
const inField=()=>{const a=document.activeElement;return a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)};

/* ---------- prefs (this device only) ---------- */
let P={views:{}};
try{P=Object.assign(P,JSON.parse(localStorage.getItem('storyboard.prefs')||'{}'))}catch(e){}
let pT;const savePrefs=()=>{clearTimeout(pT);pT=setTimeout(()=>{try{localStorage.setItem('storyboard.prefs',JSON.stringify(P))}catch(e){}},400)};
let V={x:60,y:60,z:.9};

/* ---------- toast / status ---------- */
let tT;
function toast(msg,act){const t=$('#toast');t.innerHTML=`<span>${esc(msg)}</span>`+(act?`<button type="button">${esc(act.label)}</button>`:'');t.hidden=false;if(act)t.querySelector('button').onclick=()=>{t.hidden=true;act.fn()};clearTimeout(tT);tT=setTimeout(()=>t.hidden=true,act?6000:2800)}
function setStatus(msg){S.status=msg;renderChips()}

/* ---------- local store (demo mode) ---------- */
const LS='storyboard.local.v1';
function loadLocal(){try{const d=JSON.parse(localStorage.getItem(LS)||'{}');for(const k of ['cards','links','boards'])S[k]=d[k]||{}}catch(e){}}
let lT;function saveLocal(){clearTimeout(lT);lT=setTimeout(()=>{try{localStorage.setItem(LS,JSON.stringify({cards:S.cards,links:S.links,boards:S.boards}))}catch(e){toast('브라우저 저장 공간이 가득 찼어요. 사진 수를 줄여 주세요.')}},300)}

/* ---------- cloud write queue: one write at a time per row, latest value wins ---------- */
const dirty=new Map(),busy={},timers={};
function queue(coll,id,data){
  const key=coll+'/'+id,prev=dirty.get(key);
  dirty.set(key,{coll,id,data,board:data?.board||prev?.board,v:(prev?.v||0)+1});
  clearTimeout(timers[key]);timers[key]=setTimeout(()=>{if(!busy[key])flush(key)},350);
}
const isNetErr=e=>!navigator.onLine||/fetch|network|Failed/i.test(String(e?.message||e));
async function flush(key){
  busy[key]=1;let sent;
  try{
    do{const e=dirty.get(key);sent=e.v;
      const t=sb.from(e.coll);
      const r=e.data?await t.upsert({id:e.id,board_id:e.data.board,data:e.data}):await t.delete().eq('id',e.id);
      if(r.error)throw r.error;
    }while(dirty.get(key)&&dirty.get(key).v!==sent);
    dirty.delete(key);
  }catch(err){
    if(isNetErr(err)){setStatus('오프라인 · 연결되면 이어서 저장해요');busy[key]=0;return}
    dirty.delete(key);
    if(err?.code==='42501'||/row-level security/i.test(err?.message||'')){setReadOnly();toast('이 스토리는 보기 전용이라 저장되지 않았어요.')}
    else toast('저장하지 못했어요: '+(err?.message||'알 수 없는 오류'));
  }
  busy[key]=0;
  if(!dirty.size&&/오프라인/.test(S.status))setStatus(S.roMsg||'');
}
addEventListener('online',()=>{for(const k of dirty.keys())if(!busy[k])flush(k)});
addEventListener('offline',()=>{if(CLOUD)setStatus('오프라인 · 연결되면 이어서 저장해요')});
addEventListener('beforeunload',e=>{if(dirty.size){e.preventDefault();e.returnValue=''}});

/* ---------- undo ---------- */
const undo=[];let grp=null,lastU={k:'',t:0};
function remember(coll,id,prev){
  const e={coll,id,prev:prev?JSON.parse(JSON.stringify(prev)):null};
  if(grp){grp.push(e);return}
  const k=coll+'/'+id,now=Date.now();
  if(lastU.k===k&&now-lastU.t<1500){lastU.t=now;return}
  lastU={k,t:now};undo.push([e]);if(undo.length>100)undo.shift();updUndo();
}
function group(fn){grp=[];fn();if(grp.length){undo.push(grp);if(undo.length>100)undo.shift()}grp=null;lastU={k:'',t:0};updUndo()}
function updUndo(){$('#undo-btn').disabled=!undo.length}
function doUndo(){const g=undo.pop();if(!g)return;[...g].reverse().forEach(e=>put(e.coll,e.id,e.prev,{noUndo:1}));lastU={k:'',t:0};updUndo();if(S.sel&&!S.cards[S.sel])S.sel=null;renderPanel();toast('되돌렸어요')}

function put(coll,id,data,o={}){
  if(!S.canWrite){toast('보기 전용이에요');return}
  if(!S.board){toast('스토리를 먼저 골라 주세요');return}
  if(!o.noUndo)remember(coll,id,'prev' in o?o.prev:S[coll][id]);
  if(data)S[coll][id]=data;else delete S[coll][id];
  if(S.mode==='cloud')queue(coll,id,data);else saveLocal();
  scheduleRender();
}

/* ---------- boards ---------- */
async function createBoard(nm){
  if(S.mode==='local'){const id=uid();S.boards[id]={id,name:nm,t:Date.now(),role:'owner'};saveLocal();return id}
  const {data,error}=await sb.from('boards').insert({name:nm,owner:me.id}).select().single();
  if(error){toast('스토리를 만들지 못했어요: '+error.message);return null}
  S.boards[data.id]={id:data.id,name:data.name,t:Date.parse(data.created_at),role:'owner'};
  return data.id;
}
async function renameBoard(id,nm){
  const b=S.boards[id];if(!b)return;
  if(S.mode==='local'){b.name=nm;saveLocal();renderBoardSel();return}
  const {error}=await sb.from('boards').update({name:nm}).eq('id',id);
  if(error){toast('이름을 바꾸지 못했어요: '+error.message);return}
  b.name=nm;renderBoardSel();
}
async function loadBoards(){
  const {data,error}=await sb.from('board_members').select('role,boards(id,name,created_at)').eq('user_id',me.id);
  if(error){setStatus('스토리 목록을 불러오지 못했어요');return false}
  S.boards={};
  for(const r of data)if(r.boards)S.boards[r.boards.id]={id:r.boards.id,name:r.boards.name,t:Date.parse(r.boards.created_at),role:r.role};
  return true;
}
const sortedBoards=()=>Object.values(S.boards).sort((a,b)=>(a.t||0)-(b.t||0));

function setRole(role){
  S.canWrite=role!=='viewer';
  document.body.classList.toggle('ro',!S.canWrite);
  S.roMsg=S.canWrite?'':'보기 전용 · 내용을 볼 수만 있어요';
  const em=$('#empty');
  em.querySelector('h2').textContent=S.canWrite?'빈 수사 보드':'아직 꽂힌 카드가 없어요';
  em.querySelector('p').textContent=S.canWrite?'인물·사건·장소·떡밥을 카드로 꽂고, 카드 위의 압정을 끌어 다른 카드에 놓으면 실로 이어져요. 사진은 카드에 끌어다 놓으면 붙어요.':'편집 권한이 있는 사람이 카드를 꽂으면 여기에 바로 보여요.';
}
function setReadOnly(){const b=S.boards[S.board];if(b)b.role='viewer';setRole('viewer');setStatus(S.roMsg);renderPanel();renderAll()}

async function openBoard(id){
  if(chan){sb.removeChannel(chan);chan=null}
  S.board=id;S.sel=null;S.focus=null;S.loaded=false;P.board=id;savePrefs();
  V=P.views[id]?{...P.views[id]}:{x:60,y:60,z:.9};applyView();
  setRole(S.boards[id]?.role||'owner');
  undo.length=0;updUndo();
  if(S.mode==='local'){S.loaded=true;setStatus('체험 모드 · 이 기기에만 저장돼요');afterLoad();return}
  S.cards={};S.links={};renderPanel();renderAll();
  setStatus('스토리를 불러오는 중…');
  chan=sb.channel('board-'+id)
    .on('postgres_changes',{event:'*',schema:'public',table:'cards',filter:'board_id=eq.'+id},p=>onChange('cards',p))
    .on('postgres_changes',{event:'*',schema:'public',table:'links',filter:'board_id=eq.'+id},p=>onChange('links',p))
    .subscribe(st=>{
      if(st==='SUBSCRIBED')loadRows(id);
      else if(st==='CHANNEL_ERROR'||st==='TIMED_OUT')setStatus('실시간 연결이 끊겼어요. 다시 연결하는 중…');
    });
}
async function fetchAll(table,id){
  const out=[];
  for(let i=0;;i+=1000){
    const {data,error}=await sb.from(table).select('data').eq('board_id',id).order('id').range(i,i+999);
    if(error)throw error;
    out.push(...data);if(data.length<1000)break;
  }
  return out;
}
async function loadRows(id){
  try{
    const [c,l]=await Promise.all([fetchAll('cards',id),fetchAll('links',id)]);
    if(S.board!==id)return;
    const cm={},lm={};
    c.forEach(r=>{if(r.data?.id)cm[r.data.id]=r.data});
    l.forEach(r=>{if(r.data?.id)lm[r.data.id]=r.data});
    for(const e of dirty.values()){if(e.board!==id)continue;const m=e.coll==='cards'?cm:lm;if(e.data)m[e.id]=e.data;else delete m[e.id]}
    S.cards=cm;S.links=lm;S.loaded=true;
    setStatus(S.roMsg);afterLoad();
  }catch(err){
    if(S.board===id)setStatus(isNetErr(err)?'오프라인이라 불러오지 못했어요':'불러오지 못했어요: '+(err.message||''));
  }
}
function onChange(coll,p){
  const id=p.eventType==='DELETE'?p.old?.id:p.new?.data?.id;
  if(!id||dirty.has(coll+'/'+id))return;
  if(coll==='cards'&&S.dragging===id)return;
  const selBefore=S.cards[S.sel];
  if(p.eventType==='DELETE'){if(!S[coll][id])return;delete S[coll][id]}
  else{if(p.new.board_id!==S.board)return;S[coll][id]=p.new.data}
  if(S.sel&&!S.cards[S.sel])S.sel=null;
  const stale=S.sel&&!$('#panel').contains(document.activeElement)&&(coll==='links'||S.cards[S.sel]!==selBefore);
  scheduleRender({panel:stale||!S.sel});
}

/* ---------- render scheduling ---------- */
let rq=0,rPanel=false;
function scheduleRender(o={}){if(o.panel)rPanel=true;if(rq)return;rq=requestAnimationFrame(()=>{rq=0;renderAll();if(rPanel){rPanel=false;renderPanel()}})}
function renderAll(){
  renderBoardSel();
  if(S.tab==='board')renderBoard();
  if(S.tab==='timeline')renderTL();
  if(S.tab==='cast')renderCast();
  renderChips();
}

/* ---------- header ---------- */
function renderBoardSel(){
  const bs=sortedBoards();
  const html=bs.map(b=>`<option value="${esc(b.id)}"${b.id===S.board?' selected':''}>${esc(b.name||'이름 없는 스토리')}${b.role&&b.role!=='owner'&&S.mode==='cloud'?' · '+ROLE_N[b.role]:''}</option>`).join('');
  const sel=$('#board-sel');if(sel._h!==html){sel.innerHTML=html;sel._h=html}
}

/* ---------- board ---------- */
const wall=$('#wall'),plane=$('#plane'),svg=$('#strings');
function applyView(){plane.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.z})`;if(S.board){P.views[S.board]={...V};savePrefs()}}
function matchSet(){
  const q=S.q.trim().toLowerCase();if(!q)return null;
  return new Set(bc().filter(c=>[c.title,c.sub,c.group,c.body,c.status].join(' ').toLowerCase().includes(q)).map(c=>c.id));
}
function focusSet(){
  if(!S.focus||!S.cards[S.focus])return null;
  const s=new Set([S.focus]);linksOf(S.focus).forEach(l=>{s.add(l.a);s.add(l.b)});return s;
}
function cardHTML(c,lit){
  const t=c.type,ph=cover(c),st=c.status||'';
  let cls=`card t-${t}`+(S.sel===c.id?' sel':'')+(lit&&!lit.has(c.id)?' dim':'');
  let pc='#d42a24',inner='';
  const stamp=(txt,col)=>txt?`<span class="stamp" style="--sc:${col||'#c8231f'}">${esc(txt)}</span>`:'';
  const hasEp=c.ep!==''&&c.ep!=null;
  if(t==='person'){
    inner=`${c.group?`<span class="tape" style="--g:${gcol(c.group)}"></span>`:''}<div class="ph">${ph?`<img src="${esc(ph)}" alt="" loading="lazy">`:`<div class="noph">${esc((c.title||'?').slice(0,1))}</div>`}${['사망','실종','정체불명','부상'].includes(st)?stamp(st,st==='부상'?'#d97706':st==='실종'?'#2563c9':'#c8231f'):''}</div>
    <div class="nm">${esc(c.title||'이름 없음')}</div>${c.sub?`<div class="rl">${esc(c.sub)}</div>`:''}${c.group?`<div class="ctr"><span class="grp" style="--g:${gcol(c.group)}">${esc(c.group)}</span></div>`:''}`;
  }else if(t==='event'){
    const plan=st==='예정'||st==='아이디어';if(plan)cls+=' plan';pc='#3b6fb6';
    inner=`<div class="ev-t">${hasEp?`<span class="ep">EP ${esc(c.ep)}</span>`:''}${esc(c.title||'제목 없는 사건')}</div>${c.sub?`<div class="ev-s">${esc(c.sub)}</div>`:''}${c.body?`<div class="ev-b">${esc(c.body)}</div>`:''}${ph?`<img src="${esc(ph)}" alt="" loading="lazy">`:''}${plan?stamp(st,st==='예정'?'#2563c9':'#7a3db8'):''}`;
  }else if(t==='place'){
    pc='#4b5a52';
    inner=`<div class="ph">${ph?`<img src="${esc(ph)}" alt="" loading="lazy">`:`<div class="noph">사진을 끌어다<br>놓으세요</div>`}${st?stamp(st,'#1d1611'):''}</div><div class="nm" style="font-size:24px">${esc(c.title||'이름 없는 장소')}</div>${c.sub?`<div class="rl">${esc(c.sub)}</div>`:''}`;
  }else{
    pc='#1d1611';if(st==='회수됨')cls+=' done';
    inner=`<div class="nt">${hasEp?`<span class="ep">EP ${esc(c.ep)}</span>`:''}${esc(c.title||'떡밥')}</div>${c.body?`<div class="nb">${esc(c.body)}</div>`:''}${st==='회수됨'?stamp('회수','#22895a'):''}`;
  }
  return `<div class="${cls}" data-id="${esc(c.id)}" style="left:${+c.x||0}px;top:${+c.y||0}px;width:${TYPES[t].w}px;--r:${rot(c.id)}deg"><span class="pin" style="--pc:${pc}" title="끌어서 다른 카드와 연결"></span>${inner}</div>`;
}
function renderBoard(){
  const cards=bc(),lit=focusSet()||matchSet();
  const box=$('#cards'),seen=new Set();
  for(const c of cards){
    const h=cardHTML(c,lit);seen.add(c.id);
    let el=box.querySelector(`[data-id="${CSS.escape(c.id)}"]`);
    if(el&&el._h===h)continue;
    const tmp=document.createElement('div');tmp.innerHTML=h;const n=tmp.firstElementChild;n._h=h;
    el?el.replaceWith(n):box.appendChild(n);
  }
  [...box.children].forEach(el=>{if(!seen.has(el.dataset.id))el.remove()});
  drawStrings(lit);
  $('#empty').hidden=!(cards.length===0&&S.loaded);
}
const pinPt=c=>({x:(+c.x||0)+TYPES[c.type].w/2,y:(+c.y||0)+4});
function drawStrings(lit){
  if(lit===undefined)lit=focusSet()||matchSet();
  let p='',tags='';
  for(const l of bl()){
    const A=pinPt(S.cards[l.a]),B=pinPt(S.cards[l.b]),k=KIND[l.kind]||KINDS[0];
    const d=Math.hypot(B.x-A.x,B.y-A.y),sag=Math.min(70,d*.14);
    const C={x:(A.x+B.x)/2,y:(A.y+B.y)/2+sag};
    const dim=lit&&!(lit.has(l.a)&&lit.has(l.b));
    const path=`M${A.x} ${A.y}Q${C.x} ${C.y} ${B.x} ${B.y}`;
    p+=`<g${dim?' opacity=".15"':''}><path class="sh" d="${path}" transform="translate(2 4)" stroke-width="${(k.w||2.4)+.6}"/><path d="${path}" fill="none" stroke="${k.c}" stroke-width="${k.w||2.4}" stroke-linecap="round"${k.dash?` stroke-dasharray="${k.dash}"`:''}/>`;
    if(k.arrow){const t=.72,u=1-t,Pt={x:u*u*A.x+2*u*t*C.x+t*t*B.x,y:u*u*A.y+2*u*t*C.y+t*t*B.y},D={x:2*u*(C.x-A.x)+2*t*(B.x-C.x),y:2*u*(C.y-A.y)+2*t*(B.y-C.y)},a=Math.atan2(D.y,D.x)*180/Math.PI;
      p+=`<path d="M8 0L-7 -7L-4 0L-7 7Z" fill="${k.c}" transform="translate(${Pt.x} ${Pt.y}) rotate(${a})"/>`}
    p+='</g>';
    const M={x:(A.x+2*C.x+B.x)/4,y:(A.y+2*C.y+B.y)/4};
    tags+=`<button type="button" class="tag${dim?' dim':''}" data-lid="${esc(l.id)}" style="left:${M.x}px;top:${M.y}px;--k:${k.c}">${esc(l.label||k.n)}</button>`;
  }
  if(drag&&drag.kind==='pin'&&drag.to){const A=pinPt(S.cards[drag.from]);p+=`<path d="M${A.x} ${A.y}L${drag.to.x} ${drag.to.y}" stroke="#c8231f" stroke-width="2.6" stroke-dasharray="6 5" fill="none"/>`}
  svg.innerHTML=p;
  const tb=$('#tags');if(tb._h!==tags){tb.innerHTML=tags;tb._h=tags}
}
function renderChips(){
  const bar=$('#chipbar');let h='';
  if(S.tab==='board'&&S.focus&&S.cards[S.focus])h+=`<div class="note-chip">‘${esc(name(S.cards[S.focus]))}’의 관계만 보는 중<button type="button" data-act="unfocus" aria-label="관계 보기 끄기">×</button></div>`;
  if(S.tab==='board'&&S.q.trim())h+=`<div class="note-chip">‘${esc(S.q.trim())}’ 찾는 중<button type="button" data-act="unq" aria-label="찾기 지우기">×</button></div>`;
  if(S.status)h+=`<div class="status">${esc(S.status)}</div>`;
  if(bar._h!==h){bar.innerHTML=h;bar._h=h}
}
$('#chipbar').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.act==='unfocus'){S.focus=null}else{S.q='';$('#q').value=''}renderAll()});

/* zoom */
function zoomAt(cx,cy,f){const r=wall.getBoundingClientRect(),px=cx-r.left,py=cy-r.top,nz=Math.min(2.5,Math.max(.15,V.z*f));V.x=px-(px-V.x)*(nz/V.z);V.y=py-(py-V.y)*(nz/V.z);V.z=nz;applyView()}
function fit(){
  const cs=bc();if(!cs.length){V={x:60,y:60,z:.9};applyView();return}
  let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
  cs.forEach(c=>{const t=TYPES[c.type];x0=Math.min(x0,+c.x||0);y0=Math.min(y0,+c.y||0);x1=Math.max(x1,(+c.x||0)+t.w);y1=Math.max(y1,(+c.y||0)+t.h)});
  const W=wall.clientWidth,H=wall.clientHeight-80,z=Math.max(.15,Math.min(1.1,(W-60)/(x1-x0+60),(H-60)/(y1-y0+60)));
  V={z,x:(W-(x1-x0)*z)/2-x0*z,y:(H-(y1-y0)*z)/2-y0*z+10};applyView();
}
function centerOn(id){const c=S.cards[id];if(!c)return;const t=TYPES[c.type];V.z=Math.max(V.z,.8);V.x=wall.clientWidth/2-((+c.x||0)+t.w/2)*V.z;V.y=wall.clientHeight/2-((+c.y||0)+t.h/2)*V.z;applyView()}
$('#z-in').onclick=()=>{const r=wall.getBoundingClientRect();zoomAt(r.left+r.width/2,r.top+r.height/2,1.25)};
$('#z-out').onclick=()=>{const r=wall.getBoundingClientRect();zoomAt(r.left+r.width/2,r.top+r.height/2,.8)};
$('#z-fit').onclick=fit;
$('#undo-btn').onclick=doUndo;
wall.addEventListener('wheel',e=>{
  e.preventDefault();
  const zoomish=e.ctrlKey||e.deltaMode===1||(e.deltaX===0&&Math.abs(e.deltaY)>=50&&Number.isInteger(e.deltaY));
  if(zoomish)zoomAt(e.clientX,e.clientY,Math.exp(-e.deltaY*(e.ctrlKey?.01:.0015)));
  else{V.x-=e.deltaX;V.y-=e.deltaY;applyView()}
},{passive:false});

/* pointer: pan, drag cards, pull strings, pinch */
const ptrs=new Map();let drag=null;
const toPlane=(cx,cy)=>{const r=wall.getBoundingClientRect();return{x:(cx-r.left-V.x)/V.z,y:(cy-r.top-V.y)/V.z}};
wall.addEventListener('pointerdown',e=>{
  if(e.button>0||e.target.closest('.tag'))return;
  ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(ptrs.size===2){const [a,b]=[...ptrs.values()];drag={kind:'pinch',d:Math.hypot(a.x-b.x,a.y-b.y)};return}
  if(ptrs.size>2)return;
  closePop();
  const card=e.target.closest('.card'),pin=e.target.closest('.pin');
  wall.setPointerCapture(e.pointerId);
  if(pin&&card&&S.canWrite){drag={kind:'pin',from:card.dataset.id,to:null};e.preventDefault();return}
  if(card){const c=S.cards[card.dataset.id];drag={kind:'card',id:c.id,sx:e.clientX,sy:e.clientY,ox:+c.x||0,oy:+c.y||0,prev:c,moved:false,el:card};return}
  drag={kind:'pan',sx:e.clientX,sy:e.clientY,ox:V.x,oy:V.y,moved:false};wall.classList.add('panning');
});
wall.addEventListener('pointermove',e=>{
  if(!ptrs.has(e.pointerId)||!drag)return;
  ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(drag.kind==='pinch'&&ptrs.size===2){const [a,b]=[...ptrs.values()],d=Math.hypot(a.x-b.x,a.y-b.y);zoomAt((a.x+b.x)/2,(a.y+b.y)/2,d/drag.d);drag.d=d;return}
  if(drag.kind==='pan'){const dx=e.clientX-drag.sx,dy=e.clientY-drag.sy;if(Math.abs(dx)+Math.abs(dy)>4)drag.moved=true;V.x=drag.ox+dx;V.y=drag.oy+dy;applyView()}
  else if(drag.kind==='card'){
    const dx=e.clientX-drag.sx,dy=e.clientY-drag.sy;
    if(!drag.moved&&Math.abs(dx)+Math.abs(dy)<5)return;
    if(!S.canWrite)return;
    drag.moved=true;S.dragging=drag.id;
    const c={...S.cards[drag.id],x:Math.round(drag.ox+dx/V.z),y:Math.round(drag.oy+dy/V.z)};S.cards[drag.id]=c;
    drag.el.style.left=c.x+'px';drag.el.style.top=c.y+'px';drag.el.style.zIndex=5;drawStrings();
  }else if(drag.kind==='pin'){
    drag.to=toPlane(e.clientX,e.clientY);
    $$('.card.hit').forEach(x=>x.classList.remove('hit'));
    const over=document.elementFromPoint(e.clientX,e.clientY)?.closest('.card');
    if(over&&over.dataset.id!==drag.from)over.classList.add('hit');
    drawStrings();
  }
});
function endPtr(e){
  ptrs.delete(e.pointerId);
  if(!drag)return;
  const d=drag;
  if(d.kind==='pinch'){if(ptrs.size===0)drag=null;return}
  drag=null;wall.classList.remove('panning');
  if(d.kind==='pan'&&!d.moved&&e.type==='pointerup'){if(S.sel){S.sel=null;renderPanel();renderBoard()}}
  if(d.kind==='card'){
    S.dragging=null;
    if(d.moved){const c=S.cards[d.id];if(c)put('cards',d.id,{...c},{prev:d.prev})}
    else if(e.type==='pointerup')select(d.id);
  }
  if(d.kind==='pin'){
    $$('.card.hit').forEach(x=>x.classList.remove('hit'));
    const over=e.type==='pointerup'&&document.elementFromPoint(e.clientX,e.clientY)?.closest('.card');
    if(over&&over.dataset.id!==d.from){const lid=addLink(d.from,over.dataset.id);if(lid)openPop(lid,e.clientX,e.clientY)}
    drawStrings();
  }
}
wall.addEventListener('pointerup',endPtr);wall.addEventListener('pointercancel',endPtr);
wall.addEventListener('click',e=>{const t=e.target.closest('.tag');if(t)openPop(t.dataset.lid,e.clientX,e.clientY)});
wall.addEventListener('dblclick',e=>{if(!S.canWrite||e.target.closest('.card,.tag'))return;const p=toPlane(e.clientX,e.clientY);addCard('note',p.x-85,p.y-20)});
wall.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('Files'))e.preventDefault()});
wall.addEventListener('drop',e=>{
  if(!e.dataTransfer.files.length)return;e.preventDefault();
  if(!S.canWrite){toast('보기 전용이에요');return}
  const card=e.target.closest('.card');
  if(card)attach(card.dataset.id,e.dataTransfer.files);
  else{const p=toPlane(e.clientX,e.clientY),id=addCard('place',p.x-92,p.y-90,{title:(e.dataTransfer.files[0].name||'').replace(/\.[^.]+$/,'')});if(id)attach(id,e.dataTransfer.files)}
});

/* ---------- create / edit ---------- */
function addCard(type,x,y,extra={}){
  if(!S.canWrite){toast('보기 전용이에요');return}
  if(!S.board)return;
  if(S.tab!=='board')go('board');
  if(x==null){const r=wall.getBoundingClientRect(),p=toPlane(r.left+r.width/2,r.top+r.height/2),j=()=>Math.random()*80-40;x=p.x-TYPES[type].w/2+j();y=p.y-110+j()}
  const id=uid();
  put('cards',id,{id,board:S.board,type,title:'',sub:'',group:'',status:STATUS[type][0],ep:'',body:'',photos:[],x:Math.round(x),y:Math.round(y),t:Date.now(),...extra});
  select(id,true);
  return id;
}
function addLink(a,b,kind,label=''){
  if(!S.canWrite){toast('보기 전용이에요');return null}
  if(bl().some(l=>(l.a===a&&l.b===b)||(l.a===b&&l.b===a))&&!kind){toast('이미 이어져 있어요');return null}
  const A=S.cards[a],B=S.cards[b];if(!A||!B)return null;
  if(!kind)kind=(A.type==='event'&&B.type==='event')?'cause':'link';
  const id=uid();put('links',id,{id,board:S.board,a,b,kind,label,t:Date.now()});
  return id;
}
function delCard(id){
  const c=S.cards[id];if(!c||!S.canWrite)return;
  group(()=>{linksOf(id).forEach(l=>put('links',l.id,null));put('cards',id,null)});
  if(S.sel===id)S.sel=null;if(S.focus===id)S.focus=null;
  renderPanel();toast(`‘${name(c)}’ 카드를 뗐어요`,{label:'되돌리기',fn:doUndo});
}
function select(id,focusTitle){
  S.sel=id;renderPanel();renderBoard();
  if(focusTitle)setTimeout(()=>$('#f-title')?.focus(),30);
}

/* photos */
function shrink(f,max,as){return new Promise((res,rej)=>{const u=URL.createObjectURL(f),im=new Image();
  im.onload=()=>{let w=im.naturalWidth,h=im.naturalHeight;const s=Math.min(1,max/Math.max(w,h));w=Math.round(w*s);h=Math.round(h*s);const cv=document.createElement('canvas');cv.width=w;cv.height=h;cv.getContext('2d').drawImage(im,0,0,w,h);URL.revokeObjectURL(u);if(as==='url')res(cv.toDataURL('image/jpeg',.78));else cv.toBlob(b=>b?res(b):rej(new Error('사진을 바꾸지 못했어요')),'image/jpeg',.86)};
  im.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('이 이미지 형식은 열 수 없어요'))};im.src=u})}
async function storePhoto(f){
  if(S.mode==='cloud'){
    const b=await shrink(f,1600,'blob'),path=`${S.board}/${uid()}.jpg`;
    const {error}=await sb.storage.from('photos').upload(path,b,{contentType:'image/jpeg',cacheControl:'31536000',upsert:false});
    if(error)throw new Error('사진을 올리지 못했어요: '+error.message);
    return path;
  }
  return shrink(f,640,'url');
}
async function attach(id,files){
  if(!S.canWrite){toast('보기 전용이에요');return}
  const imgs=[...files].filter(f=>/^image\//.test(f.type));if(!imgs.length){toast('이미지 파일만 붙일 수 있어요');return}
  toast(`사진 ${imgs.length}장 올리는 중…`);const out=[];
  for(const f of imgs){try{out.push(await storePhoto(f))}catch(e){toast(e?.message||'사진을 올리지 못했어요')}}
  const c=S.cards[id];if(!out.length||!c)return;
  put('cards',id,{...c,photos:[...(c.photos||[]),...out]});
  if(S.sel===id)renderPanel();toast(`사진 ${out.length}장을 붙였어요`);
}

/* ---------- panel ---------- */
const panel=$('#panel');
function renderPanel(){
  const c=S.cards[S.sel];
  if(!c||S.tab!=='board'){panel.hidden=true;panel.innerHTML='';return}
  panel.hidden=false;const t=c.type,ro=S.canWrite?'':' disabled';
  const groups=[...new Set(bc().map(x=>x.group).filter(Boolean))];
  const ls=linksOf(c.id);
  const others=bc().filter(x=>x.id!==c.id).sort((a,b)=>name(a).localeCompare(name(b),'ko'));
  panel.innerHTML=`
  <div class="p-h"><div class="seg" role="group" aria-label="카드 종류">${Object.entries(TYPES).map(([k,v])=>`<button type="button" data-type="${k}" class="${k===t?'on':''}"${ro}>${v.n}</button>`).join('')}</div><button class="x" type="button" data-act="close" aria-label="닫기">×</button></div>
  <div class="p-b">
    <label class="fl" for="f-title">${t==='person'?'이름':t==='place'?'장소 이름':'제목'}</label>
    <input class="in" id="f-title" data-f="title" value="${esc(c.title)}" placeholder="${t==='person'?'예: 레온':t==='event'?'예: 성벽 폭파 사건':''}"${ro}>
    <label class="fl" for="f-sub">${SUBL[t]}</label>
    <input class="in" id="f-sub" data-f="sub" value="${esc(c.sub)}"${ro}>
    <div class="two">
      <div><label class="fl" for="f-status">상태</label><select class="in" id="f-status" data-f="status"${ro}>${[...new Set([...STATUS[t],c.status||''])].map(s=>`<option value="${esc(s)}"${s===(c.status||'')?' selected':''}>${esc(s||'—')}</option>`).join('')}</select></div>
      <div><label class="fl" for="f-ep">${t==='note'?'회수 예정 회차':'회차'}</label><input class="in" id="f-ep" data-f="ep" inputmode="decimal" value="${esc(c.ep)}" placeholder="예: 3"${ro}></div>
    </div>
    <label class="fl" for="f-group">진영 · 그룹</label>
    <input class="in" id="f-group" data-f="group" list="groups" value="${esc(c.group)}" placeholder="예: 왕국, 상인 길드"${ro}>
    <datalist id="groups">${groups.map(g=>`<option value="${esc(g)}">`).join('')}</datalist>
    <label class="fl" for="f-body">${t==='person'?'설정 · 성격 · 비밀':t==='event'?'무슨 일이 있었나':t==='note'?'떡밥 내용 · 회수 계획':'메모'}</label>
    <textarea class="in" id="f-body" data-f="body"${ro}>${esc(c.body)}</textarea>
    <div class="fl">사진</div>
    <div class="photos">${(c.photos||[]).map((p,i)=>`<figure><img src="${esc(purl(p))}" alt="" data-i="${i}">${S.canWrite?`${i?`<button type="button" class="cv" data-act="cover" data-i="${i}">대표로</button>`:''}<button type="button" class="rm" data-act="rmph" data-i="${i}" aria-label="사진 빼기">×</button>`:''}</figure>`).join('')}
      ${S.canWrite?`<label class="addph">사진 추가<input type="file" id="f-file" accept="image/*" multiple></label>`:''}</div>
    ${S.canWrite?'<p class="hint">보드에서 카드 위로 사진을 끌어다 놓아도 붙어요.</p>':''}
    <div class="fl">연결 (${ls.length})</div>
    <ul class="links">${ls.map(l=>{const o=S.cards[l.a===c.id?l.b:l.a],k=KIND[l.kind]||KINDS[0],dir=k.arrow?(l.a===c.id?'→ ':'← '):'';
      return `<li><span class="sw" style="--k:${k.c}"></span><button type="button" class="who" data-act="goto" data-id="${esc(o.id)}">${dir}${avatar(o)}<span>${esc(name(o))}</span></button><span></span>
      <div class="ctl"><select data-lk="${esc(l.id)}" aria-label="관계 종류"${ro}>${KINDS.map(x=>`<option value="${x.k}"${x.k===l.kind?' selected':''}>${x.n}</option>`).join('')}</select><input data-ll="${esc(l.id)}" value="${esc(l.label)}" placeholder="메모" aria-label="관계 메모"${ro}>${k.arrow&&S.canWrite?`<button type="button" class="mini" data-act="swap" data-l="${esc(l.id)}" title="방향 바꾸기">⇄</button>`:'<span></span>'}${S.canWrite?`<button type="button" class="mini danger" data-act="unlink" data-l="${esc(l.id)}" aria-label="연결 끊기">×</button>`:''}</div></li>`}).join('')}</ul>
    ${S.canWrite&&others.length?`<div class="addlink"><select id="f-lto" aria-label="연결할 카드">${others.map(o=>`<option value="${esc(o.id)}">${esc(TYPES[o.type].n+' · '+name(o))}</option>`).join('')}</select><select id="f-lkind" aria-label="관계 종류">${KINDS.map(x=>`<option value="${x.k}">${x.n}</option>`).join('')}</select><button type="button" class="mini" data-act="link">잇기</button></div>`:''}
  </div>
  <div class="p-f"><button type="button" data-act="focus">${S.focus===c.id?'모든 카드 보기':'이 카드의 관계만 보기'}</button><button type="button" data-act="center">보드에서 찾기</button>${S.canWrite?`<button type="button" class="danger" data-act="del">카드 떼기</button>`:''}</div>`;
}
panel.addEventListener('input',e=>{
  const el=e.target,c=S.cards[S.sel];if(!c)return;
  if(el.dataset.f){put('cards',c.id,{...c,[el.dataset.f]:el.value});if(el.dataset.f==='status')renderPanel()}
  else if(el.dataset.ll){const l=S.links[el.dataset.ll];if(l)put('links',l.id,{...l,label:el.value})}
});
panel.addEventListener('change',e=>{
  const el=e.target;
  if(el.dataset.lk){const l=S.links[el.dataset.lk];if(l){put('links',l.id,{...l,kind:el.value});renderPanel()}}
  if(el.id==='f-file'&&el.files.length){attach(S.sel,el.files);el.value=''}
});
panel.addEventListener('click',e=>{
  const b=e.target.closest('button,img[data-i]');if(!b)return;const c=S.cards[S.sel];if(!c)return;
  if(b.tagName==='IMG'){openLB(purl(c.photos[+b.dataset.i]));return}
  if(b.dataset.type&&b.dataset.type!==c.type){const t=b.dataset.type;put('cards',c.id,{...c,type:t,status:STATUS[t].includes(c.status)?c.status:STATUS[t][0]});renderPanel();return}
  const a=b.dataset.act;
  if(a==='close'){S.sel=null;renderPanel();renderBoard()}
  else if(a==='goto'){select(b.dataset.id);centerOn(b.dataset.id)}
  else if(a==='rmph'){const ph=[...c.photos];ph.splice(+b.dataset.i,1);put('cards',c.id,{...c,photos:ph});renderPanel();toast('사진을 뺐어요',{label:'되돌리기',fn:doUndo})}
  else if(a==='cover'){const ph=[...c.photos],[x]=ph.splice(+b.dataset.i,1);ph.unshift(x);put('cards',c.id,{...c,photos:ph});renderPanel()}
  else if(a==='unlink'){put('links',b.dataset.l,null);renderPanel();toast('연결을 끊었어요',{label:'되돌리기',fn:doUndo})}
  else if(a==='swap'){const l=S.links[b.dataset.l];if(l){put('links',l.id,{...l,a:l.b,b:l.a});renderPanel()}}
  else if(a==='link'){const lid=addLink(c.id,$('#f-lto').value,$('#f-lkind').value);if(lid)renderPanel()}
  else if(a==='focus'){S.focus=S.focus===c.id?null:c.id;renderPanel();renderAll()}
  else if(a==='center')centerOn(c.id);
  else if(a==='del')delCard(c.id);
});

/* link popover */
const pop=$('#linkpop');
function openPop(lid,x,y){
  const l=S.links[lid];if(!l)return;const A=S.cards[l.a],B=S.cards[l.b],k=KIND[l.kind]||KINDS[0],ro=S.canWrite?'':' disabled';
  pop.innerHTML=`<div class="lp-h"><b>${esc(name(A))}</b><span>${k.arrow?'→':'—'}</span><b>${esc(name(B))}</b><button type="button" class="x" data-act="close" aria-label="닫기">×</button></div>
  <div class="kinds">${KINDS.map(x=>`<button type="button" class="kchip${x.k===l.kind?' on':''}" data-kind="${x.k}" style="--k:${x.c}"${ro}>${x.n}</button>`).join('')}</div>
  <input class="in" id="lp-label" value="${esc(l.label)}" placeholder="관계 메모 (예: 남매, 빚을 짐, 누명)"${ro}>
  ${S.canWrite?`<div class="lp-f"><button type="button" data-act="swap">방향 바꾸기</button><button type="button" class="danger" data-act="del">연결 끊기</button></div>`:''}`;
  pop.dataset.lid=lid;pop.hidden=false;
  const w=pop.offsetWidth,h=pop.offsetHeight;
  pop.style.left=Math.max(12,Math.min(innerWidth-w-12,x-w/2))+'px';pop.style.top=Math.max(12,Math.min(innerHeight-h-12,y+14))+'px';
}
function closePop(){pop.hidden=true}
pop.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;const l=S.links[pop.dataset.lid];if(!l){closePop();return}
  if(b.dataset.kind){put('links',l.id,{...l,kind:b.dataset.kind});const r=b.getBoundingClientRect();openPop(l.id,r.left+r.width/2,parseFloat(pop.style.top)-14)}
  else if(b.dataset.act==='close')closePop();
  else if(b.dataset.act==='swap'){put('links',l.id,{...l,a:l.b,b:l.a});closePop()}
  else if(b.dataset.act==='del'){put('links',l.id,null);closePop();toast('연결을 끊었어요',{label:'되돌리기',fn:doUndo})}
  if(S.sel)scheduleRender({panel:true});
});
pop.addEventListener('input',e=>{if(e.target.id==='lp-label'){const l=S.links[pop.dataset.lid];if(l)put('links',l.id,{...l,label:e.target.value})}});
pop.addEventListener('keydown',e=>{if(e.key==='Enter')closePop()});

/* lightbox */
function openLB(src){$('#lb img').src=src;$('#lb').hidden=false}
$('#lb').addEventListener('click',()=>{$('#lb').hidden=true});

/* ---------- timeline ---------- */
function peopleOf(id){return linksOf(id).map(l=>({o:S.cards[l.a===id?l.b:l.a],l})).filter(x=>x.o.type==='person'||x.o.type==='place')}
function renderTL(){
  const evs=bc().filter(c=>c.type==='event').sort((a,b)=>(num(a.ep)-num(b.ep))||((a.t||0)-(b.t||0)));
  const done=evs.filter(e=>(e.status||'일어남')==='일어남'),fut=evs.filter(e=>(e.status||'일어남')!=='일어남');
  const item=e=>{
    const plan=e.status==='예정'||e.status==='아이디어',ph=cover(e);
    const who=peopleOf(e.id);
    const next=bl().filter(l=>l.kind==='cause'&&l.a===e.id).map(l=>S.cards[l.b]);
    const prev=bl().filter(l=>l.kind==='cause'&&l.b===e.id).map(l=>S.cards[l.a]);
    return `<article class="tl-item${plan?' plan':''}"><div class="tl-card" data-go="${esc(e.id)}" role="button" tabindex="0">
      <h3>${e.ep!==''&&e.ep!=null?`<span class="ep">EP ${esc(e.ep)}</span>`:''}${esc(e.title||'제목 없는 사건')}${plan?` <small style="color:#7a3db8">· ${esc(e.status)}</small>`:''}</h3>
      ${e.sub?`<div class="ev-s">${esc(e.sub)}</div>`:''}${e.body?`<div class="ev-b">${esc(e.body)}</div>`:''}
      ${prev.length?`<div class="flow">← 원인: ${prev.map(x=>esc(name(x))).join(', ')}</div>`:''}
      ${next.length?`<div class="flow">→ 이어짐: ${next.map(x=>esc(name(x))).join(', ')}</div>`:''}
      ${who.length?`<div class="who-row">${who.map(({o,l})=>`<span class="pchip">${avatar(o)}${esc(name(o))}${l.label?` <span class="k">${esc(l.label)}</span>`:''}</span>`).join('')}</div>`:''}
      ${ph?`<img src="${esc(ph)}" alt="" loading="lazy">`:''}
    </div></article>`};
  $('#tl').innerHTML=evs.length?`<div class="tl">${done.map(item).join('')}
    <div class="now"><span>지금 여기까지</span><i></i></div>
    ${fut.length?fut.map(item).join(''):`<div class="tl-empty" style="margin-left:0">아직 계획된 사건이 없어요. 사건 카드의 상태를 ‘예정’이나 ‘아이디어’로 두면 여기에 앞으로의 흐름으로 쌓여요.</div>`}</div>`
    :`<div class="tl-empty"><b>사건 카드가 아직 없어요.</b><p style="margin:6px 0 12px">사건을 꽂고 회차를 적으면 순서대로 정리돼요. 상태를 ‘예정’으로 두면 ‘앞으로의 흐름’에 들어가요.</p><button class="pbtn red" type="button" data-add="event">사건 꽂기</button></div>`;
  const notes=bc().filter(c=>c.type==='note').sort((a,b)=>num(a.ep)-num(b.ep));
  const open=notes.filter(n=>n.status!=='회수됨');
  $('#side').innerHTML=`<h3>회수 안 된 떡밥</h3><p>${open.length}개 남음 · 회수 ${notes.length-open.length}개</p>
    ${open.length?`<ul>${open.map(n=>`<li><button type="button" data-go="${esc(n.id)}">${esc(n.title||'떡밥')}<small>${n.ep!==''&&n.ep!=null?'EP '+esc(n.ep)+'에 회수':'회수 회차 미정'}</small></button></li>`).join('')}</ul>`:'<p>모두 회수했어요. 새 떡밥은 메모 카드로 꽂아 두세요.</p>'}`;
}

/* ---------- cast ---------- */
function renderCast(){
  const ps=bc().filter(c=>c.type==='person');
  const groups=[...new Set(ps.map(p=>p.group).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
  if(S.grp&&!groups.includes(S.grp))S.grp='';
  $('#fchips').innerHTML=groups.length?[`<button type="button" data-g="" class="${S.grp?'':'on'}">전체 ${ps.length}</button>`,...groups.map(g=>`<button type="button" data-g="${esc(g)}" style="--g:${gcol(g)}" class="${S.grp===g?'on':''}">${esc(g)} ${ps.filter(p=>p.group===g).length}</button>`)].join(''):'';
  const q=S.q.trim().toLowerCase();
  const list=ps.filter(p=>(!S.grp||p.group===S.grp)&&(!q||[p.title,p.sub,p.group,p.body].join(' ').toLowerCase().includes(q))).sort((a,b)=>(a.group||'힣').localeCompare(b.group||'힣','ko')||name(a).localeCompare(name(b),'ko'));
  $('#cast').innerHTML=list.length?list.map(p=>{
    const ls=linksOf(p.id),by={};
    ls.forEach(l=>{const o=S.cards[l.a===p.id?l.b:l.a];(by[l.kind]=by[l.kind]||[]).push({o,l})});
    const ph=cover(p);
    return `<article class="pc" style="--r:${rot(p.id)/2}deg">
      <div class="ph" data-go="${esc(p.id)}">${ph?`<img src="${esc(ph)}" alt="">`:`<div class="noph">${esc((p.title||'?').slice(0,1))}</div>`}</div>
      <h3 data-go="${esc(p.id)}">${esc(p.title||'이름 없음')}</h3>
      <div class="rl">${esc(p.sub||'')}${p.group?` <span class="grp" style="--g:${gcol(p.group)}">${esc(p.group)}</span>`:''}</div>
      <div class="st">${esc(p.status||'')}</div>
      ${p.body?`<p class="bd">${esc(p.body)}</p>`:''}
      ${ls.length?`<div class="rels">${KINDS.filter(k=>by[k.k]).map(k=>`<div><b style="--k:${k.c}">${k.n}</b><span>${by[k.k].map(({o,l})=>`<button type="button" data-go="${esc(o.id)}">${k.arrow?(l.a===p.id?'→':'←'):''}${esc(name(o))}</button>${l.label?` (${esc(l.label)})`:''}`).join(', ')}</span></div>`).join('')}</div>`:''}
    </article>`}).join('')
    :`<div class="cast-empty">${ps.length?'찾는 인물이 없어요.':'<b>아직 인물이 없어요.</b><p style="margin:6px 0 12px">인물 카드를 꽂으면 여기서 관계와 사건을 한 장으로 볼 수 있어요.</p><button class="pbtn red" type="button" data-add="person">인물 꽂기</button>'}</div>`;
}
$('#fchips').addEventListener('click',e=>{const b=e.target.closest('[data-g]');if(b){S.grp=b.dataset.g;renderCast()}});

/* shared click targets */
document.addEventListener('click',e=>{
  const a=e.target.closest('[data-add]');if(a){addCard(a.dataset.add);return}
  const g=e.target.closest('[data-go]');if(g&&!wall.contains(g)){go('board');select(g.dataset.go);centerOn(g.dataset.go)}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.matches('.tl-card'))e.target.click();
  if(e.key==='Escape'){if(!$('#lb').hidden)$('#lb').hidden=true;else if(!$('#dlg').hidden)$('#dlg').hidden=true;else if(!pop.hidden)closePop();else if(S.sel){S.sel=null;renderPanel();renderBoard()}}
  if(inField()||!$('#auth').hidden)return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();doUndo()}
  if((e.key==='Delete'||e.key==='Backspace')&&S.sel&&S.tab==='board'&&S.canWrite){e.preventDefault();delCard(S.sel)}
});

/* ---------- tabs, search ---------- */
function go(tab){
  if(!['board','timeline','cast'].includes(tab))tab='board';
  S.tab=tab;
  $$('.tabs a').forEach(a=>a.classList.toggle('on',a.dataset.tab===tab));
  $('#v-board').hidden=tab!=='board';$('#v-timeline').hidden=tab!=='timeline';$('#v-cast').hidden=tab!=='cast';
  if(location.hash!=='#'+tab)try{history.replaceState(null,'',location.pathname+location.search+'#'+tab)}catch(e){}
  closePop();renderAll();renderPanel();
}
$$('.tabs a').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();go(a.dataset.tab)}));
addEventListener('hashchange',()=>go(location.hash.slice(1)));
$('#q').addEventListener('input',e=>{S.q=e.target.value;renderAll()});
$('#board-sel').addEventListener('change',e=>openBoard(e.target.value));

/* ---------- dialogs ---------- */
function dialog(html,bind){const box=$('#dlg-box');box.innerHTML=html;$('#dlg').hidden=false;bind?.(box)}
const closeDlg=()=>{$('#dlg').hidden=true};
$('#dlg').addEventListener('click',e=>{if(e.target.id==='dlg'||e.target.closest('[data-act=dclose]'))closeDlg()});
function confirmDlg(title,msg,okLabel,fn){
  dialog(`<h3>${esc(title)}</h3><p>${esc(msg)}</p><div class="row"><button type="button" class="btn danger" id="c-ok">${esc(okLabel)}</button><button type="button" class="btn" data-act="dclose">취소</button></div>`,box=>{box.querySelector('#c-ok').onclick=()=>{closeDlg();fn()}});
}
async function copyText(txt,el){try{await navigator.clipboard.writeText(txt);toast('복사했어요')}catch(e){if(el){el.select();toast('선택된 글자를 직접 복사해 주세요')}}}

$('#menu-btn').onclick=()=>{
  const b=S.boards[S.board]||{name:'내 스토리',role:'owner'},owner=b.role==='owner';
  dialog(`<h3>스토리 관리</h3>
    <label class="fl" for="d-name">지금 스토리 이름</label><input class="in" id="d-name" value="${esc(b.name)}"${owner?'':' disabled'}>
    <div class="row">${owner?'<button type="button" class="btn" id="d-ren">이름 바꾸기</button>':''}<button type="button" class="btn" id="d-new">새 스토리 만들기</button></div>
    <hr><label class="fl" for="d-json">백업 · 옮기기 (JSON)</label>
    <textarea class="in" id="d-json" placeholder="백업한 JSON을 여기에 붙여 넣고 ‘가져오기’를 누르세요"></textarea>
    <div class="row"><button type="button" class="btn" id="d-copy">지금 스토리 백업 복사</button><button type="button" class="btn" id="d-imp">새 스토리로 가져오기</button></div>
    <hr><div class="row">${S.mode==='cloud'?(owner?'<button type="button" class="btn danger" id="d-del">이 스토리 삭제</button>':'<button type="button" class="btn danger" id="d-leave">이 스토리에서 나가기</button>'):''}<button type="button" class="btn" data-act="dclose">닫기</button></div>
    <p class="hint">${S.mode==='cloud'?'모든 내용은 자동 저장되고, 함께하는 사람에게 바로 보여요.':'체험 모드: 이 기기에만 저장돼요. 백업을 복사해 두세요.'}</p>`,box=>{
    box.querySelector('#d-ren')&&(box.querySelector('#d-ren').onclick=async()=>{await renameBoard(S.board,box.querySelector('#d-name').value.trim()||'내 스토리');closeDlg();toast('이름을 바꿨어요')});
    box.querySelector('#d-new').onclick=async()=>{const id=await createBoard('새 스토리 '+(Object.keys(S.boards).length+1));if(!id)return;closeDlg();renderBoardSel();openBoard(id);toast('새 스토리를 만들었어요. ‘관리’에서 이름을 바꿀 수 있어요.')};
    box.querySelector('#d-copy').onclick=()=>{const data=JSON.stringify({v:1,board:{name:b.name},cards:bc(),links:bl()});const ta=box.querySelector('#d-json');ta.value=data;copyText(data,ta)};
    box.querySelector('#d-imp').onclick=async()=>{
      let d;try{d=JSON.parse(box.querySelector('#d-json').value)}catch(e){toast('JSON 형식이 아니에요');return}
      if(!Array.isArray(d.cards)){toast('스토리 백업이 아니에요');return}
      const bid=await createBoard(String(d.board?.name||'가져온 스토리'));if(!bid)return;
      closeDlg();await openBoard(bid);
      const map={};
      group(()=>{
        d.cards.forEach(c=>{if(!TYPES[c.type])return;const id=uid();map[c.id]=id;put('cards',id,{...c,id,board:bid,photos:(c.photos||[]).filter(p=>typeof p==='string')})});
        (d.links||[]).forEach(l=>{if(map[l.a]&&map[l.b]){const id=uid();put('links',id,{...l,id,board:bid,a:map[l.a],b:map[l.b]})}});
      });
      requestAnimationFrame(fit);toast('스토리를 가져왔어요');
    };
    box.querySelector('#d-del')&&(box.querySelector('#d-del').onclick=()=>confirmDlg('스토리를 삭제할까요?',`‘${b.name}’의 카드와 연결이 함께하는 사람 모두에게서 영구히 지워져요. 되돌릴 수 없어요.`,'영구 삭제',async()=>{
      const {error}=await sb.from('boards').delete().eq('id',S.board);if(error){toast('삭제하지 못했어요: '+error.message);return}
      delete S.boards[S.board];toast('스토리를 삭제했어요');await pickBoard();
    }));
    box.querySelector('#d-leave')&&(box.querySelector('#d-leave').onclick=()=>confirmDlg('이 스토리에서 나갈까요?','다시 들어오려면 초대 링크가 필요해요.','나가기',async()=>{
      const {error}=await sb.from('board_members').delete().eq('board_id',S.board).eq('user_id',me.id);if(error){toast('나가지 못했어요: '+error.message);return}
      delete S.boards[S.board];toast('스토리에서 나왔어요');await pickBoard();
    }));
  });
};

/* share (cloud) */
$('#share-btn').onclick=async()=>{
  const b=S.boards[S.board];if(!b)return;const owner=b.role==='owner';
  dialog('<h3>함께 쓰기</h3><p>불러오는 중…</p>');
  const {data:mem,error}=await sb.from('board_members').select('user_id,role').eq('board_id',S.board);
  if(error){dialog(`<h3>함께 쓰기</h3><p>멤버를 불러오지 못했어요.</p><div class="row"><button type="button" class="btn" data-act="dclose">닫기</button></div>`);return}
  const ids=mem.map(m=>m.user_id);
  const {data:prof}=await sb.from('profiles').select('id,email').in('id',ids);
  const em=Object.fromEntries((prof||[]).map(p=>[p.id,p.email]));
  let inv=null;
  if(owner){const r=await sb.from('board_invites').select('edit_code,view_code').eq('board_id',S.board).maybeSingle();inv=r.data}
  const order={owner:0,editor:1,viewer:2};mem.sort((a,c)=>order[a.role]-order[c.role]);
  dialog(`<h3>함께 쓰기 · ${esc(b.name)}</h3>
    ${owner&&inv?`<p class="hint" style="margin-top:0">링크를 받은 사람이 로그인하면 이 스토리에 들어와요.</p>
    <label class="fl" for="i-edit">편집 초대 링크 (카드 추가·수정·사진 가능)</label>
    <div class="invite"><input class="in" id="i-edit" readonly value="${esc(BASE+'?join='+inv.edit_code)}"><button type="button" data-copy="i-edit">복사</button></div>
    <label class="fl" for="i-view">보기 초대 링크 (읽기만)</label>
    <div class="invite"><input class="in" id="i-view" readonly value="${esc(BASE+'?join='+inv.view_code)}"><button type="button" data-copy="i-view">복사</button></div>
    <div class="row"><button type="button" class="btn" id="i-reset">링크 새로 만들기</button></div>
    <p class="hint">새로 만들면 예전 링크로는 더 이상 들어올 수 없어요. 이미 들어온 사람은 그대로예요.</p><hr>`:`<p class="hint" style="margin-top:0">초대 링크는 스토리를 만든 사람만 만들 수 있어요.</p>`}
    <div class="fl">멤버 ${mem.length}명</div>
    ${mem.map(m=>`<div class="member"><span class="em">${esc(em[m.user_id]||'알 수 없는 사용자')}${m.user_id===me.id?' (나)':''}</span>
      ${owner&&m.role!=='owner'?`<select data-role="${esc(m.user_id)}" aria-label="권한"><option value="editor"${m.role==='editor'?' selected':''}>편집자</option><option value="viewer"${m.role==='viewer'?' selected':''}>보기 전용</option></select><button type="button" class="mini danger" data-kick="${esc(m.user_id)}" aria-label="내보내기">×</button>`:`<span class="rl2">${ROLE_N[m.role]}</span><span></span>`}</div>`).join('')}
    <div class="row"><button type="button" class="btn" data-act="dclose">닫기</button></div>`,box=>{
    box.querySelectorAll('[data-copy]').forEach(x=>x.onclick=()=>{const i=box.querySelector('#'+x.dataset.copy);copyText(i.value,i)});
    box.querySelector('#i-reset')&&(box.querySelector('#i-reset').onclick=async()=>{const {error}=await sb.rpc('reset_invites',{b:S.board});if(error){toast('바꾸지 못했어요: '+error.message);return}toast('새 링크를 만들었어요');$('#share-btn').click()});
    box.querySelectorAll('[data-role]').forEach(s=>s.onchange=async()=>{const {error}=await sb.from('board_members').update({role:s.value}).eq('board_id',S.board).eq('user_id',s.dataset.role);toast(error?'바꾸지 못했어요: '+error.message:'권한을 바꿨어요')});
    box.querySelectorAll('[data-kick]').forEach(x=>x.onclick=async()=>{const {error}=await sb.from('board_members').delete().eq('board_id',S.board).eq('user_id',x.dataset.kick);if(error){toast('내보내지 못했어요: '+error.message);return}toast('멤버를 내보냈어요');$('#share-btn').click()});
  });
};

$('#acct-btn').onclick=()=>{
  dialog(`<h3>계정</h3><p>${esc(me?.email||'')}</p><div class="row"><button type="button" class="btn" id="ac-out">로그아웃</button><button type="button" class="btn" data-act="dclose">닫기</button></div>`,box=>{
    box.querySelector('#ac-out').onclick=async()=>{if(dirty.size){toast('아직 저장 중이에요. 잠시 후 다시 눌러 주세요.');return}closeDlg();await sb.auth.signOut()};
  });
};

/* ---------- sample story ---------- */
$('#sample-btn').onclick=()=>{
  if(!S.canWrite){toast('보기 전용이에요');return}
  const ids={},P2=(k,type,x,y,o)=>{const id=uid();ids[k]=id;put('cards',id,{id,board:S.board,type,title:'',sub:'',group:'',status:STATUS[type][0],ep:'',body:'',photos:[],x,y,t:Date.now()+Object.keys(ids).length,...o})};
  const L=(a,b,kind,label='')=>{const id=uid();put('links',id,{id,board:S.board,a:ids[a],b:ids[b],kind,label,t:Date.now()})};
  group(()=>{
    P2('leon','person',80,60,{title:'레온',sub:'왕국 기사단장',group:'왕국',status:'생존',body:'(예시) 충성심이 강하지만 동생 일에는 이성을 잃는다.'});
    P2('sera','person',330,10,{title:'세라',sub:'궁정 마법사 · 레온의 동생',group:'왕국',status:'실종',body:'EP4 이후 행방불명. 지하 감옥에 있다는 소문.'});
    P2('noah','person',600,40,{title:'노아 왕',sub:'섬의 국왕',group:'왕국',status:'사망'});
    P2('mira','person',900,80,{title:'미라',sub:'상인 길드장',group:'상인 길드',status:'생존',body:'겉으로는 중립. 사실 왕위를 노린다.'});
    P2('kai','person',380,520,{title:'카이',sub:'누명 쓴 추방자',group:'추방자들',status:'생존'});
    P2('e1','event',40,430,{title:'북쪽 성벽 폭파',sub:'1일차 밤',ep:'1',status:'일어남',body:'누군가 TNT로 성벽을 날렸다. 현장에서 카이의 검이 발견됨.'});
    P2('e2','event',700,420,{title:'카이 추방 재판',ep:'2',status:'일어남',body:'레온이 증언해 카이가 섬 밖으로 추방된다.'});
    P2('e3','event',980,430,{title:'왕의 죽음',ep:'4',status:'일어남',body:'연회 중 노아 왕이 쓰러진다. 독살 의혹.'});
    P2('e4','event',1000,720,{title:'상인 길드의 반란',ep:'6',status:'예정',body:'미라가 왕좌를 요구하며 성문을 닫는다.'});
    P2('e5','event',520,800,{title:'레온과 카이의 결투',ep:'7',status:'아이디어',body:'진범이 밝혀지기 직전, 두 사람이 맞붙는다.'});
    P2('p1','place',-180,250,{title:'북쪽 성벽',sub:'섬 북단'});
    P2('p2','place',120,760,{title:'지하 감옥',sub:'성 아래',status:'봉인됨'});
    P2('n1','note',1230,180,{title:'TNT 구매 장부',ep:'6',status:'미회수',body:'구매자 이름이 지워져 있음. 길드 도장?'});
    P2('n2','note',-160,40,{title:'세라의 편지',ep:'7',status:'미회수',body:'“오빠, 범인은 궁 안에 있어”'});
    L('leon','sera','family','남매');L('leon','noah','ally','충성');L('kai','leon','enemy','누명');
    L('mira','noah','betray','독살');L('mira','kai','secret','뒷거래');
    L('e1','kai','link','누명');L('e1','p1','link','현장');L('e1','e2','cause');L('e2','leon','link','증언');
    L('e3','noah','link','피해자');L('e3','e4','cause');L('e4','mira','link','주동자');
    L('e5','leon');L('e5','kai');L('n1','mira','secret','범인?');L('n1','e1','link','증거');L('sera','p2','secret','갇혀 있음?');L('n2','sera','link');
  });
  requestAnimationFrame(fit);toast('예시 스토리를 꽂았어요. 다 보고 나면 카드를 떼거나 새 스토리를 만드세요.');
};

/* ---------- auth (cloud) ---------- */
const AUTH_ERR={'Invalid login credentials':'이메일 또는 비밀번호가 맞지 않아요.','Email not confirmed':'메일함에서 가입 확인 링크를 먼저 눌러 주세요.','User already registered':'이미 가입된 이메일이에요. 로그인해 주세요.'};
function authMsg(txt,err){const m=$('#a-msg');m.hidden=!txt;m.textContent=txt||'';m.classList.toggle('err',!!err)}
const authErr=e=>authMsg(AUTH_ERR[e?.message]||('문제가 생겼어요: '+(e?.message||'')),true);
function showAuth(on){$('#auth').hidden=!on}
let recovering=false;
function bindAuth(){
  const em=$('#a-email'),pw=$('#a-pw');
  $('#auth-form').addEventListener('submit',async e=>{
    e.preventDefault();
    if(recovering){
      if(pw.value.length<6){authMsg('비밀번호는 6자 이상이어야 해요.',true);return}
      const {error}=await sb.auth.updateUser({password:pw.value});
      if(error){authErr(error);return}
      recovering=false;resetAuthForm();authMsg('');showAuth(!me);toast('비밀번호를 바꿨어요');return;
    }
    if(!em.value||!pw.value){authMsg('이메일과 비밀번호를 넣어 주세요.',true);return}
    authMsg('로그인하는 중…');
    const {error}=await sb.auth.signInWithPassword({email:em.value.trim(),password:pw.value});
    if(error)authErr(error);else authMsg('');
  });
  $('#a-signup').onclick=async()=>{
    if(!em.value||pw.value.length<6){authMsg('이메일과 6자 이상 비밀번호를 넣고 눌러 주세요.',true);return}
    authMsg('가입하는 중…');
    const {data,error}=await sb.auth.signUp({email:em.value.trim(),password:pw.value,options:{emailRedirectTo:BASE}});
    if(error){authErr(error);return}
    if(!data.session)authMsg('확인 메일을 보냈어요. 메일의 링크를 누른 뒤 여기서 로그인하세요.');
  };
  $('#a-forgot').onclick=async()=>{
    if(!em.value){authMsg('이메일을 먼저 넣어 주세요.',true);return}
    const {error}=await sb.auth.resetPasswordForEmail(em.value.trim(),{redirectTo:BASE});
    if(error)authErr(error);else authMsg('비밀번호 재설정 메일을 보냈어요.');
  };
}
function resetAuthForm(){
  $('#auth-sub').textContent='로그인하면 내 스토리와 초대받은 스토리를 볼 수 있어요.';
  $('#a-login').textContent='로그인';$('#a-signup').hidden=false;$('#a-forgot').hidden=false;$('#a-email').parentElement&&($('#a-email').hidden=false);
  $('label[for=a-email]').hidden=false;$('label[for=a-pw]').textContent='비밀번호 (6자 이상)';$('#a-pw').value='';
}
function showRecovery(){
  recovering=true;showAuth(true);
  $('#auth-sub').textContent='새 비밀번호를 정해 주세요.';
  $('#a-email').hidden=true;$('label[for=a-email]').hidden=true;
  $('label[for=a-pw]').textContent='새 비밀번호 (6자 이상)';$('#a-pw').value='';$('#a-pw').autocomplete='new-password';
  $('#a-login').textContent='비밀번호 바꾸기';$('#a-signup').hidden=true;$('#a-forgot').hidden=true;
}

async function pickBoard(){
  const want=P.board&&S.boards[P.board]?P.board:sortedBoards()[0]?.id;
  if(want){renderBoardSel();await openBoard(want);return}
  const id=await createBoard('내 스토리');
  if(id){renderBoardSel();await openBoard(id)}
}
async function handleSession(session){
  const u=session?.user||null;
  if(!u){
    me=null;if(chan){sb.removeChannel(chan);chan=null}
    if(roleChan){sb.removeChannel(roleChan);roleChan=null}
    S.cards={};S.links={};S.boards={};S.board=null;S.loaded=false;
    $('#acct-btn').hidden=true;$('#share-btn').hidden=true;
    renderPanel();renderAll();if(!recovering)showAuth(true);return;
  }
  if(me&&me.id===u.id)return;
  me=u;if(!recovering)showAuth(false);
  $('#acct-btn').hidden=false;$('#share-btn').hidden=false;
  setStatus('스토리 목록을 불러오는 중…');
  if(!await loadBoards())return;
  const code=sessionStorage.getItem('storyboard.join');
  if(code){
    sessionStorage.removeItem('storyboard.join');
    const {data:bid,error}=await sb.rpc('join_board',{code});
    if(error)toast('초대 링크가 맞지 않거나 만료됐어요.');
    else{await loadBoards();P.board=bid;toast(`‘${S.boards[bid]?.name||'스토리'}’에 들어왔어요`)}
  }
  await pickBoard();
  watchMyRoles();
}
// 소유자가 내 권한(편집자↔보기 전용)을 바꾸면 새로고침 없이 바로 반영
let roleChan=null;
function watchMyRoles(){
  if(roleChan)sb.removeChannel(roleChan);
  roleChan=sb.channel('roles-'+me.id)
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'board_members',filter:'user_id=eq.'+me.id},p=>{
      const r=p.new,b=S.boards[r.board_id];if(!b||b.role===r.role)return;
      b.role=r.role;renderBoardSel();
      if(r.board_id===S.board){setRole(r.role);setStatus(S.roMsg);renderPanel();renderAll();toast(r.role==='viewer'?'이 스토리가 보기 전용으로 바뀌었어요':'이제 이 스토리를 편집할 수 있어요')}
    }).subscribe();
}

/* ---------- boot ---------- */
let fitted={};
function afterLoad(){
  renderPanel();renderAll();
  if(!fitted[S.board]&&!P.views[S.board]){fitted[S.board]=1;requestAnimationFrame(fit)}
}
function boot(){
  go(location.hash.slice(1)||'board');updUndo();
  const qs=new URLSearchParams(location.search),j=qs.get('join');
  if(j){sessionStorage.setItem('storyboard.join',j);qs.delete('join');try{history.replaceState(null,'',location.pathname+(qs.toString()?'?'+qs:'')+location.hash)}catch(e){}}
  if(!CLOUD){
    loadLocal();
    if(!Object.keys(S.boards).length){const ids=[...new Set(Object.values(S.cards).map(c=>c.board))];(ids.length?ids:['main']).forEach((id,i)=>S.boards[id]={id,name:'내 스토리'+(i?' '+(i+1):''),t:i,role:'owner'})}
    renderBoardSel();openBoard(P.board&&S.boards[P.board]?P.board:sortedBoards()[0].id);
    return;
  }
  if(!window.supabase?.createClient){setStatus('서버 연결 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');return}
  sb=window.supabase.createClient(CFG.supabaseUrl,CFG.supabaseAnonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  bindAuth();
  sb.auth.onAuthStateChange((ev,session)=>{
    if(ev==='PASSWORD_RECOVERY')showRecovery();
    setTimeout(()=>handleSession(session),0);
  });
}
boot();

if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol))navigator.serviceWorker.register('sw.js').catch(()=>{});
}
