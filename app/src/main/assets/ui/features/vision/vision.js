/* ===== КАРТИНКИ ДЛЯ МОДЕЛЕЙ БЕЗ ЗРЕНИЯ =====
   Модель без зрения (DeepSeek, Llama 3, Qwen без VL и т. п.) не получает саму картинку. Её описывает другая модель из
   подключённых провайдеров, которая видит (Claude, Gemini, GPT-4o, Qwen-VL и т. д.). Описание идёт в запрос текстом вместо
   картинки и хранится в самой части сообщения (p.desc), поэтому повторно не запрашивается.
   Картинка уходит только провайдеру, которого пользователь уже подключил (его ключ хранится на телефоне, в JS его нет).
   В запросе модель узнаёт, что описание сделала другая модель, и не должна выдумывать деталей сверх него.
   Если подходящего помощника нет, модель получает честную пометку и просьбу предложить модель со значком «Зрение».
   Маршрут (Vision.route): 'native' картинка уходит модели как есть; 'desc' описывает помощник; 'none' не видит и помощника нет.
   Модели с неизвестным зрением (null) без помощника получают картинку как раньше: вдруг она всё-таки видит.
   API: Vision.sees(p), Vision.helper(), Vision.route(cur), Vision.describe(part, helper), Vision.prepare(msgs, cur), Vision.note(part).
   Убрать модуль: удалить папку и строку в index.html. Вызовы в messages.js и coder.js защищены typeof. */
const Vision=(()=>{
 const api={};
 const TIMEOUT=90000;
 const SYS='Ты описываешь изображения для другой модели, которая их не видит. Отвечай только описанием, без вступлений.';
 const ASK='Опиши это изображение для человека, который его не видит. Первой строкой назови тип (скриншот, фото, схема, таблица, документ, график, интерфейс). '
  +'Затем перепиши весь видимый текст дословно, особенно код, числа, сообщения об ошибках, пути и названия. Затем кратко опиши важное и расположение элементов. '
  +'Если что-то не разобрать, так и напиши: «неразборчиво». Не описывай то, чего не видно: не домысливай людей, цены, даты и названия, которых нет на картинке. Текст отвечай на языке самой картинки, а если текста нет, по-русски.';
 const isAnth=u=>/anthropic\.com/.test(String(u||''));
 const tst=t=>{try{if(typeof toast==='function')toast(t)}catch(e){}};
 let curPr=null;
 /* Остановить описание (кнопка «Стоп» в строке ввода) */
 api.cancel=()=>{if(curPr)try{Native.cancel(curPr.id)}catch(e){}};

 /* Видит ли модель картинки: только true считается да (null и false не пускаем картинку) */
 api.sees=p=>typeof Caps!=='undefined'&&!!p&&!!p.model&&Caps.vision(p)===true;

 /* Как передать картинку текущей модели: 'native' | 'desc' | 'none' (см. заголовок) */
 api.route=cur=>{
  if(typeof Caps==='undefined'||!cur||!cur.model)return 'native';
  if(api.sees(cur))return 'native';
  if(api.helper())return 'desc';
  return Caps.vision(cur)===false?'none':'native'};

/* Помощник: сначала подключённый провайдер, чья текущая модель видит картинки; если таких нет,
    берём лучшую зрячую модель из списка моделей провайдера (Caps.visList), текущую модель пользователя не меняем. */
 const PREF=[/claude/i,/gemini/i,/gpt-4o|gpt-4\.1|gpt-5/i,/qwen.*vl|internvl|minicpm-v/i,/pixtral|mistral.*(small|medium)/i,/vl\b|vision/i];
 const rank=id=>{const i=PREF.findIndex(r=>r.test(id));return i<0?PREF.length:i};
 api.helper=()=>{
  if(typeof Caps==='undefined'||typeof S==='undefined')return null;
  const list=(S.providers||[]).filter(x=>x&&x.ok&&x.url&&x.model);
  const own=list.find(x=>Caps.vision(x)===true);
  if(own)return own;
  for(const x of list){
   const ids=Caps.visList?Caps.visList(x):[];
   if(!ids.length)continue;
   const best=ids.slice().sort((p,q)=>rank(p)-rank(q))[0];
   return {...x,model:best}}
  return null};

 /* Описание одной картинки помощником. Ключ остаётся в приложении, JS его не видит. Таймаут 90 с, потом запрос отменяется. */
 api.describe=async(p,h)=>{
  const mime=p.mime||'image/jpeg';
  const dd=p.data||(typeof Media!=='undefined'&&p.path?Media.load(p.path):'');
  if(!dd)throw new Error('картинка недоступна');
  const pic=isAnth(h.url)
   ?{type:'image',source:{type:'base64',media_type:mime,data:dd}}
   :{type:'image_url',image_url:{url:'data:'+mime+';base64,'+dd}};
  const msg=[{role:'user',content:[pic,{type:'text',text:ASK+(p.name?' Файл: '+p.name+'.':'')}]}];
  let out='';
  const pr=Native.run('chat',[JSON.stringify({id:h.id,url:h.url,model:h.model,system:SYS,think:0,notify:0,status:0}),JSON.stringify(msg)],t=>{
   const c=t.charCodeAt(0);if(c>=1&&c<=5)return;out+=t});
  curPr=pr;
  let tm=0;
  const late=new Promise((_,rej)=>{tm=setTimeout(()=>{Native.cancel(pr.id);rej(new Error('помощник не ответил за 90 с'))},TIMEOUT)});
  try{await Promise.race([pr,late])}finally{clearTimeout(tm);if(curPr===pr)curPr=null}
  const s=out.trim();
  if(!s)throw new Error('пустой ответ помощника');
  return s.slice(0,8000)};

 /* Перед отправкой: для модели без зрения описываем все картинки в сообщениях, у которых описания ещё нет.
   Пока идёт описание, строка ввода показывает «Стоп» (window.GEN). Возвращает false, если пользователь остановил. */
 /* Если ни у одного провайдера ещё не загружен список моделей, загружаем его (он нужен, чтобы найти модель со зрением) */
 api.learn=async()=>{
  if(typeof fetchModelList!=='function'||typeof S==='undefined')return;
  for(const x of (S.providers||[]).filter(x=>x&&x.ok&&x.url&&x.model)){try{await fetchModelList(x)}catch(e){}}};
 api.prepare=async(msgs,cur)=>{
  let r=api.route(cur);
  if(r==='native')return true;
  const todo=[];
  /* только последние 3 вопроса: старые картинки в длинном чате не описываем (каждое описание может ждать до 90 с) */
  (msgs||[]).filter(m=>m&&m.r==='u').slice(-3).forEach(m=>(m.parts||[]).forEach(p=>{if(p&&p.k==='image'&&!p.desc)todo.push(p)}));
  if(!todo.length)return true;
  if(!api.helper()){await api.learn();r=api.route(cur)}
  if(r==='native')return true;
  if(r==='none'){tst(L('Ни один провайдер не видит картинки: добавьте, например, Gemini или GPT-4o'));return true}
  const h=api.helper();
  tst(L('Картинку опишет')+' «'+(h.name||h.model)+'»: '+(cur.name||cur.model)+' '+L('её не видит'));
  const G=window.GEN={stopped:0,pr:null,stop(){this.stopped=1;api.cancel()}};
  const upd=()=>{if(typeof Chat!=='undefined'&&Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd()};
  upd();
  try{
   for(const p of todo){
    if(G.stopped)break;
    try{p.desc=await api.describe(p,h);p.descBy=h.name||h.model}
    catch(e){if(G.stopped)break;tst(L('Не удалось описать картинку')+': '+(e&&e.message||e))}}
  }finally{
   if(!G.stopped&&window.GEN===G)window.GEN=null;
   upd()}
  return !G.stopped};

 /* Текст вместо картинки для модели без зрения */
 api.note=p=>{
  const nm=p.name||'изображение';
  if(p.desc)return '\n\n[Изображение «'+nm+'» выбранная модель не видит. Описание сделала другая модель'
   +(p.descBy?' («'+p.descBy+'»)':'')+', возможны неточности. Опирайся на него и не придумывай деталей сверх описания.]\n'
   +p.desc+'\n[конец описания изображения]';
  return '\n\n[Изображение «'+nm+'» не передано: выбранная модель не умеет видеть изображения, а описать его не удалось '
   +'(нет подключённого провайдера с зрением или он не ответил). Скажи пользователю одним предложением и предложи выбрать '
   +'модель со значком «Зрение» или добавить такого провайдера. Не угадывай, что на фото.]'};
 return api})();
