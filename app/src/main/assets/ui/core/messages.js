/* core/messages.js: СООБЩЕНИЯ, МОСТ К ANDROID (Native), ЧАТ. Часть бывшего большого app.js (разрезан в 0.28.0 без смены поведения; порядок подключения в index.html важен). */
/* ===== ЧАТЫ: сообщения и ответ ИИ ===== */
function msgEl(m,isNew,q){const d=el(`<div class="msg ${m.r} ${isNew?'new':''}"><span class="bd"></span></div>`);const bd=$('.bd',d);if(m.r==='a'&&!m.err&&!q&&m.t)mdRender(bd,m.t,m);else bd.innerHTML=hl(m.t,q);Hooks.run('msg:render',d,m);return d}
function paint(box,msgs,q){box.innerHTML='';if(!msgs.length)box.innerHTML='<div class="empty"><p>Диалог пуст. Напишите первое сообщение.</p></div>';let from=0;if(!q&&!window.PAINT_FULL&&msgs.length>80)from=msgs.length-60;
 if(from){const more=el('<button class="more-old"></button>');const lab=()=>more.textContent=L('Показать ранние')+' ('+from+')';lab();
  more.onclick=()=>{const h=box.scrollHeight,t=box.scrollTop,to=from,f=Math.max(0,from-60),fr=document.createDocumentFragment();for(let i=f;i<to;i++)fr.append(msgEl(msgs[i],0));from=f;more.after(fr);if(from)lab();else more.remove();box.scrollTop=t+(box.scrollHeight-h)};box.append(more)}
 for(let i=from;i<msgs.length;i++)box.append(msgEl(msgs[i],0,q))}
/* Прокрутка чата. scr: принудительно вниз (отправили сообщение, открыли чат). scl: во время потока ответа ведёт вниз,
   ТОЛЬКО пока читатель внизу; как только он потянул чат вверх, не мешаем (b._stk=false), вернулся к низу снова следуем. */
function follow(b){if(b._fw)return;b._fw=1;b._lt=b.scrollTop;
 /* Палец на экране или инерция после него: не двигаем чат. Любое движение вверх выключает следование, возврат к самому низу включает. */
 const rel=()=>{clearTimeout(b._tt);b._tt=setTimeout(()=>{b._tch=0},600)};
 ['touchstart','pointerdown'].forEach(e=>b.addEventListener(e,()=>{b._tch=1;clearTimeout(b._tt)},{passive:true}));
 ['touchend','touchcancel','pointerup','pointercancel'].forEach(e=>b.addEventListener(e,rel,{passive:true}));
 b.addEventListener('wheel',()=>{b._tch=1;rel()},{passive:true});
 b.addEventListener('scroll',()=>{const t=b.scrollTop,d=b.scrollHeight-t-b.clientHeight;if(t<b._lt-2&&!b._prog)b._stk=false;if(d<24)b._stk=true;b._lt=t},{passive:true})}
const jump=b=>{b._prog=1;b.scrollTop=1e6;b._lt=b.scrollTop;requestAnimationFrame(()=>{b._prog=0})};
const scr=b=>{follow(b);b._stk=true;jump(b)};
const scl=b=>{follow(b);if(b._stk!==false&&!b._tch)jump(b)};
function stopTail(d,lbl){const b=el('<button class="more-old stp-c"></button>');b.textContent=L(lbl||'Остановлено. Продолжить');b.onclick=()=>{b.remove();const c=Chat.cmp;if(!c||!c.setText)return;c.setText(L('Продолжи с того места, где остановился.'));const sd=$('.send',c);if(sd&&!sd.disabled)sd.click()};d.append(b)}
/* Кнопка «Повторить вопрос» под ошибкой: убирает ошибку и вопрос, отправляет тот же текст заново. */
function errTail(d,m,msgs){const i=msgs.indexOf(m);const u=i>0?msgs[i-1]:null;if(!u||u.r!=='u')return;const b=el('<button class="more-old stp-c"></button>');b.textContent=L('Повторить вопрос');b.onclick=()=>{const c=Chat.cmp;if(!c||!c.setText)return;msgs.splice(i-1,2);d.remove();c.setText(u.t||'');const sd=$('.send',c);if(sd&&!sd.disabled)sd.click()};d.append(b)}
i18nAdd({"Остановлено. Продолжить":"Stopped. Continue","Ответ оборван лимитом длины. Продолжить":"The answer hit the length limit. Continue","Связь прервалась, ответ неполный. Продолжить":"Connection lost, the answer is incomplete. Continue","Модель только думала и не успела ответить. Нажмите «Быстрый ответ» в меню «+» или повторите вопрос.":"The model only reasoned and did not answer. Pick Quick answer in the + menu or ask again.","Продолжи с того места, где остановился.":"Continue from where you stopped.","Остановить":"Stop"});
/* Чат с архивом, распакованным в папку агента, идёт через агента: только он читает файлы из архива инструментами */
const zipAgent=msgs=>(msgs||[]).some(m=>m&&m.r==='u'&&(m.parts||[]).some(p=>p&&p.agent));
async function respond(msgs,box,tag){if(typeof Coder!=='undefined'&&(Coder.on()||zipAgent(msgs)))return Coder.respond(msgs,box,tag);const m={r:'a',t:''};msgs.push(m);const d=msgEl(m,1);box.append(d);const bd=$('.bd',d);bd.innerHTML='<span class="typing"><i></i><i></i><i></i></span>';scr(box);
 const pv=actProv();
 if(Native.on&&pv){
  if(typeof Vision!=='undefined'&&(await Vision.prepare(msgs,pv))===false){const i=msgs.indexOf(m);if(i>=0)msgs.splice(i,1);d.remove();window.GEN=null;if(Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd();return}
  const anth=/anthropic\.com/.test(pv.url),last=[...msgs].reverse().find(x=>x.r==='u');
  const vp=typeof Verify!=='undefined'?Verify.plan(last?(last.q||last.t):''):null;
  let src=[],serr='',qs=[];
  let nat=false;const mw=typeof Tools!=='undefined'&&Tools.mwebOn();
  if(((S.web&&!mw&&!(typeof isSelfQ==='function'&&isSelfQ(last&&(last.q||last.t))))||(last&&last.deep))&&last){
   const sp=S.sproviders.find(x=>x.ok);
   if(last.deep&&typeof Tools!=='undefined'){const r=await Tools.research(pv,sp,(last.q||last.t),bd);
    if(r.stopped){const i=msgs.indexOf(m);if(i>=0)msgs.splice(i,1);d.remove();window.GEN=null;if(Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd();if(!msgs.some(x=>x.t)&&!box.children.length)paint(box,msgs);return}
    src=r.src;serr=r.serr;nat=!!r.native}
   else if(!sp)serr='нет подключённого провайдера поиска'
   else if(typeof WebSearch!=='undefined'){const r=await WebSearch.find(pv,sp,msgs,last,bd);src=r.src;serr=r.serr;qs=r.qs||[]}
   else{bd.textContent='Ищу в интернете…';let raw='';
    try{await Native.run('search',[JSON.stringify({id:sp.id,url:sp.url}),(last.q||last.t).slice(0,300)],t=>{raw+=t});src=JSON.parse(raw||'[]')}catch(e){serr=e.message}}}
  const ctx=src.length?'Результаты поиска в интернете ('+new Date().toLocaleDateString('ru-RU')+'):\n'+(qs.length?'Запросы: '+qs.join('; ')+'\n':'')+src.map((s,i)=>'['+(i+1)+'] '+s.title+'\n'+s.url+'\n'+s.snippet).join('\n\n')+'\n\nПравила: это результаты автоматического поиска по тексту вопроса, они могут не относиться к делу (например, если вопрос про тебя, это приложение или нашу беседу). Используй только то, что прямо отвечает на вопрос, и ссылайся номерами [1], [2]. Если результаты не по теме, молча игнорируй их и отвечай сам; ничего не выдумывай и не приписывай найденное предмету вопроса. Если в результатах есть даты, называй их; при расхождении источников скажи об этом; если для точного ответа не хватает данных, прямо скажи, чего не хватает, и не угадывай. Не вставляй ссылки в текст, только номера [n]. Вопрос пользователя: ':'';
  const mkHist=c=>(typeof Ctx!=='undefined'?Ctx.view(msgs):msgs).filter(x=>x!==m&&!x.err&&x.t).map(x=>({role:x.r==='u'?'user':'assistant',content:toContent(x,anth,x===last?c:'')}));const hist=mkHist(ctx);
  const tail=(src.length?'\n\nИсточники:\n'+src.map((s,i)=>'['+(i+1)+'] '+s.title+' — '+s.url).join('\n'):'')+(serr?'\n\nПоиск не сработал: '+serr:'');
  try{Quality.watch(msgs)}catch(_){}
  let got=false;window.GEN={stopped:0,pr:null,stop(){this.stopped=1;Native.cancel(this.pr&&this.pr.id)}};if(Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd();
  try{
   const run=h=>{if(vp&&typeof Verify!=='undefined')Verify.start(m,d,vp);const pr=Native.run('chat',[JSON.stringify({id:pv.id,url:pv.url,model:pv.model,system:sysPrompt()+(typeof Tools!=='undefined'?Tools.sysx(last):'')+sysExtra(msgs)+(vp?vp.sys:''),think:typeof Tools!=='undefined'?Tools.think():0,notify:1,...(typeof Tools!=='undefined'?Tools.webArg(nat):{}),...(vp?{temp:vp.temp}:{})}),JSON.stringify(h)],t=>{if(t.charCodeAt(0)===5){if(!got){bd.textContent=t.slice(1);bd.classList.add('wait')}return}if(t.charCodeAt(0)===3){m.cut=1;return}if(t.charCodeAt(0)===2){if(typeof Cost!=='undefined')Cost.usage(m,t.slice(1));return}if(t.charCodeAt(0)===1){if(typeof Tools!=='undefined')Tools.thought(d,m,t.slice(1));return}if(typeof Quality!=='undefined'){t=Quality.filter(t);if(!t)return}if(typeof Verify!=='undefined'){t=Verify.feed(m,d,t);if(!t)return}if(!got){got=true;bd.textContent='';bd.classList.remove('wait');m.t='';if(typeof Tools!=='undefined')Tools.thoughtDone(d)}m.t+=t;Hooks.run('chat:progress',m);mdLive(bd,m,()=>scl(box))});if(window.GEN)GEN.pr=pr;return pr};
   try{await run(hist)}catch(e0){
    /* «Запрос слишком большой»: сжимаем историю и пробуем один раз ещё */
    if(!got&&!(window.GEN&&window.GEN.stopped)&&/слишком большой/.test(String(e0&&e0.message))&&typeof Ctx!=='undefined'&&Ctx.autoOn&&Ctx.autoOn()&&await Ctx.auto())await run(mkHist(ctx));else throw e0}
   /* Пустой ответ при включённом поиске: повторяем один раз без результатов поиска */
   if(!got&&ctx&&!GEN.stopped){src=[];serr='модель не ответила с результатами поиска, ответ без них';await run(mkHist(''))}
   if(typeof Verify!=='undefined'){const fr=Verify.finish(m,d);if(fr){if(!got){bd.textContent='';bd.classList.remove('wait');got=true}m.t=(m.t||'')+fr}}
   if(!got&&GEN.stopped)throw new Error('Canceled');
   if(!got){m.err=1;bd.classList.remove('wait');m.t=bd.textContent=m.think?L('Модель только думала и не успела ответить. Нажмите «Быстрый ответ» в меню «+» или повторите вопрос.'):'Пустой ответ от провайдера'}
   else{m.src=src.slice(0,5);m.serr=serr;mdRender(bd,m.t,m);scl(box);if(m.cut)stopTail(d,'Ответ оборван лимитом длины. Продолжить');if(typeof Cost!=='undefined')Cost.done(m,pv,hist,sysPrompt());if(typeof Verify!=='undefined')Verify.done(m,d,last?(last.q||last.t):'',pv);Hooks.run('chat:answer',m,bd)}
  }catch(e){
   if(typeof Verify!=='undefined')Verify.finish(m,d);
   if(window.GEN&&GEN.stopped){
    if(got&&m.t){mdRender(bd,m.t,m);m.stopped=1;stopTail(d)}
    else{const i=msgs.indexOf(m);if(i>=0)msgs.splice(i,1);d.remove();if(!msgs.some(x=>x.t)&&!box.children.length)paint(box,msgs)}
   }else if(got&&m.t){try{Log.add('chat',e.message)}catch(_){}mdRender(bd,m.t,m);m.cut=1;stopTail(d,'Связь прервалась, ответ неполный. Продолжить')}
   else{m.err=1;bd.classList.remove('wait');m.t=bd.textContent='Не удалось получить ответ: '+e.message;try{Log.add('chat',e.message)}catch(_){}errTail(d,m,msgs)}
  }finally{window.GEN=null;m.live=0;Hooks.run('chat:live-done',m);if(typeof Tools!=='undefined')Tools.thoughtDone(d);if(Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd()}
  return}
 await wait(1000);
 const full=L((tag||'')+REPLY+(S.web?' Использованы актуальные данные из интернета.':''));bd.textContent='';
 for(const w of full.split(' ')){bd.textContent+=(bd.textContent?' ':'')+w;scr(box);await wait(reduce?0:30)}m.t=full}
/* ===== NATIVE: мост к Android (ключи в Keystore, запросы к провайдерам) ===== */
const NB=window.KairemaBridge,Native=(()=>{const pend={};let n=0,tok='';
 /* Токен приложения (Kotlin: bridge/Guard.kt). Присылается главной странице при загрузке; фреймы предпросмотра HTML его не видят.
    Методы из GUARD требуют токен первым аргументом. Пока токена нет (браузер, тесты с подменой моста), аргументы идут как есть. */
 const GUARD=new Set(['saveKey','deleteKey','termux','termuxRequestPermission','termuxStatus','termuxOpen','shell','verify','models','chat','image','search','inboxTake','attachPick','pdfPages','updCheck','updInstall','ghList','ghClone','shot','shotInline','shotPlay','shotInlinePlay','agentKeep','agentNotify','keysExport','keysImport','httpReq','sound','haptic']);
 /* Методы выбора файлов лежат в отдельном мосте KairemaAttach (Kotlin: attach/Attach.kt) */
 const OWN=new Set(['attachPick','pdfPages']);
 const call=(fn,...a)=>{const o=OWN.has(fn)?window.KairemaAttach:NB;return GUARD.has(fn)&&tok?o[fn](tok,...a):o[fn](...a)};
 /* Куски потока из Kotlin. Подряд идущий текст склеивается и отдаётся пачкой: раз в 120 мс на экране и раз в 1,5 с, пока приложение в фоне (life(false)).
    Управляющие куски (первый символ \u0001–\u0005: мысли, вызовы, статус, обрыв) не склеиваются, идут сразу и по порядку. Конец ответа (done) отдаёт всё накопленное. */
  const LIFE={vis:true};
  /* Склеивать куски можно только у потоков обычного текста. Вложения и PDF шлют по одному JSON на кусок: склейка ломала разбор (файл больше 60 КБ терялся). */
  const BATCH=new Set(['chat','shell']);
  const ctrlChunk=t=>{const c=t.charCodeAt(0);return c>=1&&c<=5};
  const drain=p=>{if(p.tm){clearTimeout(p.tm);p.tm=0}const q=p.q;if(!q||!q.length)return;p.q=[];let buf='';
   const flush=()=>{if(buf){const b=buf;buf='';if(p.on)p.on(b)}};
   q.forEach(t=>{if(ctrlChunk(t)){flush();if(p.on)p.on(t)}else buf+=t});flush()};
  window.KairemaNative={chunk(id,t){const p=pend[id];if(!p||!p.on)return;if(p.raw){p.on(t);return}(p.q||(p.q=[])).push(t);if(ctrlChunk(t)){drain(p);return}if(!p.tm)p.tm=setTimeout(()=>drain(p),LIFE.vis?120:1500)},
   done(id,err){const p=pend[id];if(!p)return;drain(p);delete pend[id];err?p.rej(new Error(err)):p.res()},
   life(v){LIFE.vis=!!v;Hooks.run('app:life',LIFE.vis);if(LIFE.vis)Object.keys(pend).forEach(k=>{if(pend[k])drain(pend[k])})},
   tok(t){if(!tok&&typeof t==='string')tok=t},tk(){return tok}};
 return{on:!!NB,
  saveKey:(id,k)=>{if(NB)call('saveKey',id,k)},
  deleteKey:id=>{if(NB)call('deleteKey',id)},
  run(fn,args,on){let id;const p=new Promise((res,rej)=>{id='r'+(++n);pend[id]={res,rej,on,raw:!BATCH.has(fn)};try{call(fn,id,...args)}catch(e){delete pend[id];rej(e)}});p.id=id;return p},
  cancel:id=>{if(NB&&id){try{NB.cancel(id)}catch(e){}}},
  sync:(fn,...a)=>{try{return NB?call(fn,...a):null}catch(e){return null}}}})();
const IMG_EXT=/\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;
const isImgF=f=>String(f.type||'').startsWith('image/')||IMG_EXT.test(f.name||'');
const TXT_EXT=/\.(txt|md|markdown|json|jsonl|csv|tsv|xml|html?|css|js|mjs|ts|tsx|jsx|py|kt|kts|java|c|h|cpp|hpp|cs|go|rs|rb|php|sh|bat|ps1|ya?ml|toml|ini|cfg|conf|log|sql|swift|gradle|properties|gitignore|env|vue|svelte|lua|dart|tex|srt|svg)$/i;
const b64=buf=>{let s='';const u=new Uint8Array(buf),n=0x8000;for(let i=0;i<u.length;i+=n)s+=String.fromCharCode.apply(null,u.subarray(i,i+n));return btoa(s)};
async function imgPart(f){
 const bm=await createImageBitmap(f),k=Math.min(1,1568/Math.max(bm.width,bm.height));
 const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bm.width*k));c.height=Math.max(1,Math.round(bm.height*k));
 const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(bm,0,0,c.width,c.height);if(bm.close)bm.close();
 return{k:'image',name:f.name,mime:'image/jpeg',data:c.toDataURL('image/jpeg',.85).split(',')[1]}}
async function readFiles(list,anth){
 const out=[];
 for(const f of list){
  try{
   if(isImgF(f))out.push(await imgPart(f));
   else if(f.type==='application/pdf'||/\.pdf$/i.test(f.name)){
    if(!anth&&typeof Pdf!=='undefined'){out.push(...await Pdf.read(f,false));continue}
    if(!anth){toast('PDF поддерживается только провайдером Anthropic: '+f.name);out.push({k:'text',name:f.name,text:'[Файл не передан: этот провайдер не принимает PDF. Скажи пользователю, что содержимое PDF ты не видишь, и попроси прислать текст или фото страниц.]'});continue}
    if(f.size>8*1048576){toast('Файл больше 8 МБ: '+f.name);out.push({k:'text',name:f.name,text:'[Файл не передан: больше 8 МБ.]'});continue}
    out.push({k:'pdf',name:f.name,data:b64(await f.arrayBuffer())})}
   else if(f.type.startsWith('text/')||/^application\/(json|xml)/.test(f.type)||TXT_EXT.test(f.name)){
    let t=await f.text();
    const ag=/\.zip$/i.test(f.name||'')?/ПАПКА АГЕНТА: «([^»]+)»/.exec(t):null;
    if(ag){out.push({k:'text',name:f.name,text:t,agent:ag[1]});toast(L('Архив распакован: модель читает файлы сама (режим агента)'));continue}
    if(typeof Rag!=='undefined'&&Rag.big(t)){out.push(await Rag.part(f.name,t));continue}
    if(t.length>200000)t=t.slice(0,200000)+'\n[… файл обрезан]';
    out.push({k:'text',name:f.name,text:t})}
   else{toast('Формат не поддерживается: '+f.name);out.push({k:'text',name:f.name,text:'[Файл не передан: формат не поддерживается приложением. Скажи пользователю, что содержимое файла ты не видишь.]'})}
  }catch(e){const hc=/\.hei[cf]$/i.test(f.name||'');toast(hc?'Формат HEIC не читается: выберите JPEG или сделайте скриншот':'Не удалось прочитать: '+f.name);out.push({k:'text',name:f.name,text:'[Файл не передан: не удалось прочитать. Скажи пользователю, что содержимое файла ты не видишь.]'})}
 }
 return typeof Rag!=='undefined'?await Rag.wrap(out):out}
const toContent=(m,anth,pre)=>{
 const parts=m.parts||[];let txt=(pre||'')+m.t;
 if(!parts.length)return txt;
 const blocks=[];
 const route=typeof Vision!=='undefined'?Vision.route(actProv()):'native';
 for(const p of parts){
  if(p.k==='image'&&route!=='native'){txt+=typeof Vision!=='undefined'?Vision.note(p):'\n\n[Изображение «'+(p.name||'')+'» не передано: модель его не видит.]';continue}
  if(p.k==='text')txt+='\n\n--- Файл «'+p.name+'» ---\n'+p.text+'\n--- конец файла ---';
  else if(p.k==='image'||p.k==='pdf'){
   const dd=p.data||Media.load(p.path);
   if(!dd)txt+='\n\n[вложение «'+(p.name||p.k)+'» недоступно]';
   else if(p.k==='image')blocks.push(anth?{type:'image',source:{type:'base64',media_type:p.mime,data:dd}}:{type:'image_url',image_url:{url:'data:'+p.mime+';base64,'+dd}});
   else if(anth)blocks.push({type:'document',source:{type:'base64',media_type:'application/pdf',data:dd}})}}
 return[...blocks,{type:'text',text:txt}]};
const PKEY='kairema.providers.v1';
const PRKEY='kairema.profile.v1';
const saveProfile=()=>st.set(PRKEY,JSON.stringify(S.p));
function loadProfile(){try{const d=JSON.parse(st.get(PRKEY)||'null');if(d&&typeof d==='object')Object.assign(S.p,{name:String(d.name||'').slice(0,60),user:String(d.user||'').slice(0,20),email:String(d.email||'').slice(0,100),lang:d.lang?1:0})}catch(e){}}
function askName(){if(S.p.name||st.get('kna'))return;st.set('kna','1');
 const s=sheet(`<h2 style="margin-bottom:6px">Как вас зовут?</h2><p class="sub" style="margin:0 0 14px">Имя можно изменить позже в настройках. Пока имени нет, показывается «Гость».</p><div class="fld"><input id="nm-in" maxlength="60" autocomplete="off" placeholder="Ваше имя"></div><div class="two"><button class="btn ghost" data-c>Пропустить</button><button class="btn" data-o>Сохранить</button></div>`);
 $('[data-c]',s).onclick=s.close;
 $('[data-o]',s).onclick=()=>{const v=$('#nm-in',s).value.trim();if(!v){toast('Введите имя');return}S.p.name=v.slice(0,60);saveProfile();s.close();if(CUR==='set')setView()}}
const saveProviders=()=>{st.set(PKEY,JSON.stringify({c:S.providers,s:S.sproviders}));Hooks.run('watch:sync')};
const loadProviders=()=>{try{const o=JSON.parse(st.get(PKEY)||'{}');if(Array.isArray(o.c))S.providers=o.c;if(Array.isArray(o.s))S.sproviders=o.s}catch(e){}};
const pid=()=>'p_'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
/* composer */
/* Включить или выключить поиск в интернете (кнопка в поле ввода и переключатель в настройках). */
function toggleWeb(){
 if(!S.web&&!S.sproviders.some(x=>x.ok)){toast('Сначала подключите провайдера поиска: Настройки, Добавить провайдера поиска');return}
 S.web=!S.web;st.set('kw',S.web?'1':'0');bus.forEach(f=>f());
 $$('[data-tg=web] .sw').forEach(x=>x.classList.toggle('on',S.web));
 toast(S.web?'Поиск в интернете включён':'Поиск в интернете выключен')}
function composer(o){
 const w=el(`<div class="cmp"><div class="att"></div><div class="modes"></div><textarea rows="1" placeholder="${o.ph||'Сообщение'}" aria-label="Сообщение"></textarea><div class="cr"><button class="cb pl" data-plus data-action="composer:plus" aria-label="Функции и вложения">${ic('plus')}</button><button class="cb gl" data-w aria-label="Поиск в интернете">${ic('globe')}</button><button class="chip2" data-c></button><span style="flex:1"></span><button class="cb tb" data-tb data-action="composer:templates" aria-label="Шаблоны" title="Шаблоны">${ic('tpl')}</button><button class="send" disabled data-action="composer:send" aria-label="Отправить">${ic('up')}</button></div><input type="file" hidden data-ig accept="image/*" multiple><input type="file" hidden data-if multiple><input type="file" hidden data-ic accept="image/*" capture="environment"></div>`);
 const ta=$('textarea',w),sd=$('.send',w),gl=$('.gl',w),ch=$('.chip2',w);let files=[],busy=0;
 const UP=sd.innerHTML,STOP='<svg class="i" viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor"/></svg>';
 const upd=()=>{const g=!!window.GEN;sd.disabled=g?false:(busy||(!ta.value.trim()&&!files.length));if(sd._g!==g){sd._g=g;sd.innerHTML=g?STOP:UP;sd.setAttribute('aria-label',g?'Остановить':'Отправить')}};
 const grow=()=>{const p=ta.offsetHeight;ta.style.height='auto';const h=Math.min(ta.scrollHeight,110);ta.style.height=p+'px';ta.offsetHeight;ta.style.height=h+'px';upd()};
 let pl=0,bigT=0;ta.oninput=()=>{const n=ta.value.length;if(n-pl>20)bigT=Date.now();pl=n;grow()};ta.addEventListener('paste',()=>{bigT=Date.now()});ta.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&Date.now()-bigT>1200&&matchMedia('(hover:hover) and (pointer:fine)').matches){e.preventDefault();send()}};
 const send=()=>{if(window.GEN){window.GEN.stop();return}if(sd.disabled)return;const t=ta.value.trim(),f=files.map(x=>x.f.name),fl=files.map(x=>x.f);files.forEach(x=>x.u&&URL.revokeObjectURL(x.u));ta.value='';files=[];$('.att',w).innerHTML='';ta.style.height='22px';upd();o.onSend(t,f,fl,typeof Tools!=='undefined'?Tools.take():null)};sd.onclick=send;
 const addF=list=>{[...list].forEach(f=>{const im=isImgF(f),o2={f,u:im?URL.createObjectURL(f):''};files.push(o2);const c=el(`<div class="ap ${im?'im':''}">${im?'<img alt="">':`${ic('file')}<span><b></b><small></small></span>`}<button class="rm" aria-label="Удалить вложение">${ic('x')}</button></div>`);if(im){$('img',c).src=o2.u}else{$('b',c).textContent=f.name;$('small',c).textContent=fmt(f.size)}c.classList.add('vw');c.setAttribute('role','button');c.tabIndex=0;c.onclick=ev=>{if(ev.target.closest('.rm'))return;if(typeof Att!=='undefined')Att.viewFile(f,o2.u)};$('.rm',c).onclick=()=>{files=files.filter(x=>x!==o2);if(o2.u)URL.revokeObjectURL(o2.u);c.remove();upd()};$('.att',w).append(c)});upd()};
 const ins={g:$('[data-ig]',w),f:$('[data-if]',w),c:$('[data-ic]',w)};Object.values(ins).forEach(i=>i.onchange=()=>{addF(i.files);i.value=''});
 $('[data-plus]',w).onclick=()=>{if(typeof Tools!=='undefined'){Tools.open({pick:k=>{if(typeof Attach!=='undefined'&&(k==='g'||k==='f')&&Attach.pick(k,addF))return;ins[k].click()},tpl:()=>tpl()});return}const s=sheet(`<button class="pi2" data-k="g">${ic('img')}<span>Галерея</span></button><button class="pi2" data-k="f">${ic('file')}<span>Файлы</span></button><button class="pi2" data-k="c">${ic('cam')}<span>Камера</span></button><button class="btn ghost" data-x style="width:100%;margin-top:10px">Отмена</button>`);$$('[data-k]',s).forEach(b=>b.onclick=()=>{s.close();ins[b.dataset.k].click()});$('[data-x]',s).onclick=s.close};
 const tpl=()=>{const s=sheet(`<h2 style="margin-bottom:12px">Шаблоны промтов</h2><div id="tl"></div>`);tplList($('#tl',s),t=>{s.close();ta.value=(ta.value?ta.value+'\n':'')+t;grow();ta.focus()})};
 let lp;ta.addEventListener('pointerdown',()=>{lp=setTimeout(tpl,650)});['pointerup','pointermove','pointercancel'].forEach(e=>ta.addEventListener(e,()=>clearTimeout(lp)));
 $('[data-tb]',w).onclick=()=>{if(typeof Roles!=='undefined'&&Roles.pick){Roles.pick(w,ta);return}tpl()};
 w.setText=t=>{ta.value=t;grow()};w.chip=()=>{ch.innerHTML=o.chip();ch.onclick=o.onChip||null};w.busy=b=>{busy=b;upd()};w.upd=upd;const g=()=>{gl.classList.toggle('on',!!S.web);gl.setAttribute('aria-pressed',S.web?'true':'false');gl.title=S.web?'Поиск в интернете включён':'Поиск в интернете выключен'};gl.onclick=()=>toggleWeb();bus.push(g);g();w.chip();if(typeof Tools!=='undefined')Tools.bind(w,o.ph);if(typeof Verify!=='undefined')Verify.bind(w);return w}
/* ===== ЧАТ: единственный чат — с подключённым AI-провайдером ===== */
function apiView(){Chx.load();const v=$('#v-api'),p=actProv();v.innerHTML='';
 if(!p&&((S.apiMsgs&&S.apiMsgs.length)||Chx.list.some(c=>c.msgs&&c.msgs.length))){
  /* Провайдера удалили, а переписка осталась: показываем её, писать можно после подключения нового */
  v.innerHTML=`<div class="top tp"><button class="ib" data-drw aria-label="Меню"><svg class="i" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><button class="prow" id="btn-connect-provider" data-action="provider:connect">${ic('warn')}<span class="pn">Подключите AI-провайдера, чтобы продолжить</span>${ic('chevR')}</button><button class="ib" data-chn aria-label="Новый чат"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button></div><div class="msgs"></div>`;
  const bx=$('.msgs',v);paint(bx,S.apiMsgs);
  $('#btn-connect-provider',v).onclick=()=>{show('set');provPage()};Chat.cmp=null;return}
 if(!p){v.innerHTML=`<div class="top"><button class="ib" data-drw aria-label="Меню"><svg class="i" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><h1>Чат</h1></div><div class="warn">${ic('warn')}<h2>Подключите AI-провайдера, чтобы начать чат</h2><p class="sub">Чат работает только через вашего AI-провайдера. Добавьте название, API URL и ключ, модель выберите из списка.</p><button class="btn big" id="btn-connect-provider" data-action="provider:connect">Подключить AI-провайдера</button></div>`;
  $('#btn-connect-provider',v).onclick=()=>{show('set');provPage()};return}
 v.innerHTML=`<div class="top tp"><button class="ib" data-drw aria-label="Меню"><svg class="i" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><button class="prow" id="btn-provider-info" data-action="provider:manage" aria-label="Провайдер и модель"><span class="stt2"></span><span class="pn"></span>${ic('chevR')}</button><button class="ib" data-chn aria-label="Новый чат"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button></div><div class="msgs"></div>`;
 const pn=$('.pn',v);pn.textContent=p.name;const sm=document.createElement('small');sm.textContent=p.model;pn.append(sm);
 $('#btn-provider-info',v).onclick=modelMenu;
 const box=$('.msgs',v);paint(box,S.apiMsgs);
 const cmp=composer({ph:'Сообщение',chip:()=>'',onSend:async(t,f,fl,md)=>{const ch=Chx.cur;const m={r:'u',q:t,t:(f.length?f.join(', ')+'\n':'')+t};if(md==='deep')m.deep=1;S.apiMsgs.push(m);autoFact(t,'');$('.empty',box)?.remove();const el0=msgEl(m,1);box.append(el0);scr(box);cmp.busy(1);const pv0=actProv();m.parts=await readFiles((fl||[]).slice(0,6),!!pv0&&/anthropic\.com/.test(pv0.url));if(typeof Att!=='undefined')Att.paint(el0,m);if(m.parts.some(x=>x.k==='image')&&(typeof Vision!=='undefined'?Vision.route(pv0)==='none':(typeof Caps!=='undefined'&&Caps.vision&&Caps.vision(pv0)===false)))toast('Эта модель не видит фото, и нет провайдера с зрением: добавьте, например, Gemini или GPT-4o, или выберите модель со значком «Зрение»');Chx.busy=1;try{Chx.save(ch);await(md==='image'&&typeof Tools!=='undefined'?Tools.image(ch,box,t):respond(ch.msgs,box,'['+p.model+'] '))}finally{Chx.busy=0;Chx.save(ch);cmp.busy(0)}}});
 v.append(cmp);Chat.cmp=cmp;Hooks.run('chat:rendered',v);if(PEND){cmp.setText(PEND);PEND=''}scr(box);requestAnimationFrame(()=>{if(box._stk!==false)jump(box)})}
