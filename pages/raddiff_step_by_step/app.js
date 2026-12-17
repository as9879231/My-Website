(function(){
  const steps=[...document.querySelectorAll('.step')];
  const rail=document.getElementById('railList');
  const bar=document.getElementById('bar'), count=document.getElementById('count');
  let cur=0; const seen=new Set();
  let lastGroup='';
  steps.forEach((s,i)=>{
    const g=s.dataset.group;
    if(g!==lastGroup){const h=document.createElement('li');h.className='group';h.textContent=g;rail.appendChild(h);lastGroup=g;}
    const li=document.createElement('li');const b=document.createElement('button');
    b.innerHTML='<span class="n">'+String(i).padStart(2,'0')+'</span><span>'+s.dataset.title+'</span>';
    b.onclick=()=>go(i);li.appendChild(b);rail.appendChild(li);
  });
  const btns=[...rail.querySelectorAll('button')];
  function go(i){
    if(i<0||i>=steps.length)return;
    cur=i;seen.add(i);
    steps.forEach((s,k)=>s.classList.toggle('on',k===i));
    btns.forEach((b,k)=>{b.classList.toggle('on',k===i);b.classList.toggle('done',seen.has(k)&&k!==i);});
    bar.style.width=((i+1)/steps.length*100)+'%';
    count.textContent=(i+1)+' / '+steps.length;
    document.getElementById('prev').style.visibility=i===0?'hidden':'visible';
    document.getElementById('next').textContent=i===steps.length-1?'讀完了':'下一步 →';
    try{history.replaceState(null,'','#'+i);}catch(e){}
    try{window.scrollTo({top:0,behavior:'smooth'});}catch(e){window.scrollTo(0,0);}
    onShow(steps[i]);
  }
  document.getElementById('prev').onclick=()=>go(cur-1);
  document.getElementById('next').onclick=()=>go(cur+1);
  document.addEventListener('keydown',e=>{
    if(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName))return;
    if(e.key==='ArrowRight')go(cur+1); if(e.key==='ArrowLeft')go(cur-1);
  });

  /* Step 01: state chips */
  const stateText={
    new:'<b>新出現</b>：上次沒有，這次有。例：「這次出現了肺炎」。',
    worse:'<b>惡化</b>：上次就有，這次更嚴重。例：「肋膜積水從少量變成中量」。',
    better:'<b>改善</b>：上次就有，這次變輕。例：「肺水腫減輕了」。',
    gone:'<b>消失</b>：上次有，這次沒了。例：「氣胸已經消失」。論文用的英文是 resolved／disappeared。',
    stable:'<b>穩定</b>：兩次差不多。例：「心臟大小沒有變化」。'
  };
  document.querySelectorAll('#stateChips .chip').forEach(c=>c.onclick=()=>{
    document.querySelectorAll('#stateChips .chip').forEach(x=>x.classList.remove('on'));
    c.classList.add('on');document.getElementById('stateOut').innerHTML=stateText[c.dataset.s];
  });

  /* Step 05: walkthrough */
  let w=0;const boxes=[...document.querySelectorAll('#walk .stage-box')];
  document.getElementById('walkNext').onclick=()=>{if(w<boxes.length-1){w++;boxes[w].classList.add('show');}};
  document.getElementById('walkReset').onclick=()=>{w=0;boxes.forEach((b,k)=>b.classList.toggle('show',k===0));};

  /* Step 06: utility */
  const sA=document.getElementById('sA'),sR=document.getElementById('sR'),sM=document.getElementById('sM');
  function util(){
    const A=+sA.value,R=+sR.value,M=+sM.value;
    document.getElementById('vA').textContent=A;document.getElementById('vR').textContent=R;document.getElementById('vM').textContent=M;
    const s=2.0*A-1.5*R-0.3*M;
    document.getElementById('sOut').textContent=s.toFixed(2);
    document.getElementById('sVerdict').innerHTML=s>0.3?'<span class="tag ok">&gt; 0.3 → 選用這個工具</span>':'<span class="tag bad">≤ 0.3 → 不選</span>';
  }
  [sA,sR,sM].forEach(x=>x.oninput=util);util();

  /* Step 06: jaccard */
  const ents=[['肋膜積水',1,1],['肺炎',1,1],['心臟肥大',0,1],['肺水腫',0,0],['氣胸',0,0],['肺塌陷',1,0]];
  const jb=document.querySelector('#jacTable tbody');
  function jac(){
    jb.innerHTML='';
    ents.forEach((e,i)=>{
      const tr=document.createElement('tr');
      tr.innerHTML='<td>'+e[0]+'</td>';
      [1,2].forEach(k=>{const td=document.createElement('td');const b=document.createElement('button');b.className='chip'+(e[k]?' on':'');b.textContent=e[k]?'有':'沒有';b.onclick=()=>{e[k]=e[k]?0:1;jac();};td.appendChild(b);tr.appendChild(td);});
      jb.appendChild(tr);
    });
    const inter=ents.filter(e=>e[1]&&e[2]).length, uni=ents.filter(e=>e[1]||e[2]).length;
    const J=uni?inter/uni:0;
    document.getElementById('jacOut').textContent=inter+' / '+uni+' = '+J.toFixed(3);
    document.getElementById('jacVerdict').innerHTML=J>1/6?'<span class="tag ok">&gt; 0.167 → 選用檢索</span>':'<span class="tag bad">≤ 0.167 → 不選</span>';
  }
  jac();

  /* Step 09: overlap */
  const ref='the pleural effusion has increased'.split(' ');
  const ovSel=document.getElementById('ovSel');
  const ovNotes={'the pleural effusion has decreased':'<span class="tag bad">意思相反，重疊卻很高</span>','the pleural effusion has increased':'<span class="tag ok">完全正確</span>','there is new pneumonia':'<span class="tag bad">講錯病灶</span>','pleural effusion is worse':'<span class="tag ok">意思正確，重疊卻較低</span>'};
  function ov(){
    const words=ovSel.value.split(' ');const sh=ref.filter(x=>words.includes(x)).length;
    document.getElementById('ovOut').textContent=Math.round(sh/ref.length*100)+'%';
    document.getElementById('ovNote').innerHTML=ovNotes[ovSel.value];
  }
  ovSel.onchange=ov;ov();

  /* Step 10: matrix */
  const S=['未提到','穩定','惡化','改善','新出現','消失'];
  const W=[[0,-.5,-.5,-.5,-.5,-.5],[-.5,1,0,0,0,0],[-.5,.2,1,-1,.5,0],[-.5,.2,-1,1,0,.5],[-.5,0,.5,0,1,-1],[-.5,0,0,.5,-1,1]];
  function color(v){if(v===1)return['#0f2233','#fff'];if(v>=.5)return['#5f7d91','#fff'];if(v>0)return['#b9c8d2','#0f2233'];if(v===0)return['#f4f6f7','#8a99a4'];if(v===-1)return['#c62f2f','#fff'];return['#f2c4b3','#0f2233'];}
  function explain(r,c){
    const v=W[r][c];
    if(r===0&&c===0)return'兩邊都沒提到：<b>不納入計分</b>（不在集合 U 裡）。';
    let t='標準答案「'+S[r]+'」，模型說「'+S[c]+'」：<b>'+(v>0?'+':'')+v+'</b>。';
    if(r===c)t+='完全答對。';
    else if(r===0)t+='模型<b>多講</b>了標準答案沒提的病灶。';
    else if(c===0)t+='模型<b>漏講</b>了這個病灶。';
    else if(v===-1)t+='<b>方向完全相反</b>，扣最重。';
    else if(v===.5)t+='（我的理解：方向相同，算部分正確。）';
    else if(v===.2)t+='（我的理解：至少有提到這個病灶，但沒看出變化，給一點分。）';
    else t+='狀態不同，不加也不扣。';
    return t;
  }
  const mt=document.getElementById('matrix');
  let h='<tr><th></th>'+S.map(s=>'<th>'+s+'</th>').join('')+'</tr>';
  W.forEach((row,r)=>{h+='<tr><td class="rh">'+S[r]+'</td>'+row.map((v,c)=>{const[bg,fg]=color(v);return'<td data-r="'+r+'" data-c="'+c+'" style="background:'+bg+';color:'+fg+'">'+(r===0&&c===0?'不計':v)+'</td>';}).join('')+'</tr>';});
  mt.innerHTML=h;
  mt.querySelectorAll('td[data-r]').forEach(td=>td.onclick=()=>{
    mt.querySelectorAll('td.sel').forEach(x=>x.classList.remove('sel'));td.classList.add('sel');
    document.getElementById('cellOut').innerHTML=explain(+td.dataset.r,+td.dataset.c);
  });

  /* Step 10: WSS calc */
  const rows=[['肋膜積水',2,2],['心臟肥大',0,2],['肺炎',0,0],['氣胸',0,0]];
  const wb=document.querySelector('#wssTable tbody');
  function sel(v,cb){const s=document.createElement('select');S.forEach((n,i)=>{const o=document.createElement('option');o.value=i;o.textContent=n;if(i===v)o.selected=true;s.appendChild(o);});s.onchange=()=>cb(+s.value);return s;}
  function wss(){
    wb.innerHTML='';let sum=0,u=0;
    rows.forEach(r=>{
      const tr=document.createElement('tr');tr.innerHTML='<td>'+r[0]+'</td>';
      const a=document.createElement('td');a.appendChild(sel(r[1],v=>{r[1]=v;wss();}));tr.appendChild(a);
      const b=document.createElement('td');b.appendChild(sel(r[2],v=>{r[2]=v;wss();}));tr.appendChild(b);
      const c=document.createElement('td');c.className='mono';
      if(r[1]===0&&r[2]===0){c.innerHTML='<span class="mut">不計</span>';}else{const v=W[r[1]][r[2]];sum+=v;u++;c.textContent=(v>0?'+':'')+v;}
      tr.appendChild(c);wb.appendChild(tr);
    });
    document.getElementById('wssU').textContent=u;
    document.getElementById('wssOut').textContent=u?(sum/u).toFixed(3):'0（U 為空）';
  }
  wss();

  /* Step 12/13: charts (lazy) */
  const methods=['EKAID','HuatuoGPT-Vision-7B','MedGemma-4B','Lingshu-7B','Hulu-Med-4B','Hulu-Med-7B','Qwen3-VL-2B 未微調','Qwen3-VL-2B 一般微調','RadDiff-Agent'];
  const cols=['Micro-P','Micro-R','Micro-F1','Macro-P','Macro-R','Macro-F1','RadGraph-F1','RadCT-WSS'];
  const data=[
    [.167,.126,.143,.355,.226,.245,.210,-.412],
    [.069,.082,.075,.292,.224,.213,.061,-.390],
    [.126,.163,.142,.217,.246,.208,.049,-.365],
    [.048,.035,.040,.199,.226,.179,.058,-.390],
    [.136,.109,.121,.222,.226,.206,.060,-.398],
    [.114,.099,.106,.229,.230,.201,.075,-.388],
    [.125,.128,.127,.281,.220,.203,.226,-.380],
    [.300,.227,.258,.342,.302,.319,.211,-.289],
    [.302,.257,.278,.480,.347,.377,.260,-.268]];
  const rt=document.getElementById('resTable');
  let th='<thead><tr><th>方法</th>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>';
  data.forEach((r,i)=>{th+='<tr class="'+(i===8?'me':'')+'"><td>'+methods[i]+'</td>'+r.map((v,k)=>{const best=Math.max(...data.map(x=>x[k]));return'<td class="mono'+(v===best?' best':'')+'">'+v.toFixed(3)+'</td>';}).join('')+'</tr>';});
  rt.innerHTML=th+'</tbody>';
  let resChart=null,metric=5;
  const mc=document.getElementById('metricChips');
  cols.forEach((c,k)=>{const b=document.createElement('button');b.className='chip'+(k===metric?' on':'');b.textContent=c;b.onclick=()=>{metric=k;mc.querySelectorAll('.chip').forEach((x,j)=>x.classList.toggle('on',j===k));if(chartOk('resChart'))drawRes();};mc.appendChild(b);});
  function drawRes(){
    const order=data.map((r,i)=>[methods[i],r[metric],i]).sort((a,b)=>b[1]-a[1]);
    const cfg={labels:order.map(o=>o[0]),datasets:[{data:order.map(o=>o[1]),backgroundColor:order.map(o=>o[2]===8?'#ff5a1f':o[2]===7?'#0f2233':'#b9c8d2'),borderWidth:0}]};
    if(resChart){resChart.data=cfg;resChart.update();return;}
    resChart=new Chart(document.getElementById('resChart'),{type:'bar',data:cfg,options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{grid:{color:'#e3eaee'}},y:{grid:{display:false},ticks:{color:'#0f2233'}}}}});
  }
  let toolChart=null;
  function drawTools(){
    if(toolChart)return;
    toolChart=new Chart(document.getElementById('toolChart'),{type:'bar',data:{labels:['檢索','分類','不用工具','偵測'],datasets:[{data:[57.831,41.821,36.531,2.923],backgroundColor:['#ff5a1f','#0f2233','#b9c8d2','#b9c8d2']}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{beginAtZero:true,max:70,title:{display:true,text:'%'}},x:{grid:{display:false}}}}});
  }
  function chartOk(id){
    if(typeof Chart!=='undefined')return true;
    const c=document.getElementById(id);
    if(c&&!c.dataset.msg){c.dataset.msg=1;const p=document.createElement('p');p.className='mut';p.style.margin='0';p.textContent='圖表需要連上網路才能載入。下面的表格有一樣的數字。';c.parentNode.replaceChild(p,c);}
    return false;
  }
  function onShow(s){
    if(s.querySelector('#resChart'))setTimeout(()=>{if(chartOk('resChart'))drawRes();},30);
    if(s.querySelector('#toolChart'))setTimeout(()=>{if(chartOk('toolChart'))drawTools();},30);
  }
  window.addEventListener('beforeprint',()=>{try{if(typeof Chart!=='undefined'){drawRes();drawTools();}}catch(e){}});

  /* Step 15: quizzes */
  const qs=[
    ['工具講錯（多講）扣 1.5 分，漏掉只扣 0.3 分，原因最可能是？',['漏掉比較常發生','誤導比沒幫上忙更糟','為了讓分數變成正的'],1,'論文沒有解釋權重怎麼來的，這是最合理的推論：工具亂講會把答案帶偏，漏掉頂多是沒幫上忙。報告時要說「我的理解是」。'],
    ['考試（推理）時，模型看得到標準答案嗎？',['看得到，用來驗證工具','看不到，只有圖片、問題和工具結果','只有驗證步驟看得到'],1,'標準答案只用來產生訓練示範。推理時模型完全看不到。'],
    ['標準答案「惡化」、模型說「改善」，RadCT-WSS 給幾分？',['−0.5','0','−1'],2,'方向相反是最嚴重的錯，扣 1 分。漏講或多講才是 −0.5。'],
    ['為什麼 RadCT-WSS 要排除「兩邊都沒提到」的病灶？',['讓評分集中在答案有討論的病灶上','因為抽取器抓不到','為了讓計算更快'],0,'論文的說法是「focusing evaluation on the findings discussed」，也就是把評分集中在有被討論的病灶。延伸理解：20 個病灶大多沒被提到，全算進來會稀釋真正的錯誤。'],
    ['最能說明「學會用工具」有效的比較是？',['RadDiff-Agent 對上 7B 醫療模型','RadDiff-Agent 對上同一個 2B 模型的一般微調','RadDiff-Agent 對上 EKAID'],1,'同一個 2B 模型、同樣的一般微調起點，RadDiff-Agent 多了第二階段的工具軌跡訓練：Macro-F1 0.319 → 0.377。'],
    ['圖 1 的例子：A=1、R=1、M=0，效用分數是？會選用分類工具嗎？',['0.5，會選用','−0.5，不選','0.2，不選'],0,'2.0×1 − 1.5×1 − 0.3×0 = 0.5，大於門檻 0.3，所以選用。']
  ];
  const qz=document.getElementById('quizzes');
  qs.forEach((q,i)=>{
    const d=document.createElement('div');d.className='quiz card flat';
    d.innerHTML='<div class="q">'+(i+1)+'. '+q[0]+'</div><div class="opts"></div><div class="why">'+q[3]+'</div>';
    const o=d.querySelector('.opts');
    q[1].forEach((t,k)=>{const b=document.createElement('button');b.textContent=t;b.onclick=()=>{if(d.classList.contains('answered'))return;d.classList.add('answered');b.classList.add(k===q[2]?'right':'wrong');o.children[q[2]].classList.add('right');};o.appendChild(b);});
    qz.appendChild(d);
  });

  let start=NaN;try{start=parseInt(location.hash.slice(1));}catch(e){}go(isNaN(start)?0:Math.max(0,Math.min(start,steps.length-1)));
})();
