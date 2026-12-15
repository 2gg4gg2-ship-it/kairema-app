/* ===== АГЕНТ-ПРОГРАММИСТ (Coder) =====
   Модель получает настоящие инструменты (tool calling, как у Codex и Claude Code) и сама ведёт работу циклом:
   изучить код → править → запустить проверку → прочитать ошибку → исправить → повторить, пока не заработает.
   Инструменты: list_dir, read_file (с диапазоном строк), search (grep), edit_file (замена точного фрагмента), apply_patch (несколько правок разом,
   всё или ничего), write_file, run_command, update_plan, web_fetch (чтение веб-страниц), task (подагент: читает и ищет в отдельном контексте).
   Инструкции проекта: файл KAIREMA.md, AGENTS.md или CLAUDE.md в корне папки проекта читается и добавляется в системный запрос (опция cfg.instr).
   Хуки (.kairema/hooks.json, выключены по умолчанию), навыки (/init /review /tests /continue и .kairema/skills/*.md), журнал действий прошлых запусков в истории,
   read_image (картинка из проекта, до 400 КБ; если модель не видит, вернётся описание другой моделью).
   Расширения: Coder.register({defs,has,call,meta,ready}) — так подключаются MCP-серверы (features/mcp/mcp.js).
   Где выполняется: Termux, если он установлен и разрешён (git, python, node…), иначе песочница приложения (Shell.kt, без git и python).
   Архив из чата (0.51.0): «Архив: песочница / Termux». В режиме Termux проект копируется из песочницы в $HOME/kairema-work/<имя>, и корнем агента становится копия (см. zipToTermux). Нет Termux или места — остаётся песочница, причина показывается в шаге агента.
   Подтверждения (как у Codex): «Только чтение» · «Спрашивать» · «Правки сами» · «Полный авто». Опасные команды спрашиваются всегда, кроме «Полного авто»: он включается через подтверждение и выполняет всё сам.
   Файловые инструменты работают только внутри папки проекта; команды ограничить папкой нельзя (это оболочка телефона), поэтому
   режим «Полный авто» стоит включать осознанно. Откат: перед первой правкой файла в запуске его исходный текст запоминается
   (кнопка «Откатить правки», пока приложение открыто).
   Мост: Kotlin Bridge.chat принимает provider.tools и присылает вызовы куском с \u0004 + JSON [{id,name,args}] (ToolCalls.kt).
   Историю чата получает только итог агента (текст), а не весь ход работы.
   API: Coder.on(), Coder.respond(msgs,box,tag), Coder.cfg, Coder.tools, Coder.toOAI/toAnth (чистые, для тестов), Coder.safeCmd, Coder.rel.
   Убрать модуль: удалить папку и строки в index.html (в core/messages.js вызов защищён typeof). Тест: docs/tests/coder039.test.py */
const Coder=(()=>{
 const KS='kairema.coder.v1',MAXOUT=12000;
 const cfg={on:0,mode:'ask',dir:'kairema-work',steps:40,env:'auto',instr:1,hooks:0,zip:'sandbox'};
 const INSTR=['KAIREMA.md','AGENTS.md','CLAUDE.md'];
 /* Правило языка ставится в самый конец системного запроса (последнее слышнее): слабые модели иначе уходят на китайский. */
 const langRule=t=>'\n\n[ЯЗЫК ОТВЕТА] Всегда пиши на языке последнего сообщения пользователя'+(/[а-яёіїєґ]/i.test(String(t||''))?' (русский или украинский, как у пользователя)':'')+': и текст между шагами, и итог. Не переходи на китайский или другой язык, даже если файлы, веб-страницы и ответы инструментов на другом языке. Код, команды и имена файлов не переводи.';
 try{Object.assign(cfg,JSON.parse(localStorage.getItem(KS)||'{}'))}catch(e){}
 cfg.zip=cfg.zip==='termux'?'termux':'sandbox';
 cfg.view=cfg.view===0?0:1;
 const save=()=>{try{localStorage.setItem(KS,JSON.stringify(cfg))}catch(e){}};
 const MODES={
  read:['Только чтение','Читает и ищет, ничего не меняет и не запускает'],
  ask:['Спрашивать','Читает сам; каждую правку и команду показывает и ждёт разрешения'],
  edit:['Правки сами','Файлы правит сам; команды (кроме безопасных вроде ls, git status) спрашивает'],
  auto:['Полный авто','Правит и запускает всё сам, в том числе опасные команды (rm -r, sudo…). Включается после подтверждения']};
 const sq=s=>"'"+String(s).replace(/'/g,"'\\''")+"'";
 /* Путь внутри проекта: относительный, без «..»; иначе null. */
 const rel=p=>{p=String(p==null?'.':p).trim().replace(/^\.\//,'');if(!p)p='.';if(p[0]==='/'||p[0]==='~'||/^[A-Za-z]:/.test(p)||p.split('/').some(x=>x==='..'))return null;return p};
 const dirq=dd=>{let d=String(dd||cfg.dir||'kairema-work').trim();if(d.startsWith('~/'))return'"$HOME"/'+sq(d.slice(2));if(d==='~')return'"$HOME"';if(d[0]!=='/')return'"$HOME"/'+sq(d.replace(/^\.\//,''));return sq(d)};
 const trunc=(s,n=MAXOUT)=>{s=String(s==null?'':s);if(s.length<=n)return s;const h=Math.round(n*.35),t=n-h;return s.slice(0,h)+'\n…[пропущено '+(s.length-n)+' знаков]…\n'+s.slice(-t)};
 const SAFE1=new Set('ls cat pwd head tail wc grep egrep fgrep echo which whoami date uname df du stat file tree sort uniq cut basename dirname'.split(' '));
 const SAFEGIT=new Set('status diff log show branch rev-parse remote ls-files blame'.split(' '));
 /* Команда только читает (без перенаправлений, подстановок и цепочек): не требует вопроса в режимах «Правки сами». */
 const safeCmd=c=>{c=String(c).trim();if(!c||/[;&|><`\n]|\$\(/.test(c))return false;const w=c.split(/\s+/);if(w[0]==='git')return SAFEGIT.has(w[1]||'')&&!/--output|-o\b/.test(c);if(w[0]==='find')return!/-(delete|exec|ok|fprint)/.test(c);if(/^(python3?|node|java|git|gradle|npm)$/.test(w[0]))return/^--?version$|^-v$/.test(w[1]||'')&&w.length===2;return SAFE1.has(w[0])};
 /* ---- Инструменты (описание для модели) ---- */
 const P=(props,req)=>({type:'object',properties:props,required:req||[]});
 const TOOLS=[
  {name:'list_dir',description:'Список файлов и папок (папки с «/»). path относительно папки проекта, по умолчанию «.».',parameters:P({path:{type:'string'}})},
  {name:'read_file',description:'Читает текстовый файл с номерами строк. По умолчанию первые 400 строк; для больших файлов читай диапазонами start/end.',parameters:P({path:{type:'string'},start:{type:'integer',description:'первая строка (с 1)'},end:{type:'integer',description:'последняя строка'}},['path'])},
  {name:'search',description:'Поиск по файлам (grep -rn, регулярное выражение). Возвращает до 100 совпадений вида файл:строка:текст.',parameters:P({pattern:{type:'string'},path:{type:'string',description:'где искать, по умолчанию весь проект'},glob:{type:'string',description:'маска файлов, например *.kt'},literal:{type:'boolean',description:'искать как обычный текст'}},['pattern'])},
  {name:'edit_file',description:'Заменяет точный фрагмент old на new в существующем файле. old должен встречаться ровно один раз (или поставь replace_all). Сначала прочитай файл.',parameters:P({path:{type:'string'},old:{type:'string'},new:{type:'string'},replace_all:{type:'boolean'}},['path','old','new'])},
  {name:'write_file',description:'Создаёт файл или полностью перезаписывает его. Для небольших правок используй edit_file.',parameters:P({path:{type:'string'},content:{type:'string'}},['path','content'])},
  {name:'apply_patch',description:'Несколько правок за один вызов, в одном или нескольких файлах. Правки одного файла применяются по порядку. Всё или ничего: если хоть одна не подходит, ни один файл не меняется. У каждой правки: path, old (точный фрагмент, ровно одно вхождение, либо replace_all), new.',parameters:P({edits:{type:'array',items:{type:'object',properties:{path:{type:'string'},old:{type:'string'},new:{type:'string'},replace_all:{type:'boolean'}},required:['path','old','new']}}},['edits'])},
  {name:'web_fetch',description:'Читает веб-страницу или документацию по адресу и возвращает текст (HTML превращается в читаемый текст со ссылками). Для длинных страниц используй start (смещение в знаках) и max_chars. Только чтение; пользователь подтверждает доступ к новому сайту.',parameters:P({url:{type:'string'},start:{type:'integer'},max_chars:{type:'integer',description:'по умолчанию 15000, максимум 40000'}},['url'])},
  {name:'task',description:'Запускает подагента с чистым контекстом: он сам читает файлы, ищет по проекту и открывает веб-страницы (только чтение, ничего не правит и не запускает) и возвращает краткий отчёт. Используй для исследования большого кода, поиска нужных мест и чтения документации, чтобы не засорять основной контекст. В prompt опиши задачу полностью: подагент не видит этот разговор. Несколько вызовов task в одном ответе выполняются параллельно.',parameters:P({description:{type:'string',description:'короткое название, 3–6 слов'},prompt:{type:'string',description:'полное задание и что именно вернуть в отчёте'}},['description','prompt'])},
  {name:'skill',description:'Загружает инструкцию навыка по имени (список навыков есть в системном запросе). Выполни её задание.',parameters:P({name:{type:'string'}},['name'])},
  {name:'read_image',description:'Показывает тебе изображение из папки проекта (png, jpg, webp, gif, до 400 КБ), например скриншот ошибки. Если модель видит картинки, изображение придёт следующим сообщением. Если не видит, вернётся описание, которое составит другая модель: повторно вызывать не нужно.',parameters:P({path:{type:'string'}},['path'])},
  {name:'screenshot',description:'Делает снимок HTML-страницы или игры из папки проекта, так как её увидит человек на телефоне (ширина 360, высота 640 по умолчанию). Страница открывается изолированно: без сети, без моста к приложению и без файлов вне папки агента. В Termux файл сначала читается через Termux (до 200 КБ, весь код в одном HTML). Картинка уходит в чат пользователю и тебе, если твоя модель видит изображения. Используй, чтобы проверить свою работу после правок страницы, игры или интерфейса, и когда пользователь просит показать, как это выглядит. Работает только с HTML-файлами. Чтобы поиграть, передай steps — список шагов по порядку: {"tap":[x,y]} (нажатие в точке экрана, по умолчанию 360×640), {"key":"ArrowLeft"} (клавиша), {"wait":500} (пауза, мс), "shot" (кадр). Кадр приходит после каждого "shot"; если его нет, будет один кадр в конце. Не больше 30 шагов и 6 кадров. В Termux берётся один HTML со всеми локальными скриптами и стилями (до 12 файлов, всего до 200 КБ); картинки и звуки по путям не подгружаются.',parameters:P({path:{type:'string'},width:{type:'number'},height:{type:'number'},wait_ms:{type:'number'},steps:{type:'array'}},['path'])},
  {name:'update_plan',description:'Ведёт список задач для пользователя. Для работы из 3 и более шагов сначала составь план и обновляй статусы по ходу (pending, doing, done). Каждый вызов передаёт список целиком.',parameters:P({items:{type:'array',items:{type:'object',properties:{text:{type:'string'},status:{type:'string',enum:['pending','doing','done']}},required:['text','status']}}},['items'])},
  {name:'run_command',description:'Выполняет команду оболочки в папке проекта (каждый вызов в новой оболочке, cd не сохраняется; делай «cd sub && …»). Только неинтерактивные команды, которые завершаются. Возвращает вывод и код выхода.',parameters:P({command:{type:'string'},timeout:{type:'integer',description:'секунд, по умолчанию 120, максимум 600'}},['command'])}];
 const ext=[];
 const register=p=>{if(p&&!ext.includes(p))ext.push(p)};
 const extOf=n=>ext.find(p=>{try{return p.has(n)}catch(e){return false}});
 const allTools=()=>TOOLS.concat(...ext.map(p=>{try{return p.defs()||[]}catch(e){return[]}}));
 const dmap=(list,anth)=>list.map(t=>anth?{name:t.name,description:t.description,input_schema:t.parameters}:{type:'function',function:{name:t.name,description:t.description,parameters:t.parameters}});
 const defs=anth=>dmap(allTools(),anth);
 /* ---- Нейтральная история → формат провайдера ---- */
 const pj=a=>{try{const v=JSON.parse(a||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:null}catch(e){return null}};
 const toOAI=conv=>{const o=[];for(const e of conv){
  if(e.role==='assistant'&&e.calls&&e.calls.length)o.push({role:'assistant',content:e.text||'',tool_calls:e.calls.map(c=>({id:c.id,type:'function',function:{name:c.name,arguments:c.args||'{}'}}))});
  else if(e.role==='tool'){e.results.forEach(r=>o.push({role:'tool',tool_call_id:r.id,name:r.name,content:r.content}));
   if(e.imgs&&e.imgs.length)o.push({role:'user',content:[{type:'text',text:'Изображения по твоему запросу read_image: '+e.imgs.map(x=>x.path).join(', ')},...e.imgs.map(x=>({type:'image_url',image_url:{url:'data:'+x.mime+';base64,'+x.data}}))]})}
  else o.push({role:e.role,content:e.content!==undefined?e.content:(e.text||'')})}return o};
 const toAnth=conv=>{const o=[];for(const e of conv){
  if(e.role==='assistant'&&e.calls&&e.calls.length){const c=[];if(e.text)c.push({type:'text',text:e.text});e.calls.forEach(x=>c.push({type:'tool_use',id:x.id,name:x.name,input:pj(x.args)||{}}));o.push({role:'assistant',content:c})}
  else if(e.role==='tool')o.push({role:'user',content:e.results.map(r=>Object.assign({type:'tool_result',tool_use_id:r.id,content:r.content},r.err?{is_error:true}:{})).concat((e.imgs||[]).map(x=>({type:'image',source:{type:'base64',media_type:x.mime,data:x.data}})))});
  else o.push({role:e.role,content:e.content!==undefined?e.content:(e.text||' ')})}return o};
 /* Старые результаты инструментов сжимаются, чтобы цикл не упирался в окно контекста. */
 const shrink=(conv,keep,cap)=>{let n=0;for(let i=conv.length-1;i>=0;i--){const e=conv[i];if(e.role!=='tool')continue;n++;if(n>keep){e.imgs=null;e.results.forEach(r=>{if(r.content.length>cap)r.content=r.content.slice(0,cap)+'\n[…вывод сокращён, чтобы освободить контекст]'})}}};
 const toolChars=conv=>conv.reduce((a,e)=>a+(e.role==='tool'?e.results.reduce((b,r)=>b+r.content.length,0):0),0);

 /* ---- Хуки проекта: .kairema/hooks.json (по умолчанию выключены: cfg.hooks) ----
    {"hooks":[{"event":"after_edit","match":"*.py","run":"python -m pyflakes {file}"},
              {"event":"before_command","match":"git push*","block":true,"message":"push только вручную"},
              {"event":"on_finish","run":"python -m pytest -q"}]}
    after_edit: после edit_file/write_file/apply_patch запускается run для подходящего файла ({file}), вывод попадает в ответ инструмента;
    before_command: run (код выхода не 0 запрещает команду) или block; on_finish: когда модель закончила, run; при ошибке модель получает вывод и исправляет (до 2 раз). */
 const HEV=['before_command','after_edit','on_finish'];
 const gmatch=(g,s,cmd)=>{try{const re=new RegExp('^'+String(g).replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\*\*/g,'\u0000').replace(/\*/g,cmd?'.*':'[^/]*').replace(/\u0000/g,'.*').replace(/\?/g,cmd?'.':'[^/]')+'$');return cmd?re.test(s):(re.test(s)||re.test(String(s).split('/').pop()))}catch(e){return false}};
 const parseHooks=t=>{let j;try{j=JSON.parse(t)}catch(e){return{err:'hooks.json: невалидный JSON'}}
  const a=Array.isArray(j)?j:(j&&Array.isArray(j.hooks)?j.hooks:null);if(!a)return{err:'hooks.json: ожидается {"hooks":[…]}'};
  const out=[];for(const h of a.slice(0,20)){if(!h||!HEV.includes(h.event)||(!h.run&&!h.block))continue;
   out.push({event:h.event,match:typeof h.match==='string'?h.match.slice(0,200):'',run:typeof h.run==='string'?h.run.slice(0,500):'',block:!!h.block,message:typeof h.message==='string'?h.message.slice(0,300):''})}
  return{hooks:out}};
 const runHook=async(h,file)=>{const r=await sh(h.run.replace(/\{file\}/g,()=>sq(file||'')),{timeout:60});return{code:r.err?-1:r.code,out:trunc((r.err||r.out||'').trim(),1500)}};
 /* ---- Навыки: встроенные и из .kairema/skills/<имя>.md (первая строка или description: в начале файла — описание) ---- */
 const BUILTIN={
  init:{d:'Создать или обновить AGENTS.md для проекта',b:'Изучи проект (структура, файлы сборки, тесты, стиль кода) и создай в корне файл AGENTS.md: краткое описание проекта, как собирать и запускать тесты, правила стиля, чего нельзя делать. Если файл уже есть, обнови его, не теряя прежних правил. Пиши коротко и по делу.'},
  review:{d:'Проверить последние изменения, ничего не правя',b:'Проверь последние изменения в проекте (если есть git, смотри git status и git diff, иначе файлы, изменённые последними). Найди ошибки, пропущенные случаи и проблемы стиля, читай нужные файлы целиком. Ничего не правь: выдай список замечаний по важности, у каждого файл и строка.'},
  tests:{d:'Запустить тесты и исправить падения',b:'Найди, как в проекте запускаются тесты, запусти их. Если есть падения, исправь причину (не подгоняй тесты), затем запусти снова. В конце коротко: что падало, что исправлено, что осталось.'},
  continue:{d:'Продолжить прерванную работу',b:'Продолжи прерванную работу по журналу действий прошлого запуска (он выше в разговоре). Проверь по файлам, что уже сделано, и доведи оставшееся до конца.'}};
 const skName=n=>/^[A-Za-z0-9_-]{1,32}$/.test(String(n||''));
 const skBody=t=>String(t).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/,'').trim();
 async function getSkill(n){
  if(!skName(n))return null;
  let t=null;try{t=await readRaw('.kairema/skills/'+n+'.md')}catch(e){}
  if(t&&t.trim())return trunc(skBody(t),12000);
  return BUILTIN[n]?BUILTIN[n].b:null}
 /* Один вызов оболочки читает всё, что нужно перед запуском: файл инструкций, хуки и список навыков (на Termux каждый вызов занимает время). */
 async function probeCtx(){
  const res={ins:null,hooks:null,skills:Object.keys(BUILTIN).map(k=>({n:k,d:BUILTIN[k].d}))};
  let o='';try{const r=await sh('for f in '+INSTR.join(' ')+'; do if [ -f "$f" ]; then echo "@@KP:INS:$f"; head -c 14000 "$f"; echo; [ "$(wc -c < "$f")" -gt 14000 ] && echo "…[файл обрезан: показаны первые 14000 байт]"; break; fi; done; if [ -f .kairema/hooks.json ]; then echo "@@KP:HOOKS"; head -c 20000 .kairema/hooks.json; echo; fi; for f in .kairema/skills/*.md; do [ -f "$f" ] || continue; echo "@@KP:SKILL:${f##*/}"; head -c 500 "$f"; echo; done 2>/dev/null',{timeout:30});o=String(r.out||'')}catch(e){}
  o.split('@@KP:').slice(1).forEach(blk=>{const i=blk.indexOf('\n'),h=blk.slice(0,i).trim(),body=blk.slice(i+1);
   if(h.startsWith('INS:')){const t=body.replace(/\n$/,'');if(t.trim())res.ins={f:h.slice(4),t}}
   else if(h==='HOOKS')res.hooks=body;
   else if(h.startsWith('SKILL:')&&res.skills.length<40){const nm=h.slice(6).replace(/\.md$/,'');if(!skName(nm))return;
    const fm=/^description:\s*(.+)$/m.exec(body),first=skBody(body).split('\n').find(l=>l.trim()),d=(fm?fm[1]:(first||'')).replace(/^#+\s*/,'').trim().slice(0,120);
    const k=res.skills.findIndex(x=>x.n===nm);if(k>=0)res.skills[k]={n:nm,d:d||res.skills[k].d};else res.skills.push({n:nm,d})}});
  return res}
 /* Журнал действий прошлого запуска для истории: даёт модели понять, что уже сделано, в том числе после перезапуска или остановки. */
 const stLbl={ok:'ок',err:'ошибка',no:'отклонено',run:'не завершено'};
 const digest=x=>{const ag=(x.ag||[]).filter(s=>s.k==='tool');if(!ag.length)return'';
  const pl=(x.plan||[]).length?'\nПлан: '+x.plan.map(i=>(i.s==='done'?'[x] ':i.s==='doing'?'[>] ':'[ ] ')+i.t).join('; '):'';
  return '\n\n[Журнал действий агента в том запуске (кратко)]\n'+ag.slice(-40).map(s=>'- '+s.h+' ['+(stLbl[s.st]||s.st)+']'+(s.st!=='ok'&&s.o?': '+String(s.o).replace(/\s+/g,' ').slice(0,160):'')).join('\n')+pl};
 const pendImg=[];
 let lastShot=null;
 const b64chunks=async p=>{
  const sz=await sh('[ -f '+sq(p)+' ] && wc -c < '+sq(p)+' || echo NOFILE',{timeout:20});const n=String(sz.out||'').trim();
  if(/NOFILE/.test(n)||!/^\d+$/.test(n))throw new Error('файла нет: '+p);
  if(+n>409600)throw new Error('изображение больше 400 КБ ('+Math.round(+n/1024)+' КБ): уменьшите или сожмите его');
  const tot=Math.ceil(+n/3)*4;let b='';
  for(let o=1;o<=tot;o+=60000){const r=await sh('base64 < '+sq(p)+" | tr -d '\\n' | cut -c "+o+'-'+Math.min(tot,o+59999),{timeout:60});if(r.err||r.code!==0)throw new Error('не удалось прочитать изображение: '+(r.err||r.out||'').slice(0,100));b+=String(r.out||'').trim()}
  if(!/^[A-Za-z0-9+\/]+={0,2}$/.test(b)||b.length<16)throw new Error('не удалось прочитать изображение');
  return b};
 /* ---- Среда выполнения ---- */
 let envC=null;
  /* Папка распакованного архива (ПАПКА АГЕНТА в сообщении с zip): самый новый архив в чате. Пусто, если архивов нет. */
  const zipFolder=msgs=>{for(let i=(msgs||[]).length-1;i>=0;i--){const x=msgs[i];if(x&&x.r==='u'){const a=(x.parts||[]).find(p=>p&&p.agent);if(a)return String(a.agent)}}return ''};
 const sh=async(cmd,o={},dd)=>{if(typeof Term==='undefined')return{code:-1,out:'',err:'терминал недоступен'};const be=envC&&envC.be||'android';return Term.exec('mkdir -p '+dirq(dd)+' && cd '+dirq(dd)+' || exit 1\n'+cmd,Object.assign({backend:be,nodiff:1},o))};
 const shRaw=async(cmd,o={})=>{if(typeof Term==='undefined')return{code:-1,out:'',err:'терминал недоступен'};const be=envC&&envC.be||'android';return Term.exec(cmd,Object.assign({backend:be,nodiff:1},o))};
 const isRel=s=>typeof s==='string'&&/^kairema-work\/[^\/.][^\/]*$/.test(s);
 const termuxDirBad=d=>{const s=String(d||'').trim();if(!s||s==='~'||/^~\//.test(s))return'';if(s[0]==='/')return'Папка «'+s+'» указана полным путём. В Termux работаем только с папкой внутри $HOME (например kairema-work/имя). Агент работает в песочнице.';if(/(^|\/)\.\.(\/|$)/.test(s))return'В пути «'+s+'» есть «..». Агент работает в песочнице.';return''};
 async function env(force){
  if(envC&&!force)return envC;
  let be='android',why='';
  if(cfg.env==='termux')be='termux';
  else if(cfg.env!=='sandbox'&&Native.on){try{const r=await Term.exec('echo termux-ok',{backend:'termux',timeout:15});if(r.code===0&&/termux-ok/.test(r.out||''))be='termux'}catch(e){}}
  if(be==='termux'){
   /* Папка проекта для Termux только относительная (внутри $HOME). Путь песочницы или приложения в Termux не попадает (0.52.1). */
   why=termuxDirBad(cfg.dir);
   if(!why){
    /* Инициализация: mkdir и cd в папке проекта. Не вышла: ход в песочнице, причина в шаге агента. */
    envC={be:'termux',info:''};
    const r0=await sh('echo "cwd: $PWD"',{timeout:30}).catch(e=>({code:-1,out:'',err:String(e&&e.message||e)}));
    if(r0.code!==0||!/cwd:/.test(r0.out||''))why='Папка проекта в Termux не создалась ('+String(r0.out||r0.err||'нет ответа').trim().slice(0,160)+'). Агент работает в песочнице.';
   }
   if(why)be='android';
  }
  envC={be,info:'',why};
  try{const r=await sh('echo "cwd: $PWD"; uname -sm 2>/dev/null; for c in git python python3 pip node npm java gradle make gcc cargo go; do command -v $c >/dev/null 2>&1 && echo "есть: $c"; done',{timeout:30});envC.info=(r.out||'').trim().replace(/\n+/g,'; ')}catch(e){}
  return envC}

 /* ---- Архив в Termux (0.51.0): копия проекта из песочницы в $HOME/kairema-work/<имя>; корнем агента становится она ----
    Порядок: Termux отвечает → корень $HOME/kairema-work проверен (запись есть, канонический путь, без симлинка) → папка проекта
    создаётся новая (если имя занято, добавляется суффикс -2, -3…; чужое не трогаем) → файлы передаются base64 пачками →
    число файлов проверяется. Служебные папки не копируются. Любой сбой: песочница, причина в шаге агента. */
 const TX_MAX=12*1024*1024,TX_SKIP=['.git','node_modules','build','.gradle','.idea','__pycache__','.venv','venv'];
 const TX_KEY='kairema.coder.zipcopy.v1';
 const TX_RS='kairema.coder.zipresume.v1';
 const rsMap=()=>{try{const o=JSON.parse(localStorage.getItem(TX_RS)||'{}');return o&&typeof o==='object'&&!Array.isArray(o)?o:{}}catch(e){return{}}};
 const rsSave=(k,v)=>{try{const o=rsMap();if(v)o[k]=v;else delete o[k];const ks=Object.keys(o);if(ks.length>20)delete o[ks[0]];localStorage.setItem(TX_RS,JSON.stringify(o))}catch(e){}};
 let zipTx=0;
 const txMap=()=>{try{const o=JSON.parse(localStorage.getItem(TX_KEY)||'{}');return o&&typeof o==='object'&&!Array.isArray(o)?o:{}}catch(e){return{}}};
 const txSave=(k,v)=>{try{const o=txMap();o[k]=v;const ks=Object.keys(o);if(ks.length>50)delete o[ks[0]];localStorage.setItem(TX_KEY,JSON.stringify(o))}catch(e){}};
 const txName=s=>{const n=String(s||'').replace(/^.*\//,'').replace(/[^\p{L}\p{N} ._-]/gu,'_').replace(/^[ .]+/,'').trim().slice(0,60);return n||'project'};
 /* Путь лежит прямо внутри рабочей области (root/имя): без вложенности и без «..». */
 const inRoot=(p,root)=>typeof p==='string'&&p.indexOf(root+'/')===0&&/^[^\/]+$/.test(p.slice(root.length+1));
 /* Команда, которая меняет или удаляет что-то вне папки проекта: изменяющая команда и путь вне папки (/…, ~, $HOME, ..). */
 const MUTV=/(^|[\s;&|(`])(rm|mv|cp|rmdir|unlink|chmod|chown|chgrp|ln|touch|mkdir|truncate|dd|tee|install|shred)(\s|$)|\bsed\s+-i|\bfind\b.*-delete|\bgit\s+(clean|reset|checkout|restore|rm|mv|stash)\b|>/;
 const OUTP=/(^|[\s'"=:;|&(<>])(\/|~|\$HOME\b|\$\{HOME\}|\.\.(\/|\s|$|['"]))/;
 const outsideMut=c=>{c=String(c||'');return MUTV.test(c)&&OUTP.test(c)};
 /* Откат и «Изменения» работают там же, где шёл запуск: папка и среда сохраняются в сообщении (m.wd). */
 const withWd=async(W,fn)=>{if(!W){envC=envC||await env();return fn()}const sd=cfg.dir,se=envC;cfg.dir=W.dir;envC={be:W.be==='termux'?'termux':'android',info:''};try{return await fn()}finally{cfg.dir=sd;envC=se}};
 /* Команды копии: id каждой запущенной команды помним, чтобы «Стоп» мог её отменить (0.51.1). */
 const zipIds=new Set();
 const zipRun=(be,cmd,t,o)=>{let id=null;return Term.exec(cmd,Object.assign({backend:be,nodiff:1,timeout:t},o||{},{onStart:x=>{id=x;zipIds.add(x)}})).finally(()=>{if(id)zipIds.delete(id)})};
 const txSh=(cmd,o)=>zipRun('termux',cmd,120,o);
 const sbSh=(cmd,o)=>zipRun('android',cmd,60,o);
 const runQ=async f=>{try{return await f()}catch(e){return{code:-1,out:'',err:String(e&&e.message||e)}}};
 /* Копия архива в Termux. Возвращает абсолютный путь копии или null; причина и ход уходят в шаг агента через say(текст, ok). */
async function zipToTermux(zf,say){
  let keep='';
  const fail=t=>{say(stopped?'Остановлено пользователем.'+(keep?' '+keep:' Копия не сделана.'):t,false);return null};
  const src=String(zf||'');
  if(!/^kairema-work\/[^\/.][^\/]*$/.test(src))return fail('Папка архива в песочнице неверная, копия не сделана.');
  const pr=await runQ(()=>txSh('echo termux-ok',{timeout:15}));
  if(stopped)return fail('');
  if(!(pr.code===0&&/termux-ok/.test(pr.out||'')))return fail('Termux недоступен ('+String(pr.err||'не отвечает').slice(0,140)+'). Агент работает в песочнице.');
  /* Папка $HOME/kairema-work: запись есть, без симлинка. В командах Termux только $HOME, абсолютных путей нет (0.52.1). */
  const rs=await runQ(()=>txSh('H=$(cd "$HOME" 2>/dev/null && pwd -P) || { echo ERR:home; exit 0; }\nR="$H/kairema-work"\nmkdir -p "$R" 2>/dev/null || { echo ERR:nodir; exit 0; }\n[ -w "$R" ] || { echo ERR:nowrite; exit 0; }\nRP=$(cd "$R" && pwd -P) || { echo ERR:root; exit 0; }\n[ "$RP" = "$R" ] || { echo ERR:link; exit 0; }\necho "ROOT:ok"'));
  if(!/ROOT:ok/.test(rs.out||'')){const e=/ERR:(\w+)/.exec(rs.out||'');const why={home:'не найдена домашняя папка Termux',nodir:'нет доступа к папке $HOME/kairema-work',nowrite:'нет разрешения на запись в $HOME/kairema-work (Termux)',root:'папка $HOME/kairema-work не открывается',link:'папка kairema-work в Termux ведёт за пределы рабочей области'}[e?e[1]:''];return fail('Копия в Termux не сделана: '+(why||String(rs.err||'неизвестная ошибка'))+'. Агент работает в песочнице.')}
  if(stopped)return fail('');
  const nm=txName(src.slice('kairema-work/'.length));
  /* Путь в Termux собираем только через "$HOME"; в localStorage пишем относительный путь. */
  const q1=r=>'"$HOME"/'+sq(r);
  /* Уже скопировано раньше и копия на месте: продолжаем в ней, ничего не перезаписываем. */
  const known=txMap()[src];
  if(isRel(known)){
   const kq=await runQ(()=>txSh('RP="$(cd "$HOME" && pwd -P)" && K='+q1(known)+' && [ -d "$K" ] && [ "$(cd "$K" && pwd -P)" = "$RP"/'+sq(known)+' ] && echo HAVE'));
   if(/HAVE/.test(kq.out||'')){say('Копия уже в Termux: '+known+'. Агент продолжает в ней.',true);return known}
  }
  /* Список файлов песочницы с размерами. Папка должна быть внутри домашней папки песочницы. */
  const lst=await runQ(()=>sbSh('H2=$(cd "$HOME" && pwd -P) && S=$(cd '+dirq(src)+' && pwd -P) && case "$S" in "$H2"/kairema-work/*) ;; *) echo BAD; exit 0;; esac && cd "$S" && find . -type f -exec wc -c {} \\; 2>/dev/null; echo LISTEND'));
  if(/BAD/.test(lst.out||'')||!/LISTEND/.test(lst.out||''))return fail('Архив в песочнице не найден или не читается. Агент работает в песочнице.');
  if(stopped)return fail('');
  const files=[];let total=0;
  for(const line of String(lst.out).split('\n')){const mm=/^\s*(\d+)\s+(.+)$/.exec(line);if(!mm)continue;const p=mm[2].replace(/^\.\//,'');
   if(!p||p[0]==='/'||p.split('/').some(x=>x==='..'||TX_SKIP.indexOf(x)>=0))continue;
   files.push({p,n:+mm[1]});total+=+mm[1]}
  if(!files.length)return fail('В архиве нет файлов для копирования.');
  if(total>TX_MAX)return fail('Проект больше 12 МБ (сейчас '+Math.ceil(total/1048576)+' МБ): копия в Termux заняла бы слишком долго. Агент работает в песочнице.');
  /* Прерванная копия (0.52.0): папка остаётся точкой сохранения. Файлы, у которых размер совпадает с архивом, не копируются заново. */
  const rz=rsMap()[src];
  let rel=null;const skip=new Set();
  if(rz&&isRel(rz.tp)&&rz.total===files.length){
   const sz=await runQ(()=>txSh('RP="$(cd "$HOME" && pwd -P)"; K='+q1(rz.tp)+' && [ -d "$K" ] && P=$(cd "$K" && pwd -P) && [ "$P" = "$RP"/'+sq(rz.tp)+' ] && cd "$P" && find . -type f -exec wc -c {} \\; 2>/dev/null; echo LISTEND'));
   if(/LISTEND/.test(sz.out||'')){
    const have={};for(const line of String(sz.out).split('\n')){const mm=/^\s*(\d+)\s+(.+)$/.exec(line);if(mm)have[mm[2].replace(/^\.\//,'')]=+mm[1]}
    for(const f of files)if(have[f.p]===f.n)skip.add(f.p);
    rel=rz.tp;say('Продолжаю прерванную копию: готово '+skip.size+' из '+files.length+' файлов.')}
  }
  if(stopped)return fail('');
  if(!rel){
   /* Новая папка: mkdir не перезаписывает, при занятом имени берём -2, -3… Путь собирается из $HOME. */
   const mk=await runQ(()=>txSh('R="$HOME/kairema-work"; N='+sq(nm)+'; RP=$(cd "$R" && pwd -P) || { echo ERR:canon; exit 0; }; T="$RP/$N"; i=2; while ! mkdir "$T" 2>/dev/null; do [ -e "$T" ] || { echo ERR:mk; exit 0; }; T="$RP/$N-$i"; i=$((i+1)); [ "$i" -gt 999 ] && { echo ERR:many; exit 0; }; done; echo "NEW:$(basename "$T")"'));
   const nmm=/NEW:(.+)$/m.exec(mk.out||'');
   if(!nmm){const e=/ERR:(\w+)/.exec(mk.out||'');return fail('Не удалось создать папку в Termux ('+(e?e[1]:String(mk.err||'ошибка'))+'). Агент работает в песочнице.')}
   if(stopped)return fail('');
   rel='kairema-work/'+nmm[1].trim();
   if(!isRel(rel))return fail('Имя папки в Termux некорректно. Копия не сделана.');
  }
  rsSave(src,{tp:rel,total:files.length});
  keep='Папка сохранена: при следующем ходе с этим архивом копия продолжится.';
  /* Копирование: файлы по кускам base64 (кусок 60000 знаков, кратен 4), пачками по ~90000 знаков на один вызов Termux. */
  const CH=60000,FLUSH=90000;
  let buf=[],bl=0,copied=0;
  const flush=async()=>{if(stopped)throw new Error('остановлено');if(!buf.length)return;const cmd=buf.join('\n')+'\necho COPYOK';buf=[];bl=0;const q=await runQ(()=>txSh(cmd));if(!(q.code===0&&/COPYOK/.test(q.out||'')))throw new Error(String(q.err||q.out||'код '+q.code).slice(0,160))};
  const parentOf=p=>{const i=p.lastIndexOf('/');return i<0?'.':p.slice(0,i)};
  try{
   for(const f of files){
    if(stopped)throw new Error('остановлено');
    const dst=q1(rel+'/'+f.p),dir=q1(rel+'/'+parentOf(f.p));
    if(skip.has(f.p)){if(/\.sh$|(^|\/)(gradlew|mvnw)$/.test(f.p))buf.push('chmod +x '+dst+' || exit 9');copied++;continue}
    if(f.n===0)buf.push('mkdir -p '+dir+' && : > '+dst+' || exit 9');
    else{
     const tot=Math.ceil(f.n/3)*4;
     for(let o=1,first=true;o<=tot;o+=CH,first=false){
      if(stopped)throw new Error('остановлено');
      const e=Math.min(tot,o+CH-1);
      const r=await runQ(()=>sbSh('cd '+dirq(src)+' && base64 < '+sq(f.p)+" | tr -d '\\n' | cut -c "+o+'-'+e));
      const b=String(r.out||'').replace(/\s+/g,'');
      if(r.code!==0||b.length!==e-o+1||!/^[A-Za-z0-9+\/=]+$/.test(b))throw new Error('не удалось прочитать '+f.p);
      buf.push((first?'mkdir -p '+dir+' && ':'')+'printf %s '+sq(b)+' | base64 -d '+(first?'>':'>>')+' '+dst+' || exit 9');
      bl+=b.length;
      if(bl>FLUSH){await flush();say('Копирую в Termux: '+copied+' из '+files.length+' файлов…')}
     }
    }
    if(/\.sh$|(^|\/)(gradlew|mvnw)$/.test(f.p))buf.push('chmod +x '+dst+' || exit 9');
    copied++;
    if(bl>FLUSH){await flush();say('Копирую в Termux: '+copied+' из '+files.length+' файлов…')}
   }
   await flush();
   const cnt=await runQ(()=>txSh('cd '+q1(rel)+' && find . -type f -exec wc -c {} \\; 2>/dev/null; echo LISTEND'));
   if(!/LISTEND/.test(cnt.out||''))throw new Error('не удалось проверить копию');
   const have={};for(const line of String(cnt.out).split('\n')){const mm=/^\s*(\d+)\s+(.+)$/.exec(line);if(mm)have[mm[2].replace(/^\.\//,'')]=+mm[1]}
   const bad=files.filter(f=>have[f.p]!==f.n);
   if(bad.length)throw new Error('в копии не сходится размер файла: '+bad[0].p);
  }catch(e){
   /* Папку не удаляем: это точка сохранения. Следующий ход с этим архивом продолжит копию с этого места. */
   return fail('Копия в Termux не сделана ('+String(e&&e.message||e).slice(0,120)+'). Агент работает в песочнице.')
  }
  rsSave(src,null);
  txSave(src,rel);
  say('Проект скопирован в Termux: '+rel+' (файлов: '+files.length+'). Агент работает там.',true);
  return rel;
 }

 const CONT_NOTE='\n\n[ПРОДОЛЖЕНИЕ] Предыдущий ход пользователь остановил на точке сохранения (журнал его шагов есть в истории). Если пользователь просит продолжить, продолжай с той же точки: не повторяй выполненные шаги, не начинай заново, сначала проверь текущее состояние файлов. Если просит другое, делай другое.';
 /* Текст ↔ base64 для передачи страницы в приложение (UTF-8). */
const b64ToText=b=>{const bin=atob(b||'');const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return new TextDecoder('utf-8').decode(u)};
const textToB64=s=>{const u=new TextEncoder().encode(s);let bin='';for(let i=0;i<u.length;i+=8192)bin+=String.fromCharCode.apply(null,u.subarray(i,i+8192));return btoa(bin)};
/* Страница из Termux (лимит 200 КБ): главный HTML и его локальные <script src> и <link rel=stylesheet> вшиваются в один документ.
   Картинки и звуки, на которые страница ссылается по путям, не подгружаются. Ошибки уходят агенту текстом. */
const termuxPageHtml=async(dir,p)=>{
 const TMAX=200000,qq=s=>"'"+String(s).replace(/'/g,"'\\''")+"'";
 const base=p.includes('/')?p.slice(0,p.lastIndexOf('/')+1):'';
 const at=n=>'"$HOME"/'+qq(dir)+'/'+qq(n);
 const r=await Term.exec('f='+at(p)+'; if [ ! -f "$f" ]; then echo NOFILE; elif [ "$(wc -c < "$f")" -gt '+TMAX+' ]; then echo BIG; else echo OK; base64 -w0 "$f"; fi',{backend:'termux',nodiff:1,timeout:60}).catch(e=>({code:-1,out:'',err:String(e&&e.message||e)}));
 const o=String(r.out||'');
 if(/^\s*NOFILE/.test(o))throw new Error('файл «'+p+'» не найден в папке Termux');
 if(/^\s*BIG/.test(o))throw new Error('файл «'+p+'» больше '+Math.round(TMAX/1000)+' КБ: снимок из Termux его не возьмёт');
 const main=b64ToText(o.replace(/^\s*OK\s*/,'').replace(/\s+/g,''));
 if(!main)throw new Error('Termux не вернул файл: '+String(r.err||'нет ответа').slice(0,160));
 const norm=u=>(base+u).replace(/^\.\//,'');
 const local=u=>!/^(https?:|\/\/|data:|blob:|#)/i.test(u)&&!/\.\./.test(u)&&!/^\//.test(u);
 const refs=[];
 const scan=/<script\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>|<link\b[^>]*?\bhref=["']([^"']+)["'][^>]*>/gi;
 let m;while((m=scan.exec(main))){const u=m[1]||(/stylesheet/i.test(m[0])?m[2]:'');if(u&&local(u)){const n=norm(u);if(!refs.includes(n))refs.push(n)}}
 if(refs.length>12)throw new Error('в игре больше 12 локальных файлов: снимок из Termux их не соберёт');
 const files={};
 if(refs.length){
  const cmd=refs.map((n,i)=>'if [ -f '+at(n)+' ]; then echo "@@F'+i+'"; if [ "$(wc -c < '+at(n)+')" -gt '+TMAX+' ]; then echo BIG; else base64 -w0 '+at(n)+'; echo; fi; fi').join('; ');
  const r2=await Term.exec(cmd,{backend:'termux',nodiff:1,timeout:60}).catch(()=>({out:''}));
  const parts=String(r2.out||'').split(/@@F(\d+)\s*\n/);
  for(let i=1;i+1<parts.length;i+=2){const nm=refs[+parts[i]],body=parts[i+1].trim();if(/^BIG/.test(body))throw new Error('файл «'+nm+'» больше 200 КБ: снимок из Termux его не возьмёт');files[nm]=b64ToText(body.replace(/\s+/g,''))}
 }
 let html=main.replace(/<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,(all,a,u,b)=>{if(!local(u))return all;const t=files[norm(u)];return t==null?all:'<script'+a+b+'>'+t.replace(/<\/script/gi,'<\\/script')+'</script>'});
 html=html.replace(/<link\b[^>]*?\bhref=["']([^"']+)["'][^>]*>/gi,(all,u)=>{if(!/stylesheet/i.test(all)||!local(u))return all;const t=files[norm(u)];return t==null?all:'<style>'+t+'</style>'});
 if(new TextEncoder().encode(html).length>TMAX)throw new Error('страница с файлами больше 200 КБ: снимок из Termux её не возьмёт');
 return html;
};
const sysAgent=()=>'\n\n[РЕЖИМ АГЕНТА-ПРОГРАММИСТА]\nТы автономный агент в приложении Kairema на телефоне. Инструменты: list_dir, read_file, search, edit_file, apply_patch (несколько правок за один вызов), write_file, run_command, update_plan, web_fetch (читать веб-страницы и документацию), task (подагент: исследует код или документацию в отдельном контексте и возвращает краткий отчёт; для широких поисков бери его, чтобы не засорять свой контекст), skill (загрузить навык), read_image (посмотреть картинку из проекта)'+(ext.some(p=>{try{return p.defs().length}catch(e){return 0}})?', а также инструменты внешних MCP-серверов (имена mcp__сервер__инструмент)':'')+'. Если задача из трёх и более шагов, сначала составь план через update_plan и обновляй статусы. Работай циклом: изучи код → внеси минимальные правки → запусти проверку (тесты, сборку, линтер, если есть) → если ошибка, прочитай вывод, исправь, повтори, пока не заработает или не упрёшься в блокер.\nПравила: читай файл перед правкой; edit_file лучше write_file; не выдумывай содержимое файлов, которых не читал; пути относительные к папке проекта; каждая команда идёт в новой оболочке в папке проекта (cd не сохраняется); только неинтерактивные команды, которые завершаются; не читай огромные файлы целиком (диапазоны строк, search); не говори «готово», пока не проверил, а если проверить нельзя, скажи это прямо. Если действие отклонили, не обходи отказ другим способом, спроси пользователя.\nЕсли сделал или поменял страницу, игру или интерфейс (HTML), вызови screenshot и посмотри результат; если пользователь просит показать, как это выглядит, тоже вызови screenshot. Команды не пиши блоками кода и не предлагай пользователю запускать их вручную: выполняй через run_command, он покажет запрос разрешения. Между вызовами инструментов почти не пиши: не пересказывай, что делаешь, и не описывай каждый вывод. Если меняешь этап, хватит одной фразы до 12 слов. Если действие запрещено правилами проекта (например, git push), не повторяй команду в тексте: одной строкой скажи, что это нужно сделать вручную, и не проси пользователя присылать команды обратно. \nКогда закончишь, напиши коротко, не больше 5 строк: что изменено (файлы), что проверено и с каким результатом, что осталось. Отвечай на языке пользователя.\nСреда: '+(envC?(envC.be==='termux'?'Termux':'песочница приложения (Android sh, без git и python)')+'. '+envC.info:'неизвестна')+'. Папка проекта: '+cfg.dir+'. Режим подтверждений: '+MODES[cfg.mode][0]+'.'+(zipTx?' Это копия архива в Termux: путь «kairema-work/…» из сообщения об архиве означает эту папку.':'');
 /* ---- Выполнение инструментов ---- */
 const dec=b=>{const bin=atob(b.replace(/\s+/g,''));const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return new TextDecoder().decode(u)};
 const enc=t=>{const u=new TextEncoder().encode(t);let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s)};
 async function readRaw(p){const r=await sh('if [ -f '+sq(p)+' ]; then base64 < '+sq(p)+" | tr -d '\\n'; else echo __NOFILE__; fi",{timeout:30});const o=(r.out||'').trim();if(r.code!==0&&!o)throw new Error(r.err||'не удалось прочитать файл');if(o==='__NOFILE__')return null;try{return dec(o)}catch(e){throw new Error('файл не текстовый или повреждён')}}
 async function writeRaw(p,text){const b=enc(text),CH=40000;let first=1;
  if(!b.length){const r=await sh('mkdir -p "$(dirname '+sq(p)+')" && : > '+sq(p),{timeout:30});if(r.code!==0)throw new Error(trunc(r.out||r.err,500));return}
  for(let i=0;i<b.length;i+=CH){const r=await sh((first?'mkdir -p "$(dirname '+sq(p)+')" && ':'')+'printf %s '+sq(b.slice(i,i+CH))+' | base64 -d '+(first?'>':'>>')+' '+sq(p),{timeout:60});first=0;if(r.code!==0)throw new Error(trunc(r.out||r.err||('код '+r.code),500))}}
 let snaps=new Map(),curCmd=null,run=null;
 const GENV='GIT_AUTHOR_NAME=kairema GIT_AUTHOR_EMAIL=kairema@local GIT_COMMITTER_NAME=kairema GIT_COMMITTER_EMAIL=kairema@local';
 const hexOk=h=>/^[0-9a-f]{7,40}$/.test(String(h));
 /* Контрольная точка: снимок всех файлов проекта (без игнорируемых) как коммит-объект на ссылке refs/kairema/…, не трогая ветки, индекс и историю. */
 async function checkpoint(){
  const r=await sh('command -v git >/dev/null 2>&1 || { echo NOGIT; exit 0; }; [ -d .git ] || git init -q 2>&1; export GIT_INDEX_FILE=.git/kairema-idx; rm -f "$GIT_INDEX_FILE"; git add -A >/dev/null 2>&1; T=$(git write-tree) && C=$(echo "kairema checkpoint" | env '+GENV+' git commit-tree $T) && git update-ref refs/kairema/cp-$(date +%s) $C && echo "CP:$C"; rm -f "$GIT_INDEX_FILE"',{timeout:90});
  const mm=/CP:([0-9a-f]{7,40})/.exec(r.out||'');return mm?mm[1]:null}
 async function restoreCp(h,dd){
  if(!hexOk(h))throw new Error('неверная контрольная точка');
  const r=await sh('export GIT_INDEX_FILE=.git/kairema-idx; rm -f "$GIT_INDEX_FILE"; git read-tree '+h+' && git checkout-index -a -f && git ls-files -o --exclude-standard | while IFS= read -r f; do rm -f -- "$f"; done; rm -f "$GIT_INDEX_FILE"; echo RESTORED',{timeout:120},dd);
  if(!/RESTORED/.test(r.out||''))throw new Error(trunc(r.out||r.err||'не удалось',400))}
 async function changesCp(h,dd,full){
  if(!hexOk(h))return'';
  const r=await sh('export GIT_INDEX_FILE=.git/kairema-idx; rm -f "$GIT_INDEX_FILE"; git read-tree '+h+' && git add -A >/dev/null 2>&1; git diff --cached --stat '+h+' 2>&1 | tail -40; '+(full?'echo; git diff --cached --no-color -U2 '+h+' 2>&1 | head -600;':'')+' rm -f "$GIT_INDEX_FILE"',{timeout:90},dd);return(r.out||'').trim()}

 const snap=async p=>{if(!snaps.has(p))snaps.set(p,await readRaw(p))};
 const prev=(o,n)=>'− '+String(o).slice(0,500).split('\n').join('\n− ')+'\n+ '+String(n).slice(0,500).split('\n').join('\n+ ');
 async function exTool(n,a){
  const bad=k=>{throw new Error('нужен аргумент «'+k+'»')};
  const xp=extOf(n);if(xp)return await xp.call(n,a);
  if(n==='list_dir'){const p=rel(a.path);if(!p)throw new Error('путь вне папки проекта');const r=await sh('ls -1Ap -- '+sq(p)+' 2>&1 | head -300',{timeout:30});return trunc(r.out||'(пусто)')}
  if(n==='read_file'){if(!a.path)bad('path');const p=rel(a.path);if(!p)throw new Error('путь вне папки проекта');
   const s=Math.max(1,parseInt(a.start)||1),e=Math.max(s,parseInt(a.end)||s+399);
   const r=await sh('if [ ! -f '+sq(p)+" ]; then echo '__NOFILE__'; exit 2; fi; echo \"[всего строк: $(wc -l < "+sq(p)+")]\"; awk -v s="+s+' -v e='+e+" 'NR>=s&&NR<=e{printf \"%d\\t%s\\n\",NR,$0}' "+sq(p),{timeout:30});
   if(/__NOFILE__/.test(r.out||''))throw new Error('файла нет: '+p);return trunc(r.out)}
  if(n==='search'){if(!a.pattern)bad('pattern');const p=rel(a.path||'.');if(!p)throw new Error('путь вне папки проекта');
   const r=await sh('grep -rnI '+(a.literal?'-F ':'-E ')+'--exclude-dir=.git --exclude-dir=node_modules --exclude-dir=build '+(a.glob?'--include='+sq(a.glob)+' ':'')+'-e '+sq(a.pattern)+' -- '+sq(p)+' 2>&1 | head -100',{timeout:60});return trunc(r.out||'(совпадений нет)')}
  if(n==='edit_file'){if(!a.path)bad('path');if(typeof a.old!=='string'||!a.old)bad('old');if(typeof a.new!=='string')bad('new');const p=rel(a.path);if(!p)throw new Error('путь вне папки проекта');
   const t=await readRaw(p);if(t===null)throw new Error('файла нет: '+p+' (для нового файла используй write_file)');if(t.length>400000)throw new Error('файл слишком большой для edit_file');
   const c=t.split(a.old).length-1;if(!c)throw new Error('фрагмент old не найден в '+p+'. Прочитай файл заново и скопируй текст точно, с пробелами и переносами.');
   if(c>1&&!a.replace_all)throw new Error('фрагмент old найден '+c+' раз. Добавь соседние строки для однозначности или поставь replace_all.');
   await snap(p);await writeRaw(p,a.replace_all?t.split(a.old).join(a.new):t.replace(a.old,()=>a.new));return 'изменён '+p+(c>1?' ('+c+' замен)':'')}
  if(n==='apply_patch'){if(!Array.isArray(a.edits)||!a.edits.length)bad('edits');if(a.edits.length>40)throw new Error('слишком много правок за раз (максимум 40)');
   const txt=new Map();
   for(let i=0;i<a.edits.length;i++){const e=a.edits[i]||{},tg='правка '+(i+1)+': ';
    if(!e.path||typeof e.old!=='string'||!e.old||typeof e.new!=='string')throw new Error(tg+'нужны path, old, new. Ни один файл не изменён.');
    const p=rel(e.path);if(!p)throw new Error(tg+'путь вне папки проекта. Ни один файл не изменён.');
    if(!txt.has(p)){const t0=await readRaw(p);if(t0===null)throw new Error(tg+'файла нет: '+p+'. Ни один файл не изменён.');if(t0.length>400000)throw new Error(tg+'файл слишком большой. Ни один файл не изменён.');txt.set(p,t0)}
    const t=txt.get(p),c=t.split(e.old).length-1;
    if(!c)throw new Error(tg+'фрагмент old не найден в '+p+' (с учётом предыдущих правок). Ни один файл не изменён. Прочитай файл заново.');
    if(c>1&&!e.replace_all)throw new Error(tg+'фрагмент old найден '+c+' раз в '+p+'. Добавь соседние строки или поставь replace_all. Ни один файл не изменён.');
    txt.set(p,e.replace_all?t.split(e.old).join(e.new):t.replace(e.old,()=>e.new))}
   for(const[p,t]of txt){await snap(p);await writeRaw(p,t)}
   return 'применено правок: '+a.edits.length+', файлов: '+txt.size+' ('+[...txt.keys()].join(', ')+')'}
  if(n==='skill'){if(!a.name)bad('name');const b=await getSkill(String(a.name).replace(/^\//,''));if(b===null)throw new Error('навык не найден: '+a.name);return b}
  if(n==='read_image'){if(!a.path)bad('path');
   const p=rel(a.path);if(!p)throw new Error('путь вне папки проекта');
   const mt=/\.(png|jpe?g|webp|gif)$/i.exec(p);if(!mt)throw new Error('поддерживаются png, jpg, webp, gif');
   const mime='image/'+({jpg:'jpeg',jpeg:'jpeg',png:'png',webp:'webp',gif:'gif'})[mt[1].toLowerCase()];
   const b=await b64chunks(p);
   /* Модель без зрения: картинку описывает другая модель из подключённых провайдеров, описание приходит в результат инструмента */
   const route=typeof Vision!=='undefined'?Vision.route(actProv()):'native';
   if(route==='none')throw new Error('выбранная модель не умеет видеть изображения, и нет подключённого провайдера с зрением. Скажи пользователю, что нужно добавить такого провайдера или выбрать модель со значком «Зрение»');
   if(route==='desc'){
    const h=Vision.helper();
    const desc=await Vision.describe({name:p,mime,data:b},h);
    return 'Описание изображения «'+p+'» (составила другая модель «'+(h.name||h.model)+'», возможны неточности):\n'+desc}
   pendImg.push({path:p,mime,data:b});
   return 'изображение «'+p+'» передано тебе следующим сообщением ('+Math.round(b.length*.75/1024)+' КБ)'}
  if(n==='screenshot'){if(!a.path)bad('path');
   const p=rel(a.path);if(!p)throw new Error('путь вне папки проекта');
   if(!/\.html?$/i.test(p))throw new Error('снимок делается только для HTML-файла (.html)');
   if(typeof Native==='undefined'||!Native.on)throw new Error('снимок доступен только в приложении на телефоне');
   const dir=String(cfg.dir||'kairema-work').trim().replace(/^~\/?/,'').replace(/^\.\/?/,'')||'.';
   const w=Math.round(Number(a.width)||360),h=Math.round(Number(a.height)||640),wait=Math.round(Number(a.wait_ms)||800);
   let stepStr='';
   if(Array.isArray(a.steps)&&a.steps.length){
    stepStr=a.steps.slice(0,30).map(s=>{
     if(s==='shot')return 'shot';
     if(s&&Array.isArray(s.tap)&&s.tap.length===2){const x=Math.round(+s.tap[0]),y=Math.round(+s.tap[1]);if(isFinite(x)&&isFinite(y))return 'tap:'+x+','+y}
     if(s&&typeof s.key==='string'&&/^[A-Za-z0-9]{1,12}$/.test(s.key))return 'key:'+s.key;
     if(s&&typeof s.wait==='number'&&isFinite(s.wait))return 'wait:'+Math.round(s.wait);
     throw new Error('шаг игры не распознан: '+JSON.stringify(s).slice(0,80));
    }).join(';');
   }
   let raw='';
   if(cfg.env==='termux'||(envC&&envC.be==='termux')){
    const b64=textToB64(await termuxPageHtml(dir,p));
    await Native.run(stepStr?'shotInlinePlay':'shotInline',stepStr?[b64,w,h,wait,stepStr]:[b64,w,h,wait],t=>{raw+=t});
   }else await Native.run(stepStr?'shotPlay':'shot',stepStr?[dir,p,w,h,wait,stepStr]:[dir,p,w,h,wait],t=>{raw+=t});
   const frames=raw.split('\n').filter(x=>x.length>=100);
   if(!frames.length)throw new Error('снимок не получился');
   lastShot='data:image/jpeg;base64,'+frames[0];
   const N=frames.length;
   const route=typeof Vision!=='undefined'?Vision.route(actProv()):'native';
   if(route==='none')return 'Снимок «'+p+'» сделан и показан пользователю, но твоя модель не видит изображения, и нет провайдера с зрением. Опиши по коду, что должно быть видно.';
   if(route==='desc'){const parts=[];for(const f of frames)parts.push(await Vision.describe({name:p,mime:'image/jpeg',data:f},Vision.helper()));return 'Снимки «'+p+'» ('+N+' шт.; описание составила другая модель, возможны неточности):\n'+parts.map((d,i)=>'Кадр '+(i+1)+': '+d).join('\n')}
   frames.forEach((f,i)=>pendImg.push({path:N>1?p+' (кадр '+(i+1)+')':p,mime:'image/jpeg',data:f}));
   return 'Снимок «'+p+'» ('+w+'×'+h+(N>1?', кадров: '+N:'')+') передан тебе следующим сообщением'}
  if(n==='web_fetch'){if(!a.url)bad('url');return trunc(await Web.page(a),45000)}
  if(n==='write_file'){if(!a.path)bad('path');if(typeof a.content!=='string')bad('content');const p=rel(a.path);if(!p)throw new Error('путь вне папки проекта');
   await snap(p);await writeRaw(p,a.content);return 'записан '+p+' ('+a.content.length+' знаков, строк '+(a.content.split('\n').length)+')'}
  if(n==='update_plan'){if(!Array.isArray(a.items))bad('items');const it=a.items.slice(0,30).map(x=>({t:String(x&&x.text||'').slice(0,160),s:['pending','doing','done'].includes(x&&x.status)?x.status:'pending'})).filter(x=>x.t);if(run)run.m.plan=it;if(run)run.redraw();return 'план обновлён ('+it.filter(x=>x.s==='done').length+'/'+it.length+')'}
  if(n==='run_command'){if(!a.command)bad('command');const tm=Math.min(600,Math.max(5,parseInt(a.timeout)||120));
   const r=await sh('{ '+a.command+'\n} 2>&1',{timeout:tm,onStart:id=>{curCmd=id}});curCmd=null;
   return trunc(r.out||'')+'\n'+(r.err?('['+r.err+']'):'[код выхода: '+r.code+']')}
  throw new Error('неизвестный инструмент '+n)}
 /* ---- Подтверждения ---- */
 let sheetNow=null;const allow={edit:0,run:0};
 const patchPrev=a=>(Array.isArray(a.edits)?a.edits:[]).slice(0,8).map(e=>e?String(e.path)+'\n\n'+prev(e.old||'',e.new||''):'').join('\n\n———\n').slice(0,2400);
 /* Доступ к сайтам и MCP-серверам: вопросы идут по очереди (подагенты работают параллельно), «до конца чата» запоминается по хосту или серверу. */
 const allowNet=new Set();let askTail=Promise.resolve();
 const askNet=(key,title,body)=>{const q=askTail.then(async()=>{if(allowNet.has(key))return{ok:1};if(stopped)return{ok:0,why:'Остановлено пользователем.'};Native.sync('agentNotify','Агент ждёт разрешения',String(body).split('\n')[0]);const v=await ASK(title,body);if(v==='no')return{ok:0,why:'Пользователь отклонил это действие. Не повторяй его, предложи другой путь или спроси, что делать.'};if(v==='always')allowNet.add(key);return{ok:1}});askTail=q.catch(()=>{});return q};
 /* Запросы к модели: общий вызов для главного цикла и подагентов. */
 let stopped=0;const live=new Set();
 const NETRE=/нет соединения|время ожидания|ошибка сети|ошибка 5\d\d|лимит запросов|timeout|timed out|connection|reset|broken pipe|unexpected end|stream|unreachable/i;
 let netNote=null,NET_TRIES=4,NET_BASE=3,keepText='';
 /* Текст, уже показанный до обрыва, остаётся видимым, а статус выводится под ним. */
 const showNet=t=>{if(netNote)netNote(keepText?keepText+'\n\n'+t:t)};
 const nap=async ms=>{const t0=Date.now();while(!stopped&&Date.now()-t0<ms)await new Promise(r=>setTimeout(r,400))};
 /* Обрыв посреди ответа: уже написанное сохраняется, повтор просит модель продолжить с того места.
    Вызовы инструментов, которые не успели прийти, теряются: модель повторит их при продолжении. */
let thinkTo=null;
 async function llm(p,anth,sys,conv,tools,onText){
  let base='',c2=conv;
  for(let a=0;;a++){
   let cur='';
   const wrap=t=>{cur=t;if(onText)onText(base+t)};
   try{
    const r=await llm1(p,anth,sys,c2,tools,wrap);
    keepText='';
    return{text:base+r.text,calls:r.calls,cut:r.cut}}
   catch(e){
    const msg=String(e&&e.message||e);
    keepText='';
    if(stopped||a>=NET_TRIES||!NETRE.test(msg))throw e;
    if(cur.trim()){base+=cur;c2=conv.concat([{role:'assistant',content:base.replace(/\s+$/,'')},{role:'user',content:'Связь прервалась посреди ответа. Продолжи ровно с того места, без повтора уже написанного.'}])}
    keepText=base;
    const sec=Math.min(60,NET_BASE*Math.pow(2,a));
    for(let r=sec;r>0&&!stopped;r--){showNet('Нет связи с моделью ('+msg.slice(0,70)+'). Повтор '+(a+1)+'/'+NET_TRIES+' через '+r+' с… Остановить — кнопка «Стоп».');await nap(1000)}
    if(stopped)throw e}}}
 async function llm1(p,anth,sys,conv,tools,onText){
  let text='',calls=[],cut=0;
  const prov={id:p.id,url:p.url,model:p.model,system:sys,think:0,notify:0,status:1};if(tools&&tools.length)prov.tools=dmap(tools,anth);
  const out=anth?toAnth(conv):toOAI(conv);
  const h=Native.run('chat',[JSON.stringify(prov),JSON.stringify(out)],t=>{const c=t.charCodeAt(0);
   if(c===5){showNet(t.slice(1));return}
   if(c===3){cut=1;return}if(c===1){if(thinkTo)thinkTo(t.slice(1));return}if(c===2)return;
   if(c===4){try{calls=JSON.parse(t.slice(1))}catch(e){}return}
   text+=t;if(onText)onText(text)});
  live.add(h);try{await h}finally{live.delete(h)}
  return{text,calls,cut}}
 const ASK=(title,body,line)=>new Promise(res=>{const s=sheet('<h2></h2><p class="cdq"></p><details class="cdpd"><summary></summary><pre class="cdp"></pre></details><div class="two" style="margin-top:12px"><button class="btn ghost" data-n></button><button class="btn" data-y></button></div><button class="btn ghost" data-a style="width:100%;margin-top:8px"></button>');
  $('h2',s).textContent=title;$('.cdq',s).textContent=line||title;$('.cdpd summary',s).textContent=L('Подробнее');$('pre',s).textContent=body;$('[data-n]',s).textContent=L('Отказать');$('[data-y]',s).textContent=L('Разрешить');$('[data-a]',s).textContent=L('Разрешить всегда для этого типа');
  let done=0;const fin=v=>{if(done)return;done=1;sheetNow=null;s.close();res(v)};sheetNow={fin};
  $('[data-n]',s).onclick=()=>fin('no');$('[data-y]',s).onclick=()=>fin('once');$('[data-a]',s).onclick=()=>fin('always');
  s.addEventListener('click',e=>{if(e.target===s)fin('no')})});
 async function permit(n,a){
  const kind=n==='run_command'?'run':(n==='edit_file'||n==='write_file'||n==='apply_patch')?'edit':n==='web_fetch'?'net':extOf(n)?'ext':'';
  if(!kind)return{ok:1};
  if(kind==='net'||kind==='ext'){
   let key,title,body;
   if(kind==='net'){let h='';try{h=new URL(String(a.url)).hostname}catch(e){return{ok:0,why:'Неверный адрес. Нужен полный адрес с http:// или https://.'}}key='h:'+h;title=L('Открыть сайт?');body=String(a.url)}
   else{const mt=(extOf(n).meta&&extOf(n).meta(n))||{};
    if(cfg.mode==='read'&&!mt.ro)return{ok:0,why:'Включён режим «Только чтение»: этот инструмент MCP может менять данные, вызов запрещён.'};
    key='m:'+(mt.server||n);title=L('Вызвать инструмент MCP?');body=(mt.server||'MCP')+' → '+n+'\n\n'+JSON.stringify(a).slice(0,1200)}
   if(cfg.mode==='auto'||allowNet.has(key))return{ok:1};
   return askNet(key,title,body)}
  if(cfg.mode==='read')return{ok:0,why:'Включён режим «Только чтение»: изменять файлы и запускать команды нельзя. Предложи изменения текстом.'};
  const dng=kind==='run'&&typeof Term!=='undefined'&&Term.danger(String(a.command||''));
  /* В Termux команда, которая меняет или удаляет что-то вне папки проекта, спрашивается всегда: и в «Полный авто», и после «всегда». */
  const outside=kind==='run'&&!!envC&&envC.be==='termux'&&outsideMut(String(a.command||''));
  let need=1;
  /* «Полный авто» включён через подтверждение (autoConfirm): команды и правки выполняются сами, в том числе опасные и вне папки проекта. */
  if(cfg.mode==='auto')need=0;
  else if(outside)need=1;
  else if(cfg.mode==='edit')need=kind==='run'?!safeCmd(a.command):0;
  else if(kind==='run'&&safeCmd(a.command))need=0;
  else if(allow[kind]&&!dng)need=0;
  if(!need)return{ok:1};
  const body=kind==='run'?'$ '+a.command+(dng?'\n\nВНИМАНИЕ: команда выглядит опасной.':'')+(outside?'\n\nВНЕ ПАПКИ ПРОЕКТА: команда меняет файлы за пределами папки проекта.':''):(n==='edit_file'?a.path+'\n\n'+prev(a.old,a.new):n==='apply_patch'?patchPrev(a):a.path+'\n\n'+String(a.content||'').slice(0,1200)+(String(a.content||'').length>1200?'\n…':''));
  const line=(dng?L('Опасная команда. '):outside?L('Вне папки проекта. '):'')+(kind==='run'?'$ '+String(a.command||'').replace(/\s+/g,' ').slice(0,140):(a.path||short(n,a)));
  Native.sync('agentNotify','Агент ждёт разрешения',(kind==='run'?'$ '+a.command:a.path)||short(n,a));
  const v=await ASK(kind==='run'?L('Выполнить команду?'):(n==='edit_file'?L('Изменить файл?'):n==='apply_patch'?L('Применить правки?'):L('Записать файл?')),body,line);
  if(v==='no')return{ok:0,why:'Пользователь отклонил это действие. Не повторяй его, предложи другой путь или спроси, что делать.'};
  if(v==='always'&&!dng&&!outside)allow[kind]=1;
  return{ok:1}}
 /* ---- Карточки шагов ---- */
 const short=(n,a)=>{const x=a.path||a.command||a.pattern||a.url||a.description||(Array.isArray(a.edits)?a.edits.length+' правок':'');return n+(x?' '+String(x).replace(/\s+/g,' ').slice(0,80):'')};
 /* Ход агента в ленте. Это только показ: шаги одной строкой, подряд идущие собираются в группу, код и вывод раскрываются по нажатию. История для модели (conv, role tool) не меняется. */
 const STL={run_command:'Запустил',read_file:'Прочитал',list_dir:'Открыл папку',search:'Искал',edit_file:'Изменил',write_file:'Записал',apply_patch:'Изменил файлы:',web_fetch:'Открыл сайт',task:'Подагент:'};
 const GLY={run:'…',ok:'✓',err:'✗',no:'⊘'};
 const shState=new WeakMap(),grState=new WeakMap(),shFull=new WeakSet();
 const ruSteps=n=>{const k=n%100,j=n%10;return j===1&&k!==11?'шаг':(j>=2&&j<=4&&(k<12||k>14))?'шага':'шагов'};
 const stepLbl=s=>{const h=String(s.h||''),w=STL[s.n];if(!w||h.indexOf(s.n)!==0)return h;return (L(w)+' '+h.slice(s.n.length).trim()).trim()};
 const diffCount=t=>{let a=0,b=0;String(t||'').split('\n').forEach(l=>{if(/^\+ /.test(l))a++;else if(/^− /.test(l))b++});return a||b?' (+'+a+' −'+b+')':''};
 const stepBody=s=>{
  const full=(s.d||'')+(s.o?(s.d?'\n\n':'')+s.o:'');
  if(!full.trim())return null;
  const LN=20,lines=full.split('\n'),wrap=document.createElement('div');
  const p=document.createElement('pre');wrap.append(p);
  const show=all=>{p.textContent=(all||lines.length<=LN)?full:lines.slice(0,LN).join('\n')};
  show(shFull.has(s));
  if(lines.length>LN&&!shFull.has(s)){const b=document.createElement('button');b.className='cdmore';b.textContent=L('показать всё')+' ('+lines.length+')';b.onclick=e=>{e.preventDefault();e.stopPropagation();shFull.add(s);show(true);b.remove()};wrap.append(b)}
  return wrap};
 const rowEl=s=>{
  const d=document.createElement('details');d.className='cds '+(s.st||'');
  const u=document.createElement('summary');
  const t=document.createElement('span');t.className='cdt1';t.textContent=stepLbl(s)+(s.n==='edit_file'?diffCount(s.d):'');
  const g=document.createElement('span');g.className='cdg1';g.textContent=GLY[s.st]||'';
  u.append(t,g);d.append(u);
  const b=stepBody(s);if(b)d.append(b);
  if(s.img){const im=document.createElement('img');im.className='shotimg';im.src=s.img;im.alt=L('Снимок');d.append(im)}
  d.open=shState.has(s)?shState.get(s):(!!s.img||cfg.view===0);
  d.addEventListener('toggle',()=>shState.set(s,d.open));
  return d};
 const sayEl=s=>{const p=document.createElement('div');p.className='cdsay';p.textContent=String(s.t);return p};
 const grpEl=items=>{
  const tools=items.filter(s=>s.k==='tool'),key=tools[0];
  const run=tools.some(s=>s.st==='run'),bad=tools.filter(s=>s.st==='err').length,ref=tools.filter(s=>s.st==='no').length,n=tools.length;
  const d=document.createElement('details');d.className='cdgrp'+(run?' run':'');
  d.open=grState.has(key)?grState.get(key):cfg.view===0;
  d.addEventListener('toggle',()=>grState.set(key,d.open));
  const u=document.createElement('summary');
  u.textContent=(run?L('Выполняется')+'… ':L('Выполнено')+' ')+n+' '+L(ruSteps(n))+(bad?' · '+L('ошибок')+': '+bad:'')+(ref?' · '+L('отклонено')+': '+ref:'');
  d.append(u);
  const body=document.createElement('div');body.className='cdgb';
  items.forEach(s=>body.append(s.k==='say'?sayEl(s):rowEl(s)));
  d.append(body);return d};
 /* Подряд идущие шаги — одна группа. Скриншот и отметка контрольной точки стоят отдельно. Одиночный шаг без пояснений — просто строка. */
 const feed=list=>{
  const out=[];let cur=null;
  list.forEach(s=>{
   if(s.img||(s.k==='tool'&&s.n==='checkpoint')){cur=null;out.push({one:s});return}
   if(!cur){cur={items:[]};out.push(cur)}
   cur.items.push(s)});
  const f=document.createDocumentFragment();
  out.forEach(x=>{
   if(x.one){f.append(rowEl(x.one));return}
   const tools=x.items.filter(s=>s.k==='tool');
   if(!tools.length)x.items.forEach(s=>f.append(sayEl(s)));
   else if(tools.length===1&&!x.items.some(s=>s.k==='say'))f.append(rowEl(tools[0]));
   else f.append(grpEl(x.items))});
  return f};
 const cardsFor=(d,m)=>{let c=$('.cdc',d);if(!c){c=document.createElement('div');c.className='cdc';const bd=$('.bd',d);d.insertBefore(c,bd)}c.innerHTML='';if(m.plan&&m.plan.length){const pl=document.createElement('div');pl.className='cdpl';m.plan.forEach(x=>{const r=document.createElement('div');r.className='cdpi '+x.s;r.textContent=({done:'☑ ',doing:'▶ ',pending:'☐ '}[x.s]||'☐ ')+x.t;pl.append(r)});c.append(pl)}c.append(feed(m.ag||[]));return c};
 i18nAdd({"Выполняется":"Running","Выполнено":"Done","шаг":"step","шага":"steps","шагов":"steps","ошибок":"errors","отклонено":"refused","показать всё":"show all","Запустил":"Ran","Прочитал":"Read","Открыл папку":"Listed folder","Искал":"Searched","Изменил":"Edited","Записал":"Wrote","Изменил файлы:":"Edited files:","Открыл сайт":"Opened site","Подагент:":"Subagent:","Снимок":"Screenshot","Подробнее":"Details","Отказать":"Deny","Разрешить всегда для этого типа":"Always allow this type","Опасная команда. ":"Dangerous command. ","Вне папки проекта. ":"Outside the project folder. ","Показ шагов агента":"Agent step view","Кратко":"Brief","Подробно":"Detailed","Шаги агента показываются одной строкой, подробности открываются по нажатию. «Подробно»: все шаги и результаты сразу раскрыты.":"Agent steps show as one line each; details open on tap. \"Detailed\": all steps and results are expanded."});
 const colorDiff=(pre,t)=>{pre.textContent='';String(t).split('\n').forEach(l=>{const r=document.createElement('div');r.textContent=l||' ';if(/^\+(?!\+\+)/.test(l))r.className='dp';else if(/^-(?!--)/.test(l))r.className='dm';else if(/^@@/.test(l))r.className='dh';pre.append(r)})};
 /* Кнопки под ответом агента: «Изменения» и откат (по контрольной точке git или по снимкам файлов этого запуска). */
 function actions(d,m,mine){
  const old=$('.cda',d);if(old)old.remove();
  if(!m.cp&&!(mine&&mine.size))return;
  const w=document.createElement('div');w.className='cda';
  const btn=(t,fn)=>{const b=el('<button class="more-old"></button>');b.textContent=t;b.onclick=fn;w.append(b);return b};
  if(m.cp){
   btn(L('Изменения'),async()=>{const s=sheet('<h2></h2><pre class="cdp cdd"></pre><button class="btn ghost" data-x style="width:100%;margin-top:10px"></button>');$('h2',s).textContent=L('Изменения агента');$('[data-x]',s).textContent=L('Закрыть');$('[data-x]',s).onclick=()=>s.close();const pre=$('.cdd',s);pre.textContent=L('Загружаю…');try{const t=await withWd(m.wd,()=>changesCp(m.cp.h,m.cp.dir,1));colorDiff(pre,t||L('Изменений нет'))}catch(e){pre.textContent=e.message}});
   btn(L('Откатить к точке')+' '+m.cp.h.slice(0,7),()=>ask(L('Откатить к точке?'),L('Файлы проекта вернутся к состоянию до этого запуска агента, новые файлы удалятся. Ваши правки после запуска тоже пропадут.'),L('Откатить'),async()=>{try{await withWd(m.wd,()=>restoreCp(m.cp.h,m.cp.dir));toast(L('Правки откатаны'))}catch(e){toast(e.message)}}));
  }else{
   const keep=new Map(mine);btn(L('Откатить правки')+' ('+keep.size+')',()=>ask(L('Откатить правки?'),L('Файлы вернутся к состоянию до этого запуска агента.'),L('Откатить'),async()=>{w.remove();await withWd(m.wd,async()=>{for(const[f,o]of keep){try{if(o===null)await sh('rm -f '+sq(f),{timeout:20});else await writeRaw(f,o)}catch(e){}}});toast(L('Правки откатаны'))}))}
  d.append(w)}

 Hooks.on('msg:render',(d,m)=>{if(m&&((m.ag&&m.ag.length)||(m.plan&&m.plan.length)))cardsFor(d,m);if(m&&m.cp&&!$('.cda',d))actions(d,m)});
 /* ---- Основной цикл ---- */
 async function respond(msgs,box,tag){
  const p=actProv(),anth=/anthropic\.com/.test(p.url);
  if(typeof Vision!=='undefined'&&(await Vision.prepare(msgs,p))===false){window.GEN=null;if(Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd();return}
  const m={r:'a',t:'',ag:[]};msgs.push(m);const d=msgEl(m,1);box.append(d);const bd=$('.bd',d);bd.innerHTML='<span class="typing"><i></i><i></i><i></i></span>';scr(box);
  const redraw=()=>{cardsFor(d,m);scl(box)};
  const add=s=>{m.ag.push(s);redraw();Hooks.run('chat:progress',m);return s};
  const fail=(txt)=>{m.err=1;m.t=bd.textContent=txt;try{Log.add('chat',txt)}catch(e){}};
  if(!Native.on){fail('Агент работает только в приложении на телефоне.');return}
  snaps=new Map();allow.edit=0;allow.run=0;
  stopped=0;allowNet.clear();askTail=Promise.resolve();
   /* Ход с архивом: сначала корень агента — папка архива в песочнице. При «Архив: Termux» копия переносится в Termux (ниже) и становится корнем. */
   const zf=zipFolder(msgs),keepDir=cfg.dir,keepEnv=cfg.env;if(zf){cfg.dir=zf;cfg.env='sandbox';envC=null}
  window.GEN={stopped:0,stop(){stopped=1;this.stopped=1;live.forEach(h=>Native.cancel(h.id));zipIds.forEach(id=>Native.cancel(id));if(curCmd)Native.cancel(curCmd);if(sheetNow)sheetNow.fin('no')}};
  if(Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd();
  Native.sync('agentKeep',true);
  try{
   if(zf&&cfg.zip==='termux'){const zs=add({k:'tool',n:'zip',h:'Архив: копия в Termux',st:'run',d:'',o:''});const tp=await zipToTermux(zf,(t,ok)=>{zs.o=t;zs.st=ok===undefined?'run':ok?'ok':'no';redraw()});if(tp){cfg.dir=tp;cfg.env='termux';envC=null;zipTx=1}}
   if(stopped)throw new Error('остановлено пользователем');
   await env();
   if(zf&&cfg.env==='termux'&&envC.be!=='termux'){cfg.dir=zf;cfg.env='sandbox';envC=null;await env()}
   if(envC.why)add({k:'tool',n:'termux',h:'Termux не используется: работаю в песочнице',st:'no',d:'',o:envC.why});
   if(zf)m.wd={dir:cfg.dir,be:envC.be};
   run={m,redraw};let cpH=null;
   try{if(navigator.getBattery){const bt=await navigator.getBattery();if(bt&&!bt.charging&&bt.level<.15&&!window.__cdBat){window.__cdBat=1;toast(L('Батарея ниже 15%: долгий прогон агента может не завершиться'))}}}catch(e){}
   if(/есть: git/.test(envC.info||''))try{cpH=await checkpoint()}catch(e){}
   const last=msgs.filter(x=>x.r==='u').pop();
   pendImg.length=0;
   const hasAg=x=>!!(x.ag&&x.ag.some(s=>s.k==='tool'));
   const vis=(typeof Ctx!=='undefined'?Ctx.view(msgs):msgs).filter(x=>x!==m&&(!x.err||hasAg(x))&&(x.t||hasAg(x)));
   const dgSet=new Set(vis.filter(x=>x.r!=='u'&&hasAg(x)).slice(-2));
   const base=vis.map(x=>x.r==='u'?{role:'user',content:toContent(x,anth,'')}:{role:'assistant',content:(x.stopped?'(ход остановлен пользователем: точка сохранения, файлы не откатывались. Журнал шагов ниже.)':(x.t||'(запуск был прерван, итогового ответа нет)'))+((dgSet.has(x)||x.stopped)?digest(x):'')});
   const px=await probeCtx(),skList=px.skills;
   let skPre='';
   const sm=/^\/([A-Za-z0-9_-]{1,32})(?:\s|$)/.exec(String(last&&(last.q||last.t)||'').trim());
   if(sm&&skList.some(x=>x.n===sm[1])){const sk=await getSkill(sm[1]);if(sk){skPre='[НАВЫК /'+sm[1]+'. Выполни задание навыка, учитывая то, что пользователь написал после имени]\n'+sk+'\n[конец навыка]\n\n';add({k:'tool',n:'skill',h:'Навык /'+sm[1],st:'ok',d:'',o:''})}}
   if(skPre){for(let i=base.length-1;i>=0;i--)if(base[i].role==='user'){const c=base[i].content;if(typeof c==='string')base[i].content=skPre+c;else{const lb=c[c.length-1];if(lb&&lb.type==='text')lb.text=skPre+lb.text}break}}
   const conv=base.slice();
   let ins='';
   if(cfg.instr!==0&&px.ins){const t=px.ins.t,f=px.ins.f;
    ins='\n\n[ИНСТРУКЦИИ ПРОЕКТА из '+f+'. Их написал владелец проекта. ОБЯЗАТЕЛЬНЫ к выполнению в каждом ответе, включая требования к форме итога, пока они не противоречат прямой просьбе пользователя или правилам безопасности]\n'+trunc(t.trim(),12000)+'\n[конец инструкций проекта]';
    add({k:'tool',n:'instructions',h:'Инструкции проекта: '+f,st:'ok',d:'',o:t.length+' знаков добавлено в контекст'})}
   for(const x of ext){if(x.ready){try{const er=await x.ready();(er||[]).forEach(e=>add({k:'tool',n:'mcp',h:'MCP «'+e.name+'»: недоступен',st:'err',d:'',o:e.msg}))}catch(e){}}}
   let hk=[];
   try{const ht=px.hooks;if(ht&&ht.trim()){const ph=parseHooks(ht);
    if(ph.err)add({k:'tool',n:'hooks',h:'Хуки проекта: ошибка',st:'err',d:'',o:ph.err});
    else if(ph.hooks.length){
     if(cfg.hooks===1){hk=ph.hooks;add({k:'tool',n:'hooks',h:'Хуки проекта: '+hk.length,st:'ok',d:hk.map(h=>h.event+(h.match?' '+h.match:'')+' → '+(h.block?'запрет':h.run)).join('\n'),o:'включены'})}
     else add({k:'tool',n:'hooks',h:'Найдены хуки проекта: '+ph.hooks.length+' (выключены)',st:'no',d:'',o:'Хуки запускают команды без вопросов. Включите «Хуки проекта» в настройках агента, только для своих проектов.'})}}}catch(e){}
   const hookBefore=async cmd=>{for(const h of hk){if(h.event!=='before_command'||(h.match&&!gmatch(h.match,cmd,1)))continue;
     if(h.block)return 'Запрещено хуком проекта'+(h.message?': '+h.message:'.');
     const r=await runHook(h,'');if(r.code!==0)return 'Хук before_command не пропустил команду (код '+r.code+')'+(r.out?':\n'+r.out:'')}return ''};
   const hookAfter=async files=>{let t='',bad=0;for(const f of files)for(const h of hk){if(h.event!=='after_edit'||!h.run||(h.match&&!gmatch(h.match,f)))continue;
     const r=await runHook(h,f);if(r.code!==0)bad=1;t+='\n[хук after_edit «'+h.run.slice(0,60)+'» для '+f+': '+(r.code===0?'ок':'код '+r.code)+']'+(r.out?'\n'+r.out:'')}return{t,bad}};
   const hookFinish=async()=>{let t='';for(const h of hk){if(h.event!=='on_finish'||!h.run)continue;const r=await runHook(h,'');
     add({k:'tool',n:'hook',h:'Хук on_finish: '+h.run.slice(0,50),st:r.code===0?'ok':'err',d:'',o:r.out});if(r.code!==0)t+='\n$ '+h.run+' → код '+r.code+'\n'+r.out}return t};
   const prevStop=(()=>{const a=[...msgs].reverse().find(x=>x&&x.r==='a'&&x!==m);return !!(a&&a.stopped)})();
   const sys=sysPrompt()+sysAgent()+(typeof Tools!=='undefined'?Tools.thinkRule:'')+(prevStop?CONT_NOTE:'')+(typeof sysExtra==='function'?sysExtra(msgs):'')+'\n\n[НАВЫКИ] Доступны навыки (пользователь вызывает командой /имя, ты можешь загрузить инструментом skill): '+skList.map(x=>x.n+' — '+x.d).join('; ')+'.'+ins+langRule(last&&(last.q||last.t));
   netNote=t=>{bd.textContent=t;scl(box)};
   const turn=async tools=>{bd.textContent='';const tk=d._tk||(d._tk={});let seen=0;thinkTo=t=>{if(typeof Tools!=='undefined')Tools.thought(d,tk,t)};
    try{return await llm(p,anth,sys,conv,tools?allTools():null,t=>{if(!seen){seen=1;if(typeof Tools!=='undefined')Tools.thoughtDone(d)}bd.textContent=t;scl(box)})}
    finally{thinkTo=null;if(typeof Tools!=='undefined')Tools.thoughtDone(d)}};
   /* Подагент: свой контекст, только чтение (list_dir, read_file, search, web_fetch), возвращает отчёт. */
   const SUBT=['list_dir','read_file','search','web_fetch'];
   const runSub=async(a,st)=>{
    if(!a.prompt||typeof a.prompt!=='string')throw new Error('нужен аргумент «prompt»');
    const tl=TOOLS.filter(t=>SUBT.includes(t.name));
    const ssys='[ПОДАГЕНТ-ИССЛЕДОВАТЕЛЬ]\nТы подагент в приложении Kairema. Главный агент дал тебе одно задание. Ты можешь только читать: list_dir, read_file, search, web_fetch. Ничего не правь и не запускай. Изучи нужное и верни подробный, но сжатый отчёт: факты, пути файлов с номерами строк, короткие цитаты кода только когда они нужны. Не выдумывай: чего не нашёл, о том так и скажи. Отвечай на языке задания.\nСреда: '+(envC?envC.info:'')+'. Папка проекта: '+cfg.dir+'.'+ins+langRule(a.prompt);
    const sc=[{role:'user',content:String(a.prompt).slice(0,8000)}];
    const lim=Math.min(20,Math.max(5,Math.round(cfg.steps/3)));let n=0,fin='';
    const log=l=>{st.d=(st.d?st.d+'\n':'')+l;redraw()};
    for(;;){
     if(stopped)break;
     const last=n>=lim;
     const r=await llm(p,anth,ssys,sc,last?null:tl,null);
     if(stopped)break;
     if(!r.calls.length||last){fin=r.text;break}
     sc.push({role:'assistant',text:r.text,calls:r.calls});
     const res=[];
     for(const c of r.calls){
      if(stopped)break;
      const x=pj(c.args);let out,err=0;
      if(!x||!SUBT.includes(c.name)){out='Подагенту недоступно: '+c.name+'. Доступно только чтение.';err=1}
      else{log('→ '+short(c.name,x));try{const pm=await permit(c.name,x);if(!pm.ok){out=pm.why;err=1}else out=await exTool(c.name,x)}catch(e){out='Ошибка: '+e.message;err=1}}
      res.push({id:c.id,name:c.name,content:out,err})}
     if(stopped)break;
     sc.push({role:'tool',results:res});n++;
     if(toolChars(sc)>50000)shrink(sc,4,400);
     if(n>=lim)sc.push({role:'user',content:'Лимит шагов исчерпан. Без новых вызовов инструментов верни отчёт по тому, что нашёл.'})}
    return String(fin||'').trim()?'[отчёт подагента «'+String(a.description||'').slice(0,60)+'», шагов: '+n+']\n'+trunc(String(fin).trim(),8000):'(подагент не вернул отчёта)'};
   /* «Полный авто» не останавливает работу раньше времени: лимит шагов не ниже 300. В остальных режимах действует выбранный лимит. */
   const effSteps=cfg.mode==='auto'?Math.max(cfg.steps,300):cfg.steps;
   let step=0,final='',nudged=0,force=0,hkTry=0,cmdNudge=0;const rep=new Map();
   for(;;){
    if(stopped)break;
    let r;
    try{r=await turn(!force)}
    catch(e){
     if(stopped)break;
     if(/слишком большой/.test(String(e.message))&&!r&&!m._shr){m._shr=1;shrink(conv,3,200);continue}
     const hint=/400|tool|function/i.test(e.message)?' Возможно, эта модель или провайдер не поддерживает вызов инструментов: выберите другую модель.':'';
     throw new Error(e.message+hint)}
    if(stopped)break;
    if(!r.calls.length){
     if(!r.text.trim()&&step>0&&!nudged){nudged=1;conv.push({role:'user',content:'Подведи итог: что изменено, что проверено и с каким результатом, что осталось.'});continue}
     if(/```\s*(sh|bash|shell|zsh|console|terminal)\b/i.test(r.text)&&cmdNudge<2&&!r.cut){cmdNudge++;conv.push({role:'assistant',text:r.text});conv.push({role:'user',content:'Не пиши команды блоками кода: пользователь их не копирует. Выполняй команду вызовом инструмента run_command, он сам спросит разрешение. Если команда не нужна, продолжай работу без неё.'});continue}
     if(hk.length&&hkTry<2&&!r.cut){const hf=await hookFinish();if(hf){hkTry++;conv.push({role:'assistant',text:r.text||'(готово)'});conv.push({role:'user',content:'Хук проекта on_finish сообщил о проблеме. Исправь и закончи снова.'+hf});continue}}
     final=r.text;if(r.cut)m.cut=1;break}
    if(r.text.trim())add({k:'say',t:r.text.trim()});bd.innerHTML='<span class="typing"><i></i><i></i><i></i></span>';
    conv.push({role:'assistant',text:r.text,calls:r.calls});
    const doCall=async c=>{
     const a=pj(c.args),st={k:'tool',n:c.name,h:short(c.name,a||{}),st:'run',d:'',o:''};
     if(c.name==='edit_file'&&a)st.d=prev(a.old||'',a.new||'');else if(c.name==='apply_patch'&&a)st.d=patchPrev(a);else if(c.name==='write_file'&&a)st.d=String(a.content||'').slice(0,600);else if(c.name==='run_command'&&a)st.d='$ '+a.command;else if(c.name==='task'&&a)st.d=String(a.prompt||'').slice(0,500);
     add(st);
     let res,err=0;
     if(!a){res='Аргументы не разобраны: невалидный JSON. Вызови инструмент заново с корректными аргументами.';err=1;st.st='err'}
     else{
      const key=c.name+'|'+c.args,seen=(rep.get(key)||0)+1;rep.set(key,seen);
      try{
       const hb=(hk.length&&c.name==='run_command')?await hookBefore(String(a.command||'')):'';
       const pm=hb?{ok:0,why:hb}:(c.name==='task'?{ok:1}:await permit(c.name,a));
       if(!pm.ok){res=pm.why;err=1;st.st='no'}
       else if(c.name==='task'){res=await runSub(a,st);st.st='ok'}
       else{res=await exTool(c.name,a);st.st=/\[код выхода: (?!0\])/.test(res)&&c.name==='run_command'?'err':'ok';
        if(hk.length&&['edit_file','write_file','apply_patch'].includes(c.name)){const fl=c.name==='apply_patch'?[...new Set((a.edits||[]).map(e=>e&&e.path).filter(Boolean))]:[a.path];const ha=await hookAfter(fl);res+=ha.t;if(ha.bad)st.st='err'}}
      }catch(e){res='Ошибка: '+e.message;err=1;st.st='err'}
      if(seen>=3)res+='\n[Ты уже '+seen+' раза вызвал это же действие с теми же аргументами. Смени подход или остановись и объясни, что мешает.]';
      if(seen>=5)force=1}
     st.o=trunc(res,1500);if(lastShot){st.img=lastShot;lastShot=null}redraw();
     return{id:c.id,name:c.name,content:res,err:err||st.st==='err'?1:0}};
    let results=[];
    if(r.calls.length>1&&r.calls.every(c=>c.name==='task'))results=await Promise.all(r.calls.map(doCall));
    else for(const c of r.calls){if(stopped)break;results.push(await doCall(c))}
    if(stopped)break;
    conv.push({role:'tool',results});
    if(pendImg.length)conv[conv.length-1].imgs=pendImg.splice(0);
    step++;
    if(toolChars(conv)>60000)shrink(conv,6,400);
    if(force||step>=effSteps){conv.push({role:'user',content:'Лимит шагов исчерпан или действия зациклились. Без новых вызовов инструментов кратко скажи, что сделано, что проверено и что осталось.'});const f=await turn(0);final=f.text||'';break}
   }
   if(stopped){m.stopped=1;final=final||'Остановлено.'}
   m.t=final||'(агент закончил без текста)';
   mdRender(bd,m.t,m);
   if(cpH)m.cp={h:cpH,dir:cfg.dir};
   actions(d,m,snaps.size?new Map(snaps):null);
   if(!m.stopped)Hooks.run('chat:answer',m,bd);
  }catch(e){
   if(stopped){m.stopped=1;m.t=m.t||'Остановлено.';mdRender(bd,m.t,m)}
   else fail('Агент остановился: '+e.message+(NETRE.test(String(e.message))?'\n\nКогда появится связь, напишите «продолжай»: агент продолжит с того места, где остановился.':''))
  }finally{if(m.stopped)add({k:'tool',n:'checkpoint',h:'Точка сохранения: остановлено на шаге '+(m.ag||[]).filter(s=>s.k==='tool').length,st:'ok',d:'',o:'Работа не откатывалась. Напишите «продолжай», и агент продолжит с этого места.'});m.live=0;Hooks.run('chat:live-done',m);netNote=null;run=null;zipTx=0;if(zf){cfg.dir=keepDir;cfg.env=keepEnv;envC=null}Native.sync('agentNotify','Kairema',m.stopped?'Агент остановлен':(m.err?'Агент остановился с ошибкой':'Агент закончил: '+String(m.t||'').slice(0,120)));Native.sync('agentKeep',false);window.GEN=null;if(Chat.cmp&&Chat.cmp.upd)Chat.cmp.upd()}
 }
 /* ---- Интерфейс: кнопка в композере и окно настроек ---- */
 const fold=()=>(cfg.dir||'kairema-work');
 let barAnim=0;
 function bar(v){
  const cmp=Chat&&Chat.cmp;if(!cmp)return;
  const anim=barAnim;barAnim=0;
  /* Чат был прокручен к последнему сообщению: полоска агента меняет высоту ленты, остаёмся внизу. */
  const mb=$('.msgs',v),near=!!mb&&mb.scrollHeight-mb.scrollTop-mb.clientHeight<40,keep=()=>{if(near&&mb.isConnected&&mb._stk!==false)jump(mb)};
  const old=$('.cdb',v);if(old){if(anim&&!cfg.on&&!old.classList.contains('out')){old.classList.add('out');setTimeout(()=>{old.remove();keep()},240)}else old.remove()}
  let b=$('[data-coder]',cmp);
  if(!b){const tb=$('[data-tb]',cmp);if(!tb)return;b=el('<button class="cb cdt" data-coder aria-label="Агент-программист" title="Агент-программист"><svg class="i" viewBox="0 0 24 24"><path d="M12 3v3M7 9h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z"/><path d="M9.5 14h.01M14.5 14h.01M3 13v3M21 13v3"/></svg></button>');tb.before(b);b.onclick=()=>{cfg.on=cfg.on?0:1;save();barAnim=1;b.classList.remove('bump');void b.offsetWidth;b.classList.add('bump');if(cfg.on&&!localStorage.getItem('kairema.coder.seen')){try{localStorage.setItem('kairema.coder.seen','1')}catch(e){}panel()}bar(v)}}
  b.classList.toggle('on',!!cfg.on);b.setAttribute('aria-pressed',cfg.on?'true':'false');
  if(cfg.on){const x=el('<button class="cdb"><span class="cdbt"></span></button>');x.firstChild.textContent=L('Агент')+' · '+L(MODES[cfg.mode][0])+' · '+fold();if(anim)x.classList.add('in');x.onclick=journal;cmp.before(x)}keep();/* полоска доводит высоту ленты ещё несколько кадров: следим за ней недолго */if(near&&mb&&window.ResizeObserver){const ro=new ResizeObserver(keep);ro.observe(mb);setTimeout(()=>ro.disconnect(),1200)}}
 /* Выбор папки проекта: обзор каталогов в Termux или песочнице. */
async function pickDir(done){
  const s=sheet('<h2></h2><div class="cdwd" data-w></div><div class="cdls" data-l></div><div class="two" style="margin-top:10px"><button class="btn ghost" data-x></button><button class="btn" data-ok></button></div>');
  $('h2',s).textContent=L('Папка проекта');$('[data-x]',s).textContent=L('Отмена');$('[data-ok]',s).textContent=L('Выбрать эту папку');
  /* В Termux путь хранится относительно $HOME (0.52.1): абсолютный путь Termux или приложения в команды не попадает. */
  let cur=null,tb=false;const wd=$('[data-w]',s),ls=$('[data-l]',s);
  const up=c=>{const i=c.lastIndexOf('/');return i<=0?(tb?'':'/'):c.slice(0,i)};
  const go=async p=>{ls.textContent=L('Загружаю…');try{await env();tb=!!(envC&&envC.be==='termux');
   const rp=tb?String(p||'').replace(/^\/+/,''):p;
   const cd=tb?('cd "$HOME"'+(rp?'/'+sq(rp):'')+' 2>/dev/null || cd "$HOME"; '):(rp?'cd '+sq(rp)+' 2>/dev/null || cd "$HOME" 2>/dev/null; ':'cd "$HOME" 2>/dev/null; ');
   const pwd=tb?'echo "__PWD__${PWD#"$HOME"}"':'echo "__PWD__$PWD"';
   const r=await shRaw(cd+pwd+'; ls -1Ap 2>/dev/null | grep "/$" | head -200',{timeout:30});const o=String(r.out||'').split('\n');const pw=o.find(x=>x.startsWith('__PWD__'));
   cur=pw?pw.slice(7).trim():'';if(tb)cur=cur.replace(/^\/+/,'').replace(/\/+$/,'');
   wd.textContent=tb?('~'+(cur?'/'+cur:'')):cur;ls.innerHTML='';
   const row=(t,fn)=>{const b=el('<button class="cdo"></button>');b.textContent=t;b.onclick=fn;ls.append(b)};
   if(cur&&cur!=='/')row('↑ ..',()=>go(up(cur)));
   o.filter(x=>x&&!x.startsWith('__PWD__')&&x.endsWith('/')&&x!=='./'&&x!=='../').forEach(x=>row(x,()=>go((cur==='/'?'':cur)+'/'+x.slice(0,-1))));
   if(!ls.children.length)ls.textContent=L('Папок нет')}catch(e){ls.textContent=e.message}};
  $('[data-x]',s).onclick=()=>s.close();$('[data-ok]',s).onclick=()=>{if(cur!==null&&(cur||tb)){cfg.dir=tb?(cur||'~'):cur;envC=null;save();done&&done(cfg.dir)}s.close()};
  go('')}

 /* 0.66.2: журнал агента. Тап по полоске агента: шаги последнего запуска и откат тем же кодом, что под ответом агента. */
 function lastRun(){
  const ms=(typeof Chx!=='undefined'&&Chx.cur&&Chx.cur.msgs)||[];
  for(let i=ms.length-1;i>=0;i--){const x=ms[i];if(x&&x.r==='a'&&x.ag&&x.ag.length)return x}
  return null};
 function journal(){
  const m=lastRun();
  const s=sheet('<h2></h2><p class="sub cdjsub" style="margin:6px 0 4px;font-size:13px;line-height:1.4"></p><div class="cdjl"></div><div class="cdjr"></div><div class="two cdjf"><button class="btn ghost" data-set></button><button class="btn ghost" data-x></button></div>');
  $('h2',s).textContent=L('Журнал агента');
  $('[data-x]',s).textContent=L('Закрыть');$('[data-x]',s).onclick=()=>s.close();
  $('[data-set]',s).textContent=L('Настройки агента');$('[data-set]',s).onclick=()=>{s.close();panel()};
  const sub=$('.cdjsub',s),list=$('.cdjl',s),rb=$('.cdjr',s);
  if(!m){sub.textContent=L('Агент ещё не запускался');rb.textContent=L('Откатывать нечего');return}
  sub.textContent=L('Шаги последнего запуска')+': '+m.ag.length;
  m.ag.forEach((x,i)=>{const r=document.createElement('div');r.className='cdjs';r.textContent=(i+1)+'. '+(x.h||x.n||'')+(x.st?' · '+(stLbl[x.st]||x.st):'');list.append(r)});
  const mine=snaps.size?new Map(snaps):null;
  if(!m.cp&&!(mine&&mine.size)){rb.textContent=L('Откатывать нечего');return}
  actions(rb,m,mine)};
 function panel(){
  const s=sheet('<h2></h2><p class="sub" style="margin:6px 0 4px;font-size:13px;line-height:1.4"></p><div class="cdbody"></div>');
  $('h2',s).textContent=L('Агент-программист');
  $('.sub',s).textContent=L('Модель сама читает файлы, правит код и запускает команды, пока задача не будет решена. Нужна модель, которая умеет вызывать инструменты.');
  const body=$('.cdbody',s);
  const part=(title,hint)=>{const w=el('<div class="cdp2"><label class="cdl"></label><div class="cdhint"></div></div>');$('.cdl',w).textContent=L(title);$('.cdhint',w).textContent=L(hint);body.append(w);return w};
  const seg=(box,opts,get,set)=>{const r=()=>{box.innerHTML='';opts.forEach(([v,t])=>{const b=el('<button class="cdg"></button>');b.textContent=t;b.classList.toggle('on',get()===v);b.onclick=()=>{set(v);save();r()};box.append(b)})};r()};
  const mk=(w,html)=>{const x=el(html);w.append(x);return x};
  /* 1. Режим */
  const w1=part('Что агенту можно делать сам','Выберите, насколько самостоятельно он работает. «Полный авто» выполняет всё сам, включая опасные команды, и включается только после подтверждения.');
  const autoConfirm=ok=>{const s=sheet('<h2></h2><p class="cdq"></p><ul class="cdl"></ul><div class="two" style="margin-top:12px"><button class="btn ghost" data-n></button><button class="btn" data-y></button></div>');
   $('h2',s).textContent=L('Включить «Полный авто»?');
   $('.cdq',s).textContent=L('Агент будет сам выполнять всё, без вопросов:');
   $('.cdl',s).innerHTML=[L('Команды, в том числе опасные (rm -r, sudo, удаление, установка) и вне папки проекта.'),L('Правки файлов сами, без показа и подтверждения.'),L('Работа до конца задачи (не больше 300 шагов). Остановить можно кнопкой «Стоп».'),L('Откат только через точки сохранения git. Без них изменения необратимы.'),L('Хуки проекта (hooks.json) работают как раньше.')].map(x=>'<li>'+x+'</li>').join('');
   $('[data-n]',s).textContent=L('Отмена');$('[data-y]',s).textContent=L('Включить полный авто');
   $('[data-n]',s).onclick=()=>s.close();$('[data-y]',s).onclick=()=>{s.close();ok()}};
  const mm=mk(w1,'<div class="cdm"></div>'),rm=()=>{mm.innerHTML='';Object.keys(MODES).forEach(k=>{const b=el('<button class="cdo"><b></b><small></small></button>');$('b',b).textContent=L(MODES[k][0]);$('small',b).textContent=L(MODES[k][1]);b.classList.toggle('on',cfg.mode===k);b.onclick=()=>{if(k==='auto'&&cfg.mode!=='auto'){autoConfirm(()=>{cfg.mode='auto';save();rm()});return}cfg.mode=k;save();rm()};mm.append(b)})};rm();
  /* 2. Папка */
  const w2=part('Папка проекта','Рабочая папка агента: в ней он читает и правит файлы. Лежит внутри Termux или песочницы приложения.');
  const di=mk(w2,'<input class="cdi" data-d autocomplete="off" autocapitalize="off" spellcheck="false">');di.value=cfg.dir;di.onchange=()=>{const v=di.value.trim();cfg.dir=v&&!/\.\./.test(v)?v:'kairema-work';di.value=cfg.dir;envC=null;save()};
  const pd=mk(w2,'<button class="btn ghost" data-pd style="width:100%;margin-top:6px"></button>');pd.textContent=L('Выбрать папку…');pd.onclick=()=>pickDir(v=>{di.value=v});
  /* 3. Шаги */
  const w3=part('Лимит шагов за запрос','Шаг — одно действие агента: прочитать файл, править, запустить команду. Больше шагов — длиннее задача, но дольше и дороже.');
  seg(mk(w3,'<div class="cdr" data-s></div>'),[[20,'20'],[40,'40'],[80,'80'],[150,'150']],()=>cfg.steps,v=>cfg.steps=v);
  /* 4. Где команды */
  const w4=part('Где выполнять команды','Песочница встроена в приложение, но без git и python. Termux — полноценная оболочка, его нужно установить отдельно и разрешить доступ. «Авто» берёт Termux, если он готов, иначе песочницу.');
  seg(mk(w4,'<div class="cdr" data-e></div>'),[['auto',L('Авто')],['sandbox',L('Песочница')],['termux','Termux']],()=>cfg.env,v=>{cfg.env=v;envC=null});
  const ck=mk(w4,'<button class="btn ghost" data-ck style="width:100%;margin-top:6px"></button>');ck.textContent=L('Проверить, где работает');
  const inf=mk(w4,'<div class="cdi2" data-i></div>');inf.textContent=L('Нажмите «Проверить», чтобы увидеть, где сейчас выполняются команды.');
  ck.onclick=async()=>{inf.textContent=L('Проверяю…');try{const e=await env(1);inf.textContent=(e.be==='termux'?'Termux':L('Песочница'))+(e.info?': '+e.info:'')}catch(x){inf.textContent=x.message}};
  /* 4б. Архив из чата */
  const wz=part('Архив: песочница / Termux','Что делать с zip, прикреплённым к чату. «Песочница»: архив остаётся в приложении (без git и python). «Termux»: проект копируется в $HOME/kairema-work, и агент работает там (есть git и python). Если Termux недоступен, агент вернётся в песочницу и скажет почему. Проекты больше 12 МБ в Termux не копируются.');
  seg(mk(wz,'<div class="cdr" data-z></div>'),[['sandbox',L('Песочница')],['termux','Termux']],()=>cfg.zip==='termux'?'termux':'sandbox',v=>{cfg.zip=v});
  /* 4в. Показ шагов */
  const wv=part('Показ шагов агента','Шаги агента показываются одной строкой, подробности открываются по нажатию. «Подробно»: все шаги и результаты сразу раскрыты.');
  seg(mk(wv,'<div class="cdr" data-v></div>'),[[1,L('Кратко')],[0,L('Подробно')]],()=>cfg.view===0?0:1,v=>cfg.view=v);
  /* 5. Инструкции */
  const w5=part('Читать правила проекта','Если в папке есть файл KAIREMA.md, AGENTS.md или CLAUDE.md, агент прочитает его перед работой как правила проекта (стиль, как запускать тесты).');
  seg(mk(w5,'<div class="cdr" data-n></div>'),[[1,L('Да')],[0,L('Нет')]],()=>cfg.instr===0?0:1,v=>cfg.instr=v);
  /* 6. Хуки */
  const w6=part('Автозапуск ваших команд (хуки)','Команды из файла .kairema/hooks.json запускаются сами, например проверка после каждой правки. Они идут без вопросов, поэтому включайте только для своих проектов.');
  seg(mk(w6,'<div class="cdr" data-h></div>'),[[0,L('Выкл')],[1,L('Вкл')]],()=>cfg.hooks===1?1:0,v=>cfg.hooks=v);
  /* 7. MCP */
  const w7=part('Внешние инструменты (MCP)','MCP подключает к агенту сторонние сервисы по ссылке: например, базу знаний, трекер задач или поиск. Нужно только если у вас есть такой сервер; иначе пропустите.');
  const mb=mk(w7,'<button class="btn ghost" data-mcp style="width:100%"></button>');if(typeof Mcp!=='undefined'){mb.textContent=L('MCP-серверы…')+(Mcp.count()?' ('+Mcp.count()+')':'');mb.onclick=()=>Mcp.panel()}else w7.remove();
  const gb=mk(w7,'<button class="btn ghost" data-gh style="width:100%;margin-top:8px"></button>');if(typeof GitHub!=='undefined'){gb.textContent=L('GitHub: репозитории…');gb.onclick=()=>GitHub.panel()}else gb.remove();
  /* кнопки */
  const ok=el('<button class="btn" data-ok style="width:100%;margin-top:14px"></button>');ok.textContent=cfg.on?L('Готово'):L('Включить агента');
  ok.onclick=()=>{const was=cfg.on;cfg.on=1;save();s.close();barAnim=was?0:1;bar($('#v-api'))};
  const off=el('<button class="btn ghost" data-off style="width:100%;margin-top:8px"></button>');off.textContent=L('Выключить агента');if(!cfg.on)off.style.display='none';
  off.onclick=()=>{cfg.on=0;save();s.close();barAnim=1;bar($('#v-api'))};
  body.after(ok);ok.after(off)}
 i18nAdd({"Архив: песочница / Termux":"Archive: sandbox / Termux","Что делать с zip, прикреплённым к чату. «Песочница»: архив остаётся в приложении (без git и python). «Termux»: проект копируется в $HOME/kairema-work, и агент работает там (есть git и python). Если Termux недоступен, агент вернётся в песочницу и скажет почему. Проекты больше 12 МБ в Termux не копируются.":"What to do with a zip attached to the chat. \"Sandbox\": the archive stays in the app (no git or python). \"Termux\": the project is copied to $HOME/kairema-work and the agent works there (git and python available). If Termux is unavailable, the agent falls back to the sandbox and says why. Projects over 12 MB are not copied to Termux."});
Hooks.on('chat:rendered',v=>bar(v));
 Hooks.on('settings:rendered',v=>{
  const ab=$('[data-go="about"]',v);if(!ab||$('[data-coder-s]',v))return;
  const r=el('<button class="sr" data-coder-s><span class="si c">'+ic('term')+'</span><span class="m"><b></b><small></small></span>'+ic('chevR')+'</button>');
  $('b',r).textContent=L('Агент-программист');$('small',r).textContent=L('Модель сама правит код и запускает проверки (Termux или песочница)');
  r.onclick=panel;ab.before(r)});
 i18nAdd({"Что агенту можно делать сам":"What the agent may do on its own","Выберите, насколько самостоятельно он работает. «Полный авто» выполняет всё сам, включая опасные команды, и включается только после подтверждения.":"Choose how independently it works. Full auto runs everything itself, including dangerous commands, and turns on only after confirmation.","Рабочая папка агента: в ней он читает и правит файлы. Лежит внутри Termux или песочницы приложения.":"The agent's working folder: it reads and edits files here. Lives inside Termux or the app sandbox.","Шаг — одно действие агента: прочитать файл, править, запустить команду. Больше шагов — длиннее задача, но дольше и дороже.":"A step is one action: read a file, edit, run a command. More steps handle longer tasks but cost more time and money.","Песочница встроена в приложение, но без git и python. Termux — полноценная оболочка, его нужно установить отдельно и разрешить доступ. «Авто» берёт Termux, если он готов, иначе песочницу.":"The sandbox is built in but has no git or python. Termux is a full shell: install it separately and allow access. Auto uses Termux if ready, otherwise the sandbox.","Проверить, где работает":"Check where it runs","Нажмите «Проверить», чтобы увидеть, где сейчас выполняются команды.":"Press Check to see where commands run now.","Читать правила проекта":"Read project rules","Если в папке есть файл KAIREMA.md, AGENTS.md или CLAUDE.md, агент прочитает его перед работой как правила проекта (стиль, как запускать тесты).":"If the folder has KAIREMA.md, AGENTS.md or CLAUDE.md, the agent reads it first as project rules (style, how to run tests).","Автозапуск ваших команд (хуки)":"Auto-run your commands (hooks)","Команды из файла .kairema/hooks.json запускаются сами, например проверка после каждой правки. Они идут без вопросов, поэтому включайте только для своих проектов.":"Commands from .kairema/hooks.json run by themselves, e.g. a check after every edit. They run without asking, so enable only for your own projects.","Внешние инструменты (MCP)":"External tools (MCP)","MCP подключает к агенту сторонние сервисы по ссылке: например, базу знаний, трекер задач или поиск. Нужно только если у вас есть такой сервер; иначе пропустите.":"MCP connects third-party services to the agent by link: e.g. a knowledge base, task tracker or search. Only needed if you have such a server; otherwise skip it.","Включить агента":"Turn the agent on","Модель сама читает файлы, правит код и запускает команды, пока задача не будет решена. Нужна модель, которая умеет вызывать инструменты.":"The model reads files, edits code and runs commands until the task is solved. Needs a model that can call tools.","Выкл":"Off","Вкл":"On","Хуки проекта (.kairema/hooks.json): запускают команды без вопросов, включайте только для своих проектов":"Project hooks (.kairema/hooks.json): they run commands without asking, enable only for your own projects","Применить правки?":"Apply the edits?","Открыть сайт?":"Open the site?","Вызвать инструмент MCP?":"Call the MCP tool?","Да":"Yes","Нет":"No","MCP-серверы…":"MCP servers…","Читать инструкции проекта (KAIREMA.md, AGENTS.md, CLAUDE.md)":"Read project instructions (KAIREMA.md, AGENTS.md, CLAUDE.md)","Изменения":"Changes","Изменения агента":"Agent changes","Закрыть":"Close","Загружаю…":"Loading…","Изменений нет":"No changes","Откатить к точке":"Roll back to checkpoint","Откатить к точке?":"Roll back to the checkpoint?","Файлы проекта вернутся к состоянию до этого запуска агента, новые файлы удалятся. Ваши правки после запуска тоже пропадут.":"Project files return to the state before this agent run; new files are deleted. Your own edits made since then are lost too.","Папка проекта":"Project folder","Выбрать папку…":"Choose a folder…","Выбрать эту папку":"Use this folder","Отмена":"Cancel","Папок нет":"No folders","Батарея ниже 15%: долгий прогон агента может не завершиться":"Battery below 15%: a long agent run may not finish","Агент-программист":"Coding agent","Агент":"Agent","Только чтение":"Read only","Спрашивать":"Ask first","Правки сами":"Auto-edit","Полный авто":"Full auto","Читает и ищет, ничего не меняет и не запускает":"Reads and searches only","Читает сам; каждую правку и команду показывает и ждёт разрешения":"Reads on its own; asks before every edit and command","Файлы правит сам; команды (кроме безопасных вроде ls, git status) спрашивает":"Edits files itself; asks before commands (except safe ones like ls, git status)","Правит и запускает всё сам; опасные команды (rm -r, sudo…) всё равно спрашивает":"Edits and runs everything itself; still asks for dangerous commands (rm -r, sudo…)","Отклонить":"Deny","Разрешить":"Allow","Разрешать такое до конца чата":"Allow this kind until the chat ends","Изменить файл?":"Change the file?","Записать файл?":"Write the file?","Откатить правки":"Undo changes","Откатить правки?":"Undo changes?","Откатить":"Undo","Правки откатаны":"Changes undone","Файлы вернутся к состоянию до этого запуска агента.":"Files will return to the state before this agent run.","Готово":"Done","Выключить агента":"Turn the agent off","Проверить окружение":"Check the environment","Проверяю…":"Checking…","Песочница":"Sandbox","Авто":"Auto","Лимит шагов за запрос":"Step limit per request","Где выполнять команды":"Where to run commands","Папка проекта (внутри Termux или песочницы)":"Project folder (inside Termux or the sandbox)","Модель сама читает файлы, правит код, запускает команды и повторяет, пока не заработает. Нужна модель с поддержкой вызова инструментов.":"The model reads files, edits code, runs commands and repeats until it works. Needs a model that supports tool calling.","Авто: Termux, если он установлен и разрешён, иначе песочница приложения (без git и python).":"Auto: Termux if installed and allowed, otherwise the app sandbox (no git or python).","Модель сама правит код и запускает проверки (Termux или песочница)":"The model edits code and runs checks itself (Termux or sandbox)"});
 const toggle=v=>{cfg.on=v===undefined?(cfg.on?0:1):(v?1:0);save();barAnim=1;const x=$('#v-api');if(x)bar(x)};
 return{on:()=>!!cfg.on,toggle,respond,cfg,setDir(d){cfg.dir=String(d||'kairema-work');cfg.env='sandbox';envC=null;save();return cfg.dir},tools:TOOLS,allTools,register,defs,toOAI,toAnth,safeCmd,rel,trunc,shrink,panel,env,MODES,get envC(){return envC},_reset(){envC=null},outsideMut,txName,_net(t,b){NET_TRIES=t;NET_BASE=b}}})();
