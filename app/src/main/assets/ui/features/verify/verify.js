/* ===== APEX VERIFY: проверка ответа ИИ перед показом (0.70.1) =====
   Режимы (щит у выбора модели): off, smart (самопроверка внутри одного ответа: модель пишет блок <verify>…</verify>,
   потом сам ответ), dual (как smart, плюс аудит: после ответа второй проход подключённым критиком; PASS или до трёх замечаний).
   Ход чата (core/messages.js): Verify.plan() до запроса → Verify.start() перед каждым запуском → Verify.feed() на каждом куске
   (отдаёт только текст ответа, блок проверки уходит в m.vg.logs) → Verify.finish() в конце потока (отдаёт остаток буфера)
   → Verify.done() после успешного ответа (запускает аудит в dual).
   m.vg = {mode, cls, st, ms, conf, n, logs, audit}. Chx.ser и Chx.hyd сохраняют его в историю (колонка msgs, миграции нет).
   Ключи не трогаем: критик вызывает провайдера через Native.run('chat') по его id, ключ берёт Kotlin.
   Убрать модуль: удалить папку features/verify, строку в index.html и вызовы Verify в core/messages.js (все защищены typeof). */
const Verify=(()=>{
 const K='kairema.verify.v1';
 const MODES=['off','smart','dual'];
 const LABEL={off:'Выкл',smart:'Умная проверка',dual:'Двойной аудит'};
 const TAG_OPEN='<verify>',TAG_CLOSE='</verify>';
 /* Короче этого и без признаков кода/ошибок/архитектуры: простой запрос, без блока проверки и с низкой температурой. */
 const LIMIT=120;
 const CODE_RE=/```|~~~/;
 const CODE_LINE=/^\s*(function\b|def\s|class\s|import\s|from\s+\S+\s+import\b|const\s|let\s|var\s|fun\s|return\b|#include\b|SELECT\s|CREATE\s+TABLE\b)/im;
 const ERR_RE=/(traceback|stack\s?trace|exception|\berror\b|\bfailed\b|\bcrash|nullpointer|\bat\s+\S+\s*\(|ошиб|исключени|краш|падает|не\s+работает)/i;
 const ARCH_RE=/(архитектур|рефактор|refactor|architect|миграц|migrat|спроектир|design\s+pattern|паттерн|перепиш|rewrite|оптимизир|optimi[sz]|интеграц|integrat|пайплайн|pipeline)/i;
 const SIMPLE_SYS='Не выдумывай. Если не уверен в факте, в названии функции, API, файла или числе, прямо скажи об этом одной фразой. Не добавляй то, о чём не спрашивали.';
 const COMPLEX_SYS=[
  '[APEX VERIFICATION PROTOCOL] Before writing your response, execute a compressed, high-density engineering audit inside <verify>...</verify> tags.',
  'RULES:',
  '1. TELEGRAPHIC DENSITY: the <verify> block is at most 70 tokens. No prose, no filler.',
  '2. MANDATORY CHECKS: [CONTEXT] what the task really needs; [API_TRUTH] each library, method and signature you plan to use exists in the stated version; [EDGE_CASES] 2-3 concrete failure points; [CONFIDENCE] HIGH or MEDIUM, and for MEDIUM the exact missing pieces.',
  '3. OUTPUT DISCIPLINE: after </verify> write only the clean, production-ready result. No filler, no placeholders such as "// TODO".',
  '4. STRICT ABSTENTION: if information you need is missing, output <verify>[HALT: MISSING_CONTEXT]</verify> and then ask 1-2 precise questions instead of guessing.',
  '5. MINIMAL DIFF & NO OVERENGINEERING:',
  '   - Fix ONLY real bugs, crashes, leaks, and requested changes.',
  '   - DO NOT rewrite working architecture from scratch, add unrequested options/configs, or invent complex abstractions unless explicitly asked.',
  '   - Keep the output as compact and fast to generate as possible.',
  'Write the visible answer in the language of the user.'
 ].join('\n');
 const CRITIC_SYS='Ты — строгий ревьюер кода и фактов. Найди в ответе ниже ТОЛЬКО реальные баги, несуществующие методы/библиотеки, логические противоречия или нарушение условий запроса. Если ошибок нет — ответь одним словом: PASS. Если есть — перечисли их телеграфным списком (макс. 3 пункта).';
 const SHIELD='<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>';

 let st={mode:'off',critic:''};
 try{const o=JSON.parse(localStorage.getItem(K)||'null');if(o&&typeof o==='object'){if(MODES.includes(o.mode))st.mode=o.mode;if(typeof o.critic==='string')st.critic=o.critic.slice(0,80)}}catch(e){}
 const save=()=>{try{localStorage.setItem(K,JSON.stringify(st))}catch(e){}};
 const live=new WeakMap();   /* m -> {p, s, ended, lp}: разбор потока на время ответа */
 const auditing=new WeakSet();
 /* Таймаут критика, мс: не дождались — аудит тихо снимается без ошибки, ответ остаётся как был. */
 const cfg={criticTimeoutMs:15000};
 /* Агентский режим (Coder) сам вызывает инструменты и пишет файлы: там аудит не запускаем, чтобы не плодить запросы и не ловить 429. */
 const agentOn=()=>{try{return typeof Coder!=='undefined'&&typeof Coder.on==='function'&&!!Coder.on()}catch(e){return false}};
 const running=m=>{const L=live.get(m);return!!(L&&!L.ended)};
 const mk=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
 const feel=n=>{try{if(typeof Feel==='undefined')return;if(n==='error'&&Feel.error)Feel.error();else if(n==='done'&&Feel.done)Feel.done();else if(Feel.tick)Feel.tick()}catch(e){}};
 const persist=()=>{try{if(typeof Chx!=='undefined'&&Chx.persist)Chx.persist()}catch(e){}};
 const cmp=()=>(typeof Chat!=='undefined'&&Chat.cmp&&Chat.cmp.setText)?Chat.cmp:null;
 const pickProv=()=>{try{return typeof actProv==='function'?actProv():null}catch(e){return null}};

 /* Классификатор без токенов: простой или сложный запрос. */
 const classify=text=>{const t=String(text||'');if(t.length>=LIMIT)return'complex';if(CODE_RE.test(t)||CODE_LINE.test(t)||ERR_RE.test(t)||ARCH_RE.test(t))return'complex';return'simple'};

 /* План на один запрос: null, если проверка выключена. */
 function plan(text){
  if(st.mode==='off'||agentOn())return null;
  const cls=classify(text);
  /* req — поля запроса к провайдеру: temp для стабильного ответа, rcap — ограничить размышления (Bridge.kt, VerifyRules.kt). */
  return cls==='simple'
   ?{mode:st.mode,cls,sys:'\n\n'+SIMPLE_SYS,temp:0.2,tag:false,req:{temp:0.2,rcap:true}}
   :{mode:st.mode,cls,sys:'\n\n'+COMPLEX_SYS,temp:0.1,tag:true,req:{temp:0.1,rcap:true}};
 }

 /* Разбор блока проверки: остановлен ли ответ, уверенность и сколько проверок выведено (из четырёх). */
 function analyze(txt){
  const s=String(txt||'');
  const c=s.match(/\[CONFIDENCE\][^\n]*?\b(HIGH|MEDIUM|LOW|MISSING_CONTEXT)\b/i);
  const names=['CONTEXT','API_TRUTH','EDGE_CASES','CONFIDENCE'];
  return{halt:/\[HALT\b/i.test(s),conf:c?c[1].toUpperCase():'',n:names.filter(k=>s.indexOf('['+k+']')>=0).length};
 }

 const newState=p=>({p,ph:p.tag?'WAIT':'BODY',buf:'',vr:'',t0:0,bs:0,lp:0});

 function closeLog(m,s){
  const a=analyze(s.vr),v=m.vg;
  v.logs=s.vr.trim();v.ms=Date.now()-s.t0;v.conf=a.conf;v.n=a.n;v.st=a.halt?'halt':'ok';
 }

 /* Начало запуска: сбрасывает разбор (повтор запроса тоже сюда). */
 function start(m,d,p){
  if(!m||!p)return;
  live.set(m,{p,s:newState(p),ended:0,lp:0});
  m.vg={mode:p.mode,cls:p.cls,st:p.tag?'wait':'plain',ms:0,conf:'',n:0,logs:''};
  paint(d,m);
 }

 /* Кусок потока → текст для ответа. Блок <verify> уходит в m.vg.logs и в капсулу, тег может прийти по частям. */
 function feed(m,d,t){
  const L=live.get(m);if(!L||L.ended)return t;
  const s=L.s;let out='',x=String(t||''),ch=0;
  while(x){
   if(s.ph==='BODY'){let b=x;x='';if(!s.bs){b=b.replace(/^\s+/,'');if(b)s.bs=1}out+=b}
   else if(s.ph==='WAIT'){
    s.buf+=x;x='';
    const h=s.buf.replace(/^\s+/,'');
    if(h.startsWith(TAG_OPEN)){s.ph='IN';s.t0=Date.now();x=h.slice(TAG_OPEN.length);s.buf=''}
    else if((h&&!TAG_OPEN.startsWith(h))||(!h&&s.buf.length>=12)){s.ph='BODY';m.vg.st='none';ch=1;x=s.buf;s.buf=''}
   }
   else{
    s.vr+=x;x='';
    const j=s.vr.indexOf(TAG_CLOSE);
    if(j>=0){
     const rest=s.vr.slice(j+TAG_CLOSE.length);s.vr=s.vr.slice(0,j);
     closeLog(m,s);s.ph='BODY';ch=1;x=rest;
    }
   }
  }
  if(s.ph==='IN'){
   m.vg.logs=s.vr.replace(/<\/?[a-z]*$/i,'').trim();m.vg.ms=Date.now()-s.t0;
   if(Date.now()-s.lp>200){s.lp=Date.now();ch=1}
  }
  if(ch)paint(d,m);
  return out;
 }

 /* Конец потока: отдаёт текст, который парсер ещё держал в буфере (короткий ответ без тега). */
 function finish(m,d){
  const L=live.get(m);if(!L||L.ended)return'';
  const s=L.s;let out='';
  if(s.ph==='WAIT'){
   const h=s.buf.replace(/^\s+/,'');
   s.buf='';
   if(h&&!TAG_OPEN.startsWith(h)){out=h;m.vg.st='none'}
  }
  if(s.ph==='IN'){m.vg.st='cut';m.vg.logs=s.vr.trim();m.vg.ms=Date.now()-s.t0}
  L.ended=1;
  paint(d,m);
  return out;
 }

 /* Успешный ответ: фиксируем капсулу, в dual запускаем аудит. q — текст вопроса. */
 function done(m,d,q,pv){
  const v=m&&m.vg;if(!v)return;
  if(v.st==='wait')v.st='none';
  paint(d,m);
  feel('done');
  if(v.mode==='dual'&&!agentOn())runAudit(m,d,q,pv);
  persist();
 }

 function pickCritic(pv){
  const ok=((typeof S!=='undefined'&&S.providers)||[]).filter(x=>x.ok);
  const c=st.critic&&ok.find(x=>x.id===st.critic);
  return c||pv||null;
 }

 /* Разбор ответа критика: PASS, либо до трёх замечаний. */
 function parseAudit(raw){
  const s=String(raw||'').trim();
  if(!s)return{st:'err',items:[],why:'пустой ответ'};
  if(/^PASS\b/i.test(s)||/^(ошибок нет|без замечаний)/i.test(s))return{st:'pass',items:[]};
  const items=s.split('\n').map(x=>x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/,'').trim()).filter(Boolean).slice(0,3).map(x=>x.slice(0,300));
  return{st:'found',items};
 }

 /* Аудит: второй проход критиком в фоне. Ключ остаётся в Kotlin: передаём только id провайдера. */
 function runAudit(m,d,q,pv){
  if(agentOn())return;
  const v=m.vg||(m.vg={});
  const c=pickCritic(pv);
  if(!c||typeof Native==='undefined'||!Native.run){v.audit={st:'err',items:[],why:'нет подключённого провайдера'};paint(d,m);return}
  auditing.add(m);v.audit={st:'run',items:[]};paint(d,m);
  let raw='',fin=0,pr=null,tm=0;
  /* a === null: таймаут. Аудит снимается без строки об ошибке, чтобы не мешать чтению ответа. */
  const finish=a=>{
   if(fin)return;fin=1;clearTimeout(tm);auditing.delete(m);
   if(a)v.audit=a;else delete v.audit;
   paint(d,m);persist();
   if(a)feel(a.st==='found'?'error':'tick');
  };
  const h=[{role:'user',content:'Вопрос пользователя:\n'+String(q||'').slice(0,4000)+'\n\nОтвет для проверки:\n'+String(m.t||'').slice(0,12000)}];
  /* Критик: размышления выключены (think 0), effort минимальный (rcap, rcrit). */
  const p={id:c.id,url:c.url,model:c.model,system:CRITIC_SYS,think:0,temp:0,maxtok:250,rcap:true,rcrit:true};
  try{pr=Native.run('chat',[JSON.stringify(p),JSON.stringify(h)],t=>{const k=t.charCodeAt(0);if(k>=1&&k<=5)return;if(!fin)raw+=t})}
  catch(e){pr=Promise.reject(e)}
  tm=setTimeout(()=>{try{if(pr&&pr.id)Native.cancel(pr.id)}catch(e){}finish(null)},cfg.criticTimeoutMs);
  pr.then(()=>finish(parseAudit(raw)),e=>finish({st:'err',items:[],why:String(e&&e.message||'ошибка')}));
 }

 const titleOf=(v,run)=>{
  if(v.st==='wait')return run?'Проверка…':'Проверка не завершена';
  if(v.st==='ok')return'✓ Проверено за '+(v.ms/1000).toFixed(1)+'s'+(v.conf?' • '+v.conf:'');
  if(v.st==='halt')return'⏸ Нужны уточнения';
  if(v.st==='none')return'Проверка не выведена моделью';
  if(v.st==='cut')return'Проверка оборвана';
  return'Аудит ответа';
 };
 const checkName=l=>/\[EDGE_CASES\]/.test(l)?'Проверка API и edge-cases…':/\[API_TRUTH\]/.test(l)?'Проверка API…':/\[CONTEXT\]/.test(l)?'Проверка контекста…':'Проверка…';
 function pill(a){
  if(!a)return null;
  if(a.st==='run')return mk('span','vc-aud run','Аудит…');
  if(a.st==='pass')return mk('span','vc-aud ok','✓ Аудит пройден');
  if(a.st==='found')return mk('span','vc-aud warn','! Найдено замечаний: '+a.items.length);
  const e=mk('span','vc-aud err','Аудит недоступен');if(a.why)e.title=a.why;return e;
 }
 /* Текст вопроса берём из предыдущего сообщения на экране: после перезагрузки в памяти его нет. */
 const qText=d=>{const p=d&&d.previousElementSibling;const b=p&&p.querySelector&&p.querySelector('.bd');return b?b.textContent:''};

 /* Капсула над ответом. Весь текст модели вставляем через textContent. */
 function paint(d,m){
  if(!d||!m||!d.querySelector)return;
  const v=m.vg;
  const show=!!v&&((v.st&&v.st!=='plain')||!!v.audit);
  let cap=d.querySelector(':scope>.vcap');
  if(!show){if(cap)cap.remove();return}
  if(!cap){cap=mk('div','vcap');cap.setAttribute('role','status');d.insertBefore(cap,d.querySelector('.bd')||d.firstChild)}
  cap._m=m;cap._d=d;
  if(!cap._h){cap._h=1;cap.addEventListener('click',onCap)}
  const run=running(m),busy=run||auditing.has(m);
  cap.dataset.st=run?'run':(v.st||'');
  cap.textContent='';
  const head=mk('button','vc-head');head.type='button';head.setAttribute('aria-expanded',cap.dataset.open==='1'?'true':'false');
  head.append(mk('span','vc-dot'),mk('span','vc-title',titleOf(v,run)));
  const pl=pill(v.audit);if(pl)head.append(pl);
  cap.append(head);
  if(run)cap.append(mk('div','vc-live',checkName(v.logs||'')));
  const body=mk('div','vc-body');body.hidden=cap.dataset.open!=='1';
  if(v.logs)body.append(mk('pre','vc-log',v.logs));
  if(v.audit&&v.audit.items&&v.audit.items.length){const ul=mk('ul','vc-items');v.audit.items.forEach(x=>ul.append(mk('li','',x)));body.append(ul)}
  const act=mk('div','vc-act');
  if(!busy){
   const b1=mk('button','vc-btn','Перепроверить другой моделью');b1.type='button';b1.dataset.a='recheck';act.append(b1);
   if(v.conf==='MEDIUM'||v.conf==='MISSING_CONTEXT'||v.st==='halt'){const b2=mk('button','vc-btn','Уточнить детали');b2.type='button';b2.dataset.a='refine';act.append(b2)}
   if(v.audit&&v.audit.st==='found'){const b3=mk('button','vc-btn','Исправить автоматически');b3.type='button';b3.dataset.a='fix';act.append(b3)}
  }
  body.append(act);cap.append(body);
 }

 function onCap(e){
  const cap=e.currentTarget,m=cap._m,d=cap._d;
  if(e.target.closest('.vc-head')){cap.dataset.open=cap.dataset.open==='1'?'0':'1';paint(d,m);return}
  const b=e.target.closest('[data-a]');if(!b)return;
  const a=b.dataset.a;
  if(a==='recheck'){if(!auditing.has(m))runAudit(m,d,qText(d),pickProv())}
  else if(a==='refine'){const c=cmp();if(c){c.setText('Уточню детали: ');const ta=c.querySelector('textarea');if(ta)ta.focus()}}
  else if(a==='fix'){
   const c=cmp(),items=(m.vg&&m.vg.audit&&m.vg.audit.items)||[];
   if(!c||!items.length)return;
   c.setText('Проверь свой последний ответ по замечаниям аудита и выдай исправленную версию целиком, без пояснений о самой проверке:\n'+items.map(x=>'- '+x).join('\n'));
   const sd=c.querySelector('.send');if(sd&&!sd.disabled)sd.click();
  }
 }

 /* Кнопка-щит в композере: короткое касание — выкл / умная, долгое — меню режимов и критика. */
 let pop=null;
 function closePop(){if(pop){pop.remove();pop=null}document.removeEventListener('pointerdown',outside,true)}
 function outside(e){if(pop&&!pop.contains(e.target)&&!(e.target.closest&&e.target.closest('.vf')))closePop()}
 function setMode(k){if(!MODES.includes(k))return;st.mode=k;save();syncBtns();feel('tick')}
 function openPop(anchor){
  closePop();
  pop=mk('div','vpop');pop.setAttribute('role','menu');
  MODES.forEach(k=>{const b=mk('button','vpop-i',LABEL[k]);b.type='button';b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',st.mode===k?'true':'false');b.onclick=()=>{setMode(k);closePop()};pop.append(b)});
  const sel=document.createElement('select');sel.className='vpop-sel';sel.setAttribute('aria-label','Модель критика');
  const first=mk('option','','Как основная модель');first.value='';sel.append(first);
  ((typeof S!=='undefined'&&S.providers)||[]).filter(x=>x.ok).forEach(p=>{const o=mk('option','',p.name+' · '+p.model);o.value=p.id;sel.append(o)});
  sel.value=st.critic||'';
  sel.onchange=()=>{st.critic=sel.value;save()};
  pop.append(mk('div','vpop-lab','Критик для аудита'),sel);
  document.body.append(pop);
  const r=anchor.getBoundingClientRect();
  pop.style.left=Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-8))+'px';
  pop.style.bottom=Math.max(8,innerHeight-r.top+8)+'px';
  setTimeout(()=>document.addEventListener('pointerdown',outside,true),0);
 }
 /* Вид одной кнопки. Композер собирается до вставки в документ, поэтому кнопку красим прямо, а не через поиск по документу. */
 function paintBtn(b){
  const on=st.mode!=='off';
  b.classList.toggle('on',on);
  b.setAttribute('aria-pressed',on?'true':'false');
  b.setAttribute('aria-label','Проверка ответа: '+LABEL[st.mode]);
  b.title='Проверка ответа: '+LABEL[st.mode];
 }
 function syncBtns(){document.querySelectorAll('.vf').forEach(paintBtn)}
 function bind(w){
  const anchor=w&&w.querySelector&&w.querySelector('.chip2');
  if(!anchor||w.querySelector('.vf'))return;
  const b=mk('button','cb vf');b.type='button';b.innerHTML=SHIELD;
  let tm=0,long=0;
  b.addEventListener('pointerdown',()=>{long=0;clearTimeout(tm);tm=setTimeout(()=>{long=1;openPop(b)},500)});
  ['pointerup','pointercancel','pointerleave'].forEach(ev=>b.addEventListener(ev,()=>clearTimeout(tm)));
  b.addEventListener('contextmenu',e=>e.preventDefault());
  b.addEventListener('click',()=>{if(long){long=0;return}closePop();setMode(st.mode==='off'?'smart':'off')});
  paintBtn(b);anchor.after(b);
 }

 /* Старые чаты: капсула нужна и после перезагрузки (msg:render рисует её по m.vg). */
 if(typeof Hooks!=='undefined')Hooks.on('msg:render',(d,m)=>{if(m&&m.vg)paint(d,m)});

 return{plan,classify,analyze,parseAudit,start,feed,finish,done,bind,syncBtns,setMode,
  get mode(){return st.mode},get critic(){return st.critic},LABEL,_live:live,_cfg:cfg};
})();
