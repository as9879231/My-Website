/* ---------- Interview calendar ----------
   A month grid of interviews and 下一步 dates. It follows the filter row, the source picker and
   the search box, but not the status cards: past interviews of closed records are part of the story. */
let calMonth=null, calDay=todayStr();
// a follow-up on a record that's already over isn't something to do any more
const CAL_DROPPED=['未錄取','無回應'];
const isDay=s=>/^\d{4}-\d{2}-\d{2}$/.test(s);
// source picker + search; the filter row is checked separately so its menus can count each option
function calOther(d){
  const q=$('#q').value.trim().toLowerCase(), of=$('#originF').value;
  return (!of||org(d)===of)&&(!q||matches(d,q));
}
const calPass=d=>passPanel(d)&&calOther(d);
function calEvents(){
  const out=[], today=todayStr();
  data.filter(calPass).forEach(d=>{
    (d.interviews||[]).forEach(iv=>{
      const day=(iv.when||'').slice(0,10);if(!isDay(day))return;
      out.push({day,time:hasTime(iv.when)?iv.when.slice(11,16):'',kind:'iv',d,iv,past:!isFuture(iv.when)});
    });
    const nd=(d.nextDate||'').slice(0,10);
    if(isDay(nd)&&!CAL_DROPPED.includes(st(d.status).k))out.push({day:nd,time:'',kind:'next',d,past:nd<today});
  });
  // timed interviews first, then date-only ones, then to-dos
  return out.sort((a,b)=>a.day.localeCompare(b.day)||(a.kind==='iv'?0:1)-(b.kind==='iv'?0:1)||(a.time||'99').localeCompare(b.time||'99'));
}
function calGo(day){
  calDay=day;const t=parseDay(day);
  if(t.getFullYear()!==calMonth.getFullYear()||t.getMonth()!==calMonth.getMonth())calMonth=new Date(t.getFullYear(),t.getMonth(),1);
  renderCal();
}
function calItemHTML(e){
  const d=e.d, iv=e.iv;
  const when=e.kind==='iv'?(e.time||'時間未定'):'待辦';
  const what=e.kind==='iv'
    ?`<span class="ck-tag iv">${esc(iv.round||'面試')}</span>${iv.mode?`<span class="sub">${esc(iv.mode)}</span>`:''}${iv.result&&!PENDING.includes(iv.result)?`<span class="res res-${esc(iv.result)}">${esc(iv.result)}</span>`:''}`
    :`<span class="ck-tag nx">下一步</span><span class="ck-nx">${esc(d.next||'（沒有寫待辦內容）')}</span>`;
  return `<button type="button" class="ca-it ${e.kind} ${e.past?'past':''}" data-open="${d.id}">
    <span class="ca-t">${esc(when)}</span>
    <span class="ca-w"><span class="ca-c">${esc(d.company||'（未填公司）')}</span><span class="ca-p">${esc(d.position||'')}</span><span class="ca-m">${what}</span></span>
  </button>`;
}
function renderCal(){
  visibleIds=[];updateBulk();
  const today=todayStr();
  if(!calMonth){const t=parseDay(calDay)||new Date();calMonth=new Date(t.getFullYear(),t.getMonth(),1)}
  const y=calMonth.getFullYear(), m=calMonth.getMonth();
  const ev=calEvents(), byDay=new Map();
  ev.forEach(e=>{if(!byDay.has(e.day))byDay.set(e.day,[]);byDay.get(e.day).push(e)});
  const lead=new Date(y,m,1).getDay(), weeks=Math.ceil((lead+new Date(y,m+1,0).getDate())/7);
  const inMonth=ev.filter(e=>e.day.startsWith(`${y}-${pad(m+1)}`));
  const nIv=inMonth.filter(e=>e.kind==='iv').length, nNx=inMonth.length-nIv;
  const cells=[...Array(weeks*7)].map((_,i)=>{
    const t=new Date(y,m,1-lead+i), k=ymd(t), list=byDay.get(k)||[];
    const cls=['cd',t.getMonth()!==m&&'out',k===today&&'today',k===calDay&&'sel',k<today&&'gone',(i%7===0||i%7===6)&&'we'].filter(Boolean).join(' ');
    const shown=list.slice(0,3);
    return `<button type="button" class="${cls}" data-day="${k}" title="${list.length?list.length+' 件事':''}">
      <span class="dn">${t.getDate()}</span>
      <span class="ces">${shown.map(e=>`<span class="ce ${e.kind} ${e.past?'past':''}" data-open="${e.d.id}">${e.kind==='iv'&&e.time?`<b>${e.time}</b>`:''}${esc(e.d.company||'')}</span>`).join('')}${list.length>3?`<span class="ce-more">+${list.length-3}</span>`:''}</span>
    </button>`;
  }).join('');
  const sel=byDay.get(calDay)||[], sd=parseDay(calDay);
  const upNext=ev.find(e=>e.day>=today&&!e.past);
  $('#calendar').innerHTML=`
    <div class="cal-main">
      <div class="cal-h">
        <div class="cal-nav"><button type="button" data-cal="-1" title="上個月">‹</button><div class="cal-ttl">${y} 年 ${m+1} 月</div><button type="button" data-cal="1" title="下個月">›</button></div>
        <button type="button" class="cal-today" data-cal="0">今天</button>
        <span class="cal-sum">這個月 <b>${nIv}</b> 場面試 · <b>${nNx}</b> 個待辦</span>
        <span class="cal-lg"><span><i class="iv"></i>面試</span><span><i class="next"></i>下一步待辦</span></span>
      </div>
      <div class="cal-grid">
        ${[...WD].map((w,i)=>`<div class="cw ${i===0||i===6?'we':''}">${w}</div>`).join('')}
        ${cells}
      </div>
    </div>
    <div class="cal-side">
      <div class="cal-dh">${sd.getMonth()+1} 月 ${sd.getDate()} 日（${WD[sd.getDay()]}）${calDay===today?'<span class="cal-tdy">今天</span>':''}<span class="n">${sel.length?sel.length+' 件':''}</span></div>
      ${sel.length?`<div class="ca-list">${sel.map(calItemHTML).join('')}</div>`
        :`<div class="ca-empty">這天沒有面試或待辦。${upNext&&upNext.day!==calDay?`<button type="button" class="ca-jump" data-day="${upNext.day}">跳到下一個行程：${parseDay(upNext.day).getMonth()+1}/${parseDay(upNext.day).getDate()} ${esc(upNext.d.company||'')}</button>`:''}</div>`}
      <button type="button" class="ca-ics" id="calIcs">📅 把接下來的面試加入手機／電腦行事曆</button>
    </div>`;
  const box=$('#calendar');
  box.querySelectorAll('[data-cal]').forEach(b=>b.onclick=()=>{
    const s=+b.dataset.cal;
    if(!s){calMonth=null;calDay=today}else{calMonth=new Date(y,m+s,1);
      // keep the picked day inside the month on screen, so the list underneath matches it
      const last=new Date(y,m+s+1,0).getDate();calDay=ymd(new Date(y,m+s,Math.min(sd.getDate(),last)))}
    renderCal();
  });
  box.querySelectorAll('.cd,.ca-jump').forEach(c=>c.onclick=e=>{
    // with a mouse, a name inside the day opens that record straight away; on a phone the names are just dots
    const hit=e.target.closest('.ce[data-open]');
    if(hit&&!PHONE.matches){openView(hit.dataset.open);return}
    calGo(c.dataset.day);
  });
  box.querySelectorAll('.ca-it').forEach(b=>b.onclick=()=>openView(b.dataset.open));
  $('#calIcs').onclick=()=>{const l=upcomingPairs(0);if(!l.length)return toast('目前沒有接下來的面試');downloadICS(l,`面試行事曆_${today}.ics`)};
}
